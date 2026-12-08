// @ts-check
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareCheckpoints } from './compare.js';
import { cdpFor, deliveredCount, groupByFrame } from './inputs.js';
import { keysHeldAt } from './inputs.js';
import { loadGame, openGame } from './session.js';
import { contactSheet } from './sheet.js';
import { movesByFrame } from './tape.js';
import { PlayonceError, sleep } from './util.js';
import { VERSION } from './version.js';

/**
 * Plays a tape back in a headless browser, frame by frame.
 * Inputs recorded "after frame N" are sent as real browser input right after frame N.
 */
export class Replayer {
  /**
   * @param {import('./tape.js').Tape} tape
   * @param {{ root: string, browser?: string, headed?: boolean }} opts
   */
  static async start(tape, opts) {
    const game = await openGame({
      target: tape.target,
      root: opts.root,
      env: tape.env,
      browser: opts.browser,
      headed: opts.headed,
      runtime: {
        mode: 'replay',
        seed: tape.seed,
        epoch: tape.epoch,
        fps: tape.fps,
        checkpointEvery: tape.checkpointEvery || 30,
        lang: tape.env.locale,
        moves: movesByFrame(tape.inputs),
        version: VERSION,
      },
    });
    try {
      await loadGame(game.page, game.url);
    } catch (err) {
      await game.close();
      throw err;
    }
    return new Replayer(tape, game);
  }

  /** @param {import('./tape.js').Tape} tape @param {Awaited<ReturnType<typeof openGame>>} game */
  constructor(tape, game) {
    this.tape = tape;
    this.game = game;
    this.page = game.page;
    this.frame = 0;
    this.groups = groupByFrame(tape.inputs);
    this.inputFrames = [...this.groups.keys()].sort((a, b) => a - b);
    this.sentThrough = -1; // inputs of frames <= this were sent
    this.delivered = 0; // input events the page should have seen
    this.jitter = { jitter: 0 };
    /** @type {string[]} */
    this.notes = [];
  }

  /** First frame > f that has inputs. @param {number} f */
  nextInputFrame(f) {
    let lo = 0;
    let hi = this.inputFrames.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.inputFrames[mid] <= f) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.inputFrames.length ? this.inputFrames[lo] : Infinity;
  }

  /** Send the inputs recorded right after frame f. @param {number} f */
  async sendInputs(f) {
    if (f <= this.sentThrough) return;
    this.sentThrough = f;
    const list = this.groups.get(f);
    if (!list) return;
    for (const e of list) {
      const cmd = cdpFor(e, this.jitter);
      if (!cmd) continue;
      if (cmd.unlock) {
        await this.page.evaluate(() => /** @type {any} */ (window).__playonceInternal.virtualUnlock());
        continue;
      }
      await this.game.cdp.send(/** @type {any} */ (cmd.method), cmd.params);
    }
    this.delivered += deliveredCount(list);
  }

  /**
   * The end of the tape: send the inputs that arrived after the last frame, wait until the page has them,
   * and take the last checkpoint (the recording took one at the same moment).
   */
  async finishTape() {
    await this.runTo(this.tape.frames);
    await this.sendInputs(this.tape.frames);
    await this.page.evaluate(async (expected) => {
      const po = /** @type {any} */ (window).__playonceInternal;
      await po.runFrames(0, expected);
      po.checkpointNow();
    }, this.delivered);
  }

  /** Run until the game has done `target` frames (sending inputs on the way). @param {number} target */
  async runTo(target) {
    while (this.frame < target) {
      await this.sendInputs(this.frame);
      const stop = Math.min(target, this.nextInputFrame(this.frame));
      const reached = await this.page.evaluate(
        ([n, expected]) => /** @type {any} */ (window).__playonceInternal.runFrames(n, expected),
        [stop - this.frame, this.delivered],
      );
      if (reached !== stop) throw new PlayonceError(`Replay got stuck at frame ${reached} (wanted ${stop}). Did the page reload or navigate?`);
      this.frame = stop;
    }
  }

  /** JPEG of the game window as it is now. */
  async screenshot() {
    return this.page.screenshot({ type: 'jpeg', quality: 85, caret: 'initial' });
  }

  /** The game numbers from window.playonce.watch(), if the game set it up. */
  async state() {
    return this.page.evaluate(() => {
      const s = /** @type {any} */ (window).__playonceInternal.state();
      if (s === undefined) return undefined;
      try {
        return JSON.parse(JSON.stringify(s));
      } catch {
        return String(s);
      }
    });
  }

  /**
   * Evaluate a JavaScript expression in the game. `state` (game numbers) and `frame` are available.
   * @param {string} expr
   * @returns {Promise<{ value?: any, error?: string }>}
   */
  async evaluate(expr) {
    const src = `(() => {
      const __po = window.__playonceInternal;
      const state = __po.state();
      const frame = __po.frame;
      try {
        const v = (${expr}\n);
        let value;
        try { value = v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch { value = String(v); }
        return { value };
      } catch (e) {
        return { error: String(e && e.message ? e.message : e) };
      }
    })()`;
    try {
      return await this.page.evaluate(src);
    } catch (err) {
      return { error: String(/** @type {Error} */ (err).message).split('\n')[0] };
    }
  }

  /** Everything the runtime logged since the last call. */
  async takeOut() {
    return this.page.evaluate(() => /** @type {any} */ (window).__playonceInternal.takeOut());
  }

  async close() {
    await this.game.close();
  }
}

