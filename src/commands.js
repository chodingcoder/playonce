// @ts-check
/**
 * What each command does, shared by the command line and the MCP server.
 * Every command returns { text, ok } plus extra data (pictures for MCP).
 */
import path from 'node:path';
import { stateDiff } from './compare.js';
import { describeInput, keysHeldAt } from './inputs.js';
import { record } from './record.js';
import { framesToLookAt, replayTape } from './replay.js';
import { describeTarget } from './session.js';
import { findTape, listTapes, outDir, writeTape } from './tape.js';
import { PlayonceError, displayPath, frameTime, formatMs, parseFrames, truncate } from './util.js';

/** @param {import('./tape.js').Tape} t */
function tapeLine(t) {
  const flags = t.flags.length ? ` · 🚩${t.flags.length}` : '';
  const checks = t.checks.length ? ` · ${t.checks.length} check${t.checks.length > 1 ? 's' : ''}` : '';
  return `${t.id}  ${truncate(t.title, 60)}  (${frameTime(t.frames, t.fps)}${flags}${checks})`;
}

/** @param {import('./tape.js').Tape} t */
function inputSummary(t) {
  const keys = new Set();
  let clicks = 0;
  let moves = 0;
  let wheels = 0;
  for (const e of t.inputs) {
    if (e[1] === 'kd') keys.add(e[2] === ' ' ? 'Space' : e[2]);
    else if (e[1] === 'md') clicks++;
    else if (e[1] === 'mm') moves++;
    else if (e[1] === 'wh') wheels++;
  }
  const parts = [];
  if (keys.size) parts.push(`keys ${[...keys].slice(0, 10).join(', ')}${keys.size > 10 ? '…' : ''}`);
  if (clicks) parts.push(`${clicks} mouse press${clicks > 1 ? 'es' : ''}`);
  if (moves) parts.push(`${moves} mouse moves`);
  if (wheels) parts.push(`${wheels} wheel`);
  return parts.join(' · ') || 'none';
}

/** @param {import('./tape.js').Tape} t */
function header(t) {
  const lines = [`Tape ${t.id} "${t.title}"`];
  lines.push(`  game: ${describeTarget(t.target)} · ${t.env.viewport.width}×${t.env.viewport.height} · ${t.frames} frames (${frameTime(t.frames, t.fps)}) · recorded ${t.createdAt.slice(0, 10)} in ${t.env.browser || 'Chromium'}`);
  for (const [i, f] of t.flags.entries()) lines.push(`  🚩 flag ${i + 1} at frame ${f.frame} (${frameTime(f.frame, t.fps)})${f.note ? `: ${f.note}` : ''}`);
  lines.push(`  inputs: ${t.inputs.length} (${inputSummary(t)})`);
  if (!t.watch) lines.push('  game numbers: not set up (optional) — one line in the game makes reports and checks much sharper:\n    window.playonce?.watch(() => ({ x: player.x, y: player.y, hp: player.hp }))');
  return lines;
}

/**
 * @param {ReturnType<typeof import('./compare.js').compareCheckpoints>} c
 * @param {number} fps
 * @param {string[]} [risks] features the game used that may make a replay drift
 */
export function describeComparison(c, fps, risks = []) {
  if (!c.compared) return 'Replay: too short to compare with the recording (checkpoints are every 0.5 s).';
  if (c.same) return `Replay: same as the recording (${c.compared} of ${c.total} checkpoints matched).`;
  const d = /** @type {NonNullable<typeof c.firstDifference>} */ (c.firstDifference);
  const lines = [`Replay: differs from the recording from frame ${d.frame} (${frameTime(d.frame, fps)}) — ${d.kinds.join(', ')}.`];
  if (d.kinds.includes('game numbers')) for (const s of stateDiff(d.recordedState, d.replayedState)) lines.push(`  ${s}`);
  lines.push('  Expected if the game changed since the recording (for example after a fix).');
  if (risks.length) {
    lines.push('  If nothing changed, a possible cause:');
    for (const r of risks) lines.push(`    - ${r}`);
  } else {
    lines.push('  If nothing changed, the game uses something playonce cannot replay yet (see "Limits" in the README).');
  }
  return lines.join('\n');
}

