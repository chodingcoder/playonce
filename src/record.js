// @ts-check
import { randomInt } from 'node:crypto';
import { replayTape } from './replay.js';
import { loadGame, openGame } from './session.js';
import { TAPE_VERSION, ensureDir, nextId, writeTape } from './tape.js';
import { FPS, PlayonceError } from './util.js';
import { VERSION } from './version.js';

export { VERSION };

/**
 * @typedef {{
 *   root: string,
 *   target: import('./tape.js').Target,
 *   size?: { width: number, height: number },
 *   browser?: string,
 *   headed?: boolean,
 *   note?: string,
 *   verify?: boolean,
 *   colorScheme?: 'light' | 'dark',
 *   drive?: (game: { page: import('playwright-core').Page, finish: (note?: string) => Promise<void>, flag: () => Promise<number> }) => Promise<void>,
 *   log?: (line: string) => void,
 *   signal?: AbortSignal,
 * }} RecordOptions
 */

/**
 * Open the game in a browser window and record until the human presses Finish (F9) or closes the window.
 * @param {RecordOptions} o
 */
export async function record(o) {
  const log = o.log || (() => {});
  const locale = Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  /** @type {import('./tape.js').Tape['env']} */
  const env = {
    viewport: o.size || { width: 1280, height: 720 },
    locale,
    timezone,
    colorScheme: o.colorScheme || 'light',
    browser: '',
    playonce: VERSION,
  };
  const seed = randomInt(1, 2 ** 31 - 1);
  const epoch = Math.floor(Date.now() / 1000) * 1000;

  const got = { inputs: /** @type {any[]} */ ([]), flags: /** @type {any[]} */ ([]), errors: /** @type {any[]} */ ([]), checkpoints: /** @type {any[]} */ ([]), warnings: /** @type {any[]} */ ([]), frame: 0, note: o.note || '', endedBy: '' };
  /** @type {() => void} */
  let done = () => {};
  const finished = new Promise((resolve) => (done = () => resolve(undefined)));
  /** @param {any} batch */
  const sink = (batch) => {
    if (!batch || typeof batch !== 'object') return;
    for (const k of /** @type {const} */ (['inputs', 'flags', 'errors', 'checkpoints', 'warnings'])) if (Array.isArray(batch[k])) got[k].push(...batch[k]);
    if (Number.isInteger(batch.frame)) got.frame = Math.max(got.frame, batch.frame);
    if (batch.final) {
      if (batch.note && !o.note) got.note = String(batch.note).slice(0, 200);
      got.endedBy = batch.endedBy || 'finished';
      done();
    }
  };

  const game = await openGame({
    target: o.target,
    root: o.root,
    env,
    browser: o.browser,
    headed: o.headed !== false,
    sink,
    runtime: { mode: 'record', seed, epoch, fps: FPS, checkpointEvery: 30, lang: locale, bar: true, version: VERSION },
  });
  env.browser = game.browserLabel;
  let navigated = false;
  const page = game.page;
  page.on('close', () => {
    got.endedBy ||= 'window closed';
    done();
  });
  game.browser.on('disconnected', () => {
    got.endedBy ||= 'window closed';
    done();
  });
  const finishFromNode = async (/** @type {string} */ why) => {
    try {
      await Promise.race([page.evaluate((w) => /** @type {any} */ (window).__playonceInternal.finish('', w), why), new Promise((r) => setTimeout(r, 2000))]);
    } catch {
      /* page already gone */
    }
    got.endedBy ||= why;
    done();
  };
  const onSigint = () => finishFromNode('stopped from the terminal');
  process.once('SIGINT', onSigint);
  o.signal?.addEventListener('abort', onSigint, { once: true });

  try {
    await loadGame(page, game.url);
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && !navigated) {
        navigated = true;
        got.endedBy ||= 'the page reloaded or navigated (recording ends there)';
        done();
      }
    });
    log(`● Recording ${game.url}`);
    log('  Play until the bug shows. Press F8 at the moment it happens (as often as you like).');
    log('  Then press F9 (or ■ Finish), write one line about what went wrong, and Save.');
    if (o.drive) {
      await o.drive({
        page,
        finish: async (note = '') => {
          await page.evaluate((n) => /** @type {any} */ (window).__playonceInternal.finish(n, 'finished'), note);
        },
        flag: async () => page.evaluate(() => /** @type {any} */ (window).__playonceInternal.flag('')),
      });
    }
    await finished;
    // The page may have sent its last batch just before closing; give the binding a moment.
    await new Promise((r) => setTimeout(r, 150));
  } finally {
    process.off('SIGINT', onSigint);
    await game.close();
  }

  if (!got.frame) throw new PlayonceError('Nothing was recorded (the game never started running). Was the page still loading?');
  const tape = buildTape({ got, env, seed, epoch, target: o.target, root: o.root });
  await ensureDir(o.root);
  tape.id = nextId(o.root);
  await writeTape(o.root, tape);

  if (o.verify !== false) {
    log('  Checking that the tape replays the same way...');
    try {
      const r = await replayTape(tape, { root: o.root, browser: o.browser });
      tape.verified = { ok: r.comparison.same, at: new Date().toISOString(), compared: r.comparison.compared, firstDifference: r.comparison.firstDifference };
      if (r.comparison.compared === 0) tape.verified.note = 'too short to compare (no checkpoint yet; checkpoints are every 0.5 s)';
    } catch (err) {
      tape.verified = { ok: false, at: new Date().toISOString(), compared: 0, firstDifference: null, note: `replay failed: ${String(/** @type {Error} */ (err).message).split('\n')[0]}` };
    }
    await writeTape(o.root, tape);
  }
  return tape;
}

/**
 * @param {{ got: any, env: import('./tape.js').Tape['env'], seed: number, epoch: number, target: import('./tape.js').Target, root: string }} p
 * @returns {import('./tape.js').Tape}
 */
export function buildTape({ got, env, seed, epoch, target }) {
  const frames = got.frame;
  const note = String(got.note || '').trim();
  // Inputs that came after the last frame ran (frame === frames) are kept: the last checkpoint was taken after them.
  const inputs = got.inputs.filter((/** @type {any[]} */ e) => e[0] <= frames).sort((/** @type {any[]} */ a, /** @type {any[]} */ b) => a[0] - b[0]);
  return {
    playonce: TAPE_VERSION,
    id: '',
    title: note || 'untitled recording',
    note,
    createdAt: new Date().toISOString(),
    target,
    env,
    seed,
    epoch,
    fps: FPS,
    frames,
    flags: got.flags.map((/** @type {any} */ f) => ({ frame: f.f, note: f.note || '' })),
    inputs,
    checkpointEvery: 30,
    checkpoints: got.checkpoints.filter((/** @type {any[]} */ c) => c[0] <= frames),
    errors: got.errors.map((/** @type {any} */ e) => ({ frame: e.f, kind: e.kind, message: e.m, ...(e.at ? { at: e.at } : {}), ...(e.stack ? { stack: e.stack } : {}) })),
    warnings: got.warnings.map((/** @type {any} */ w) => ({ frame: w.f, message: w.m, ...(w.r ? { risk: true } : {}) })),
    watch: got.checkpoints.some((/** @type {any[]} */ c) => c[3] != null),
    endedBy: got.endedBy || 'finished',
    checks: [],
  };
}