/**
 * @typedef {{
 *   capture?: number[],
 *   evals?: string[],
 *   checks?: import('./tape.js').Check[],
 *   untilEnd?: boolean,
 *   sheets?: Array<{ title: string, frames: number[], flag?: number }>,
 *   outDir?: string,
 *   root: string,
 *   browser?: string,
 *   headed?: boolean,
 * }} ReplayOptions
 */

/**
 * Replay a tape: take pictures at some frames, evaluate expressions and checks, and compare with the recording.
 * @param {import('./tape.js').Tape} tape
 * @param {ReplayOptions} o
 */
export async function replayTape(tape, o) {
  const started = Date.now();
  const capture = [...new Set((o.capture || []).filter((f) => f >= 0))].sort((a, b) => a - b);
  const checks = o.checks || [];
  /** @type {Map<number, { capture: boolean, checks: Array<{ index: number }>, end?: boolean }>} */
  const stops = new Map();
  const stopAt = (/** @type {number} */ f) => {
    let s = stops.get(f);
    if (!s) stops.set(f, (s = { capture: false, checks: [] }));
    return s;
  };
  if (o.untilEnd !== false) stopAt(tape.frames).end = true;
  for (const f of capture) stopAt(f).capture = true;
  checks.forEach((c, index) => {
    const to = Math.min(c.to ?? c.frame, c.frame + 3600);
    for (let f = c.frame; f <= to; f++) stopAt(f).checks.push({ index });
  });
  const end = o.untilEnd === false ? Math.max(0, ...stops.keys()) : Math.max(tape.frames, ...stops.keys());

  const replayer = await Replayer.start(tape, { root: o.root, browser: o.browser, headed: o.headed });
  /** @type {Array<{ frame: number, file?: string, jpeg?: Buffer, state?: any, evals: Array<{ expr: string, value?: any, error?: string }> }>} */
  const captures = [];
  /** @type {Array<{ check: import('./tape.js').Check, ok: boolean, failedAt?: number, value?: any, error?: string, checked: number }>} */
  const checkResults = checks.map((check) => ({ check, ok: true, checked: 0 }));
  /** @type {any} */
  const logged = { checkpoints: [], errors: [], warnings: [] };
  /** @type {Array<{ title: string, file?: string, jpeg: Buffer, frames: number[] }>} */
  const sheets = [];
  try {
    if (o.outDir) await mkdir(o.outDir, { recursive: true });
    for (const f of [...stops.keys()].sort((a, b) => a - b)) {
      if (f > end) break;
      const stop = /** @type {NonNullable<ReturnType<typeof stops.get>>} */ (stops.get(f));
      if (stop.end) await replayer.finishTape();
      else await replayer.runTo(f);
      for (const { index } of stop.checks) {
        const r = checkResults[index];
        if (!r.ok) continue;
        const res = await replayer.evaluate(r.check.expect);
        r.checked++;
        r.value = res.value;
        if (res.error || !res.value) {
          r.ok = false;
          r.failedAt = f;
          r.error = res.error;
        }
      }
      if (stop.capture) {
        const jpeg = await replayer.screenshot();
        const entry = { frame: f, jpeg, state: await replayer.state(), evals: /** @type {any[]} */ ([]) };
        for (const expr of o.evals || []) entry.evals.push({ expr, ...(await replayer.evaluate(expr)) });
        if (o.outDir) {
          const file = path.join(o.outDir, `frame-${String(f).padStart(5, '0')}.jpg`);
          await writeFile(file, jpeg);
          /** @type {any} */ (entry).file = file;
        }
        captures.push(entry);
      }
    }
    await replayer.runTo(end);
    const out = await replayer.takeOut();
    for (const k of ['checkpoints', 'errors', 'warnings']) logged[k].push(...out[k]);
    for (const [i, group] of (o.sheets || []).entries()) {
      const cells = group.frames
        .map((f) => captures.find((c) => c.frame === f))
        .filter((c) => !!c)
        .map((c) => ({ frame: c.frame, jpeg: /** @type {Buffer} */ (c.jpeg), state: c.state, keys: keysHeldAt(tape.inputs, c.frame), mark: c.frame === group.flag ? '🚩' : '' }));
      if (!cells.length) continue;
      const jpeg = await contactSheet(replayer.game.browser, {
        title: `${tape.id} · ${tape.title}`,
        subtitle: group.title,
        cells,
        fps: tape.fps,
      });
      const entry = { title: group.title, jpeg, frames: group.frames };
      if (o.outDir) {
        const file = path.join(o.outDir, `sheet-${i + 1}.jpg`);
        await writeFile(file, jpeg);
        /** @type {any} */ (entry).file = file;
      }
      sheets.push(entry);
    }
  } finally {
    await replayer.close();
  }
  const comparison = compareCheckpoints(tape.checkpoints || [], logged.checkpoints.filter((/** @type {any} */ c) => c[0] <= tape.frames));
  return {
    tape,
    frames: end,
    captures,
    sheets,
    checkResults,
    comparison,
    errors: /** @type {Array<{ f: number, kind: string, m: string, at?: string, stack?: string }>} */ (logged.errors),
    warnings: /** @type {Array<{ f: number, m: string, r?: number }>} */ (logged.warnings),
    ms: Date.now() - started,
  };
}