/** @typedef {{ m?: string, message?: string, r?: number, risk?: boolean }} AnyWarning */
/** Warnings about features that may explain a drifting replay (only worth showing when it drifts). @param {AnyWarning[]} warnings */
const riskNotes = (warnings) => [...new Set(warnings.filter((w) => w.r || w.risk).map((w) => String(w.m ?? w.message)))];
/** Other warnings, always worth showing. @param {AnyWarning[]} warnings */
const plainNotes = (warnings) => [...new Set(warnings.filter((w) => !w.r && !w.risk).map((w) => String(w.m ?? w.message)))];

/** @param {Array<{ f: number, kind: string, m: string, at?: string, stack?: string }>} errors @param {number} fps */
function errorLines(errors, fps) {
  if (!errors.length) return ['Errors during the replay: none'];
  const seen = new Set();
  const lines = [`Errors during the replay: ${errors.length}`];
  for (const e of errors) {
    const key = `${e.kind}:${e.m}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`  frame ${e.f} (${frameTime(e.f, fps)}) ${e.kind === 'console' ? 'console.error' : e.kind}: ${truncate(e.m, 200)}${e.at ? ` at ${e.at}` : ''}`);
    if (e.stack) lines.push(...e.stack.split('\n').slice(1, 4).map((s) => `      ${s.trim()}`));
    if (seen.size >= 8) break;
  }
  return lines;
}

// ---------------------------------------------------------------- record

/**
 * @param {import('./record.js').RecordOptions} o
 */
export async function cmdRecord(o) {
  const tape = await record(o);
  const lines = [`Saved tape ${tape.id}: ${displayPath(/** @type {string} */ (tape.file))}`];
  lines.push(`  ${tape.frames} frames (${frameTime(tape.frames, tape.fps)}), ${tape.inputs.length} inputs, ${tape.flags.length} flag${tape.flags.length === 1 ? '' : 's'}${tape.note ? `, note: "${tape.note}"` : ''}`);
  if (tape.endedBy && tape.endedBy !== 'finished') lines.push(`  ended because: ${tape.endedBy}`);
  if (tape.verified) {
    if (tape.verified.ok) lines.push(`  ✔ Replays exactly like the recording (${tape.verified.compared} checkpoints).`);
    else if (tape.verified.note) lines.push(`  ! ${tape.verified.note}`);
    else {
      const d = tape.verified.firstDifference;
      lines.push(`  ✘ The replay drifted from the recording at frame ${d?.frame} (${d?.kinds?.join(', ')}).`);
      const risks = riskNotes(tape.warnings);
      if (risks.length) lines.push(...risks.map((m) => `    possible cause: ${m}`));
      else lines.push('    The game uses something playonce cannot replay yet (see "Limits" in the README).');
      lines.push('    The tape is still useful up to that frame.');
    }
  }
  if (!tape.watch) lines.push('  Tip: one line in the game lets checks read its numbers: window.playonce?.watch(() => ({ x: player.x, y: player.y }))');
  lines.push('', `Next: ask your AI agent to "replay tape ${tape.id} with playonce and fix the bug", or run:  npx playonce replay ${tape.id}`);
  return { ok: true, text: lines.join('\n'), tape };
}

// ---------------------------------------------------------------- list

/** @param {string} root */
export async function cmdList(root) {
  const tapes = await listTapes(root);
  if (!tapes.length) return { ok: true, text: `No tapes yet in ${displayPath(path.join(root, '.playonce', 'tapes'))}.\nRecord one:  npx playonce record http://localhost:5173`, tapes };
  const lines = [`${tapes.length} tape${tapes.length > 1 ? 's' : ''} in ${displayPath(path.join(root, '.playonce', 'tapes'))}:`];
  for (const t of tapes) {
    lines.push(`  ${tapeLine(t)}`);
    for (const c of t.checks) lines.push(`      check: frame ${c.frame}${c.to && c.to !== c.frame ? `-${c.to}` : ''}  ${c.expect}`);
  }
  return { ok: true, text: lines.join('\n'), tapes };
}

// ---------------------------------------------------------------- replay

/**
 * @param {string} root @param {string} ref
 * @param {{ at?: string[], around?: number[], evals?: string[], headed?: boolean, browser?: string }} [o]
 */
export async function cmdReplay(root, ref, o = {}) {
  const tape = await findTape(root, ref);
  /** @type {Array<{ title: string, frames: number[], flag?: number }>} */
  let groups;
  if (o.at && o.at.length) {
    const frames = [];
    for (const a of o.at) {
      const { from, to } = parseFrames(a);
      if (to - from > 600) throw new PlayonceError(`--at ${a}: at most 600 frames at once`);
      const step = Math.max(1, Math.ceil((to - from) / 8));
      for (let f = from; f <= to; f += step) frames.push(f);
      if (!frames.includes(to)) frames.push(to);
    }
    groups = [{ title: `frames ${o.at.join(', ')}`, frames: [...new Set(frames)].sort((a, b) => a - b) }];
  } else {
    groups = framesToLookAt(tape, { around: o.around });
  }
  const capture = groups.flatMap((g) => g.frames);
  const dir = outDir(root, tape.id);
  const r = await replayTape(tape, { root, capture, evals: o.evals, sheets: groups, outDir: dir, headed: o.headed, browser: o.browser });

  const lines = header(tape);
  const [first, ...more] = describeComparison(r.comparison, tape.fps, riskNotes([...r.warnings, ...tape.warnings])).split(/\n/);
  lines.push('', `${first}   [replayed in ${formatMs(r.ms)}]`, ...more);
  for (const g of groups) {
    lines.push('', `${g.title[0].toUpperCase()}${g.title.slice(1)}:`);
    for (const f of g.frames) {
      const c = r.captures.find((x) => x.frame === f);
      if (!c) continue;
      const keys = keysHeldAt(tape.inputs, f);
      const mark = f === g.flag ? ' 🚩' : '';
      lines.push(`  frame ${String(f).padStart(5)}  ${frameTime(f, tape.fps).padStart(6)}${mark}  keys: ${keys.length ? keys.join('+') : '-'}${c.state !== undefined ? `  ${truncate(JSON.stringify(c.state), 160)}` : ''}`);
      for (const ev of c.evals) lines.push(`      ${ev.expr} = ${ev.error ? `ERROR ${ev.error}` : truncate(JSON.stringify(ev.value), 200)}`);
    }
    const sheet = r.sheets.find((s) => s.title === g.title);
    if (sheet?.file) lines.push(`  picture: ${displayPath(sheet.file)}`);
  }
  if (r.captures[0]?.file) lines.push(`  single frames: ${displayPath(path.dirname(r.captures[0].file))}/frame-*.jpg`);
  const nearFlag = tape.flags[0]?.frame;
  if (nearFlag !== undefined) {
    const around = tape.inputs.filter((e) => Math.abs(e[0] - nearFlag) <= 90 && e[1] !== 'mm');
    if (around.length) lines.push('', `Inputs near flag 1: ${around.slice(0, 12).map((e) => `${e[0]}: ${describeInput(e)}`).join(' · ')}`);
  }
  lines.push('', ...errorLines(r.errors, tape.fps));
  const notes = plainNotes(r.warnings);
  if (notes.length) lines.push('Notes:', ...notes.slice(0, 5).map((m) => `  ${m}`));
  if (tape.checks.length) {
    lines.push('', `Checks: ${tape.checks.length} — run them with: npx playonce test ${tape.id}`);
  } else {
    const f = tape.flags[0]?.frame ?? tape.frames;
    lines.push('', 'No checks yet. After fixing the bug, turn this tape into a test, e.g.:');
    lines.push(`  npx playonce check ${tape.id} --frame ${f} --expect "${tape.watch ? 'state.y < 600' : 'document.querySelector(\'#score\').textContent !== \'\''}" --why "what must be true here"`);
  }
  return { ok: true, text: lines.join('\n'), tape, result: r };
}

// ---------------------------------------------------------------- check

/**
 * Add (or remove) a check to a tape. The check is tried right away so the agent sees whether it passes now.
 * @param {string} root @param {string} ref
 * @param {{ frame?: string, expect?: string, why?: string, remove?: number, browser?: string }} o
 */
export async function cmdCheck(root, ref, o) {
  const tape = await findTape(root, ref);
  if (o.remove !== undefined) {
    const i = o.remove - 1;
    if (!tape.checks[i]) throw new PlayonceError(`Tape ${tape.id} has no check ${o.remove} (it has ${tape.checks.length}).`);
    const [gone] = tape.checks.splice(i, 1);
    await writeTape(root, tape);
    return { ok: true, text: `Removed check ${o.remove} from tape ${tape.id}: frame ${gone.frame}  ${gone.expect}` };
  }
  if (!o.frame || !o.expect) throw new PlayonceError('A check needs --frame and --expect, e.g.  playonce check 001 --frame 600 --expect "state.y < 600"');
  const { from, to } = parseFrames(o.frame);
  if (to - from > 3600) throw new PlayonceError('A check can cover at most 3600 frames (60 s).');
  /** @type {import('./tape.js').Check} */
  const check = { frame: from, ...(to !== from ? { to } : {}), expect: o.expect.trim(), ...(o.why ? { why: o.why.trim() } : {}), added: new Date().toISOString().slice(0, 10) };
  const r = await replayTape(tape, { root, checks: [check], untilEnd: false, browser: o.browser });
  const res = r.checkResults[0];
  tape.checks.push(check);
  await writeTape(root, tape);
  const where = to !== from ? `frames ${from}-${to}` : `frame ${from}`;
  const lines = [`Added check ${tape.checks.length} to tape ${tape.id}: at ${where}, expect ${check.expect}`];
  if (res.ok) lines.push(`  It passes now ✔ (value: ${truncate(JSON.stringify(res.value), 120)}).`);
  else {
    lines.push(`  It FAILS now ✘ at frame ${res.failedAt}: ${res.error ? `error: ${res.error}` : `got ${truncate(JSON.stringify(res.value), 120)}`}`);
    lines.push('  That is expected while the bug is still there. Fix the game, then run:  npx playonce test');
  }
  return { ok: true, text: lines.join('\n'), passing: res.ok };
}

// ---------------------------------------------------------------- test

/**
 * Replay every tape that has checks and evaluate them. Uncaught errors in the game fail a tape too.
 * @param {string} root @param {string[]} refs
 * @param {{ allowErrors?: boolean, browser?: string, onTape?: (line: string) => void }} [o]
 */
export async function cmdTest(root, refs, o = {}) {
  const tapes = refs.length ? await Promise.all(refs.map((r) => findTape(root, r))) : await listTapes(root);
  if (!tapes.length) return { ok: true, text: 'No tapes yet. Record one:  npx playonce record http://localhost:5173', results: [] };
  const lines = [`playonce test — ${tapes.length} tape${tapes.length > 1 ? 's' : ''}`];
  const results = [];
  let failed = 0;
  let passed = 0;
  let skipped = 0;
  for (const tape of tapes) {
    if (!tape.checks.length) {
      skipped++;
      const line = `  –  ${tape.id} ${truncate(tape.title, 50)}  (no checks yet)`;
      lines.push(line);
      o.onTape?.(line);
      continue;
    }
    let r;
    try {
      r = await replayTape(tape, { root, checks: tape.checks, untilEnd: true, browser: o.browser });
    } catch (err) {
      failed++;
      const line = `  ✘  ${tape.id} ${truncate(tape.title, 50)}  could not replay: ${String(/** @type {Error} */ (err).message).split('\n')[0]}`;
      lines.push(line);
      o.onTape?.(line);
      results.push({ tape: tape.id, ok: false });
      continue;
    }
    const bad = r.checkResults.filter((c) => !c.ok);
    const crashes = o.allowErrors ? [] : r.errors.filter((e) => e.kind === 'error' || e.kind === 'rejection');
    const ok = !bad.length && !crashes.length;
    if (ok) passed++;
    else failed++;
    const head = `  ${ok ? '✔' : '✘'}  ${tape.id} ${truncate(tape.title, 50)}  ${tape.checks.length} check${tape.checks.length > 1 ? 's' : ''}  [${formatMs(r.ms)}]`;
    const tapeLines = [head];
    for (const c of bad) {
      tapeLines.push(`       frame ${c.failedAt}: expected ${c.check.expect}${c.error ? ` — error: ${c.error}` : ` — got ${truncate(JSON.stringify(c.value), 100)}`}`);
      if (c.check.why) tapeLines.push(`       (${c.check.why})`);
    }
    for (const e of crashes.slice(0, 3)) tapeLines.push(`       frame ${e.f}: ${e.kind}: ${truncate(e.m, 140)}`);
    if (!ok && !r.comparison.same && r.comparison.firstDifference) {
      const d = r.comparison.firstDifference;
      const firstCheck = Math.min(...tape.checks.map((c) => c.frame));
      if (d.frame < firstCheck) tapeLines.push(`       note: the game now plays differently from frame ${d.frame}, before the checks; the tape may need re-recording if the level changed.`);
    }
    lines.push(...tapeLines);
    for (const l of tapeLines) o.onTape?.(l);
    results.push({ tape: tape.id, ok, failures: bad.map((c) => ({ frame: c.failedAt, expect: c.check.expect, value: c.value, error: c.error })), errors: crashes });
  }
  lines.push('', `${passed} passed, ${failed} failed${skipped ? `, ${skipped} without checks` : ''}`);
  return { ok: failed === 0, text: lines.join('\n'), results };
}