/**
 * Frames worth looking at: around each flag, or spread over the tape when there is no flag.
 * @param {import('./tape.js').Tape} tape @param {{ around?: number[] }} [opts]
 */
export function framesToLookAt(tape, opts = {}) {
  // People press F8 after they see the bug (reaction time 0.3-2 s), so look mostly before the flag.
  const offsets = opts.around || [-120, -75, -45, -25, -10, 0];
  const clamp = (/** @type {number} */ f) => Math.max(1, Math.min(tape.frames, f));
  /** @type {Array<{ title: string, frames: number[], flag?: number }>} */
  const groups = [];
  const flags = tape.flags.slice(0, 4);
  flags.forEach((fl, i) => {
    groups.push({ title: `flag ${i + 1}${fl.note ? ` "${fl.note}"` : ''} at frame ${fl.frame}`, flag: fl.frame, frames: [...new Set(offsets.map((d) => clamp(fl.frame + d)))].sort((a, b) => a - b) });
  });
  if (!groups.length) {
    const firstError = tape.errors.find((e) => e.kind === 'error' || e.kind === 'rejection');
    if (firstError) {
      groups.push({ title: `first error at frame ${firstError.frame}`, flag: firstError.frame, frames: [...new Set(offsets.map((d) => clamp(firstError.frame + d)))].sort((a, b) => a - b) });
    } else {
      const n = 6;
      const frames = [];
      for (let i = 1; i <= n; i++) frames.push(clamp(Math.round((tape.frames * i) / n)));
      groups.push({ title: 'the whole tape (no flags)', frames: [...new Set(frames)] });
    }
  }
  return groups;
}
