// @ts-check
// End-to-end: real (headless) Chrome. Records with scripted input standing in for a human, then replays.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { cmdCheck, cmdRecord, cmdReplay, cmdTest } from '../src/commands.js';
import { record } from '../src/record.js';
import { replayTape } from '../src/replay.js';
import { findTape } from '../src/tape.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const temps = [];
/** fs.cpSync crashes Node 24 on Windows when the path has non-ASCII letters, so copy by hand. @param {string} from @param {string} to */
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name));
    else copyFileSync(path.join(from, e.name), path.join(to, e.name));
  }
}
/** Copy a folder to a fresh temp folder (so tests never touch the repo). @param {string} from */
function copyToTemp(from) {
  const d = mkdtempSync(path.join(tmpdir(), 'playonce-e2e-'));
  temps.push(d);
  copyDir(from, d);
  return d;
}
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** @param {import('playwright-core').Page} page */
const gameState = (page) => page.evaluate(() => /** @type {any} */ (window).__playonceInternal.state());

describe('record → replay', { timeout: 180_000 }, () => {
  test('a game full of randomness, timers and loading replays identically; F8/F9 work', async () => {
    const root = copyToTemp(path.join(here, 'fixtures', 'busy-game'));
    const tape = await record({
      root,
      target: { dir: '.', path: '/' },
      headed: false,
      drive: async ({ page }) => {
        await sleep(400);
        await page.mouse.move(300, 300, { steps: 4 });
        await page.mouse.down();
        await page.mouse.up();
        await page.keyboard.down('ArrowRight');
        await sleep(700);
        await page.keyboard.press('F8'); // flag, from the recording bar
        await page.keyboard.up('ArrowRight');
        await page.mouse.click(500, 250);
        await page.keyboard.down('ArrowLeft');
        await sleep(500);
        await page.keyboard.up('ArrowLeft');
        await sleep(300);
        await page.keyboard.press('F9'); // finish: the note box opens and the clock stops
        const frozen = (await gameState(page)).ticks;
        await sleep(200);
        assert.equal((await gameState(page)).ticks, frozen, 'the game is paused while the note is typed');
        await page.keyboard.type('balls go through the box');
        await page.keyboard.press('Enter');
      },
    });
    assert.equal(tape.note, 'balls go through the box');
    assert.equal(tape.flags.length, 1);
    assert.ok(tape.flags[0].frame > 20);
    assert.ok(!tape.inputs.some((e) => e[2] === 'F8' || e[2] === 'F9' || e[2] === 'b'), 'bar keys and the note are not game input');
    assert.ok(tape.inputs.some((e) => e[1] === 'md'));
    assert.ok(tape.watch);
    assert.ok(tape.verified?.ok, `verified right after recording: ${JSON.stringify(tape.verified)}`);
    assert.ok((tape.verified?.compared || 0) >= 2);
    const last = JSON.parse(tape.checkpoints.at(-1)?.[3] || '{}');
    assert.ok(last.loaded >= 5 && last.timers > 10 && last.sparks >= 0 && last.clicks === 2, `the game really ran: ${JSON.stringify(last)}`);

    // A second, independent replay matches too (and the recording is not just compared with itself).
    const again = await replayTape(await findTape(root, tape.id), { root, capture: [tape.flags[0].frame] });
    assert.equal(again.comparison.same, true, JSON.stringify(again.comparison.firstDifference));
    assert.equal(again.captures.length, 1);
    assert.ok(again.captures[0].jpeg && again.captures[0].jpeg.length > 1000);
  });

  test('pointer lock (mouse look) replays identically', async () => {
    const root = copyToTemp(path.join(here, 'fixtures', 'look-around'));
    const tape = await record({
      root,
      target: { dir: '.', path: '/' },
      headed: false,
      drive: async ({ page, finish }) => {
        await sleep(300);
        await page.mouse.move(640, 360);
        await page.mouse.down();
        await page.mouse.up();
        await sleep(200);
        for (let i = 0; i < 12; i++) {
          await page.mouse.move(640 + (i % 2 ? 40 : -15), 360 + (i % 3) * 7);
          await sleep(40);
        }
        await page.mouse.down();
        await page.mouse.up();
        await sleep(300);
        await finish('camera turns');
      },
    });
    const last = JSON.parse(tape.checkpoints.at(-1)?.[3] || '{}');
    assert.equal(last.locked, true, `pointer was locked: ${JSON.stringify(last)}`);
    assert.ok(last.moves >= 6 && last.shots === 1, JSON.stringify(last));
    assert.ok(tape.verified?.ok, JSON.stringify(tape.verified));
  });
});

describe('honest about what it cannot replay', { timeout: 120_000 }, () => {
  test('a game that depends on a Web Worker drifts, and the report says why', async () => {
    const root = copyToTemp(path.join(here, 'fixtures', 'worker-game'));
    const r = await cmdRecord({
      root,
      target: { dir: '.', path: '/' },
      headed: false,
      drive: async ({ finish }) => {
        await sleep(2000);
        await finish('worker');
      },
    });
    assert.equal(r.tape.verified?.ok, false, 'must not claim a perfect replay');
    assert.ok(r.tape.warnings.some((w) => w.risk && /Web Worker/.test(w.message)));
    assert.match(r.text, /drifted from the recording/);
    assert.match(r.text, /possible cause: the game uses a Web Worker/);
  });
});

describe('the bug-fixing loop on the example game', { timeout: 180_000 }, () => {
  test('replay shows the bug, a check fails, the fix makes it pass', async () => {
    const root = copyToTemp(path.join(repo, 'examples', 'sky-hopper'));
    rmSync(path.join(root, '.playonce', 'out'), { recursive: true, force: true });
    const tape = await findTape(root, '1');
    tape.checks = [];
    const { writeTape } = await import('../src/tape.js');
    await writeTape(root, tape);

    const shown = await cmdReplay(root, '1');
    assert.match(shown.text, /Replay: same as the recording/);
    assert.match(shown.text, /🚩/);
    assert.match(shown.text, /picture: .*sheet-1\.jpg/);
    assert.equal(shown.result.sheets.length, 1);

    const added = await cmdCheck(root, '1', { frame: '500-637', expect: 'state.y <= 600', why: 'the floor must stop the fall' });
    assert.equal(added.passing, false);
    const before = await cmdTest(root, []);
    assert.equal(before.ok, false);
    assert.match(before.text, /the floor must stop the fall/);

    const file = path.join(root, 'game.js');
    const code = readFileSync(file, 'utf8');
    const fixed = code.replace(
      'feet >= py && feet <= py + ph) {',
      'feet - player.vy * dt <= py + ph && feet >= py) {',
    );
    assert.notEqual(fixed, code, 'the fix applies');
    writeFileSync(file, fixed);
    const afterFix = await cmdTest(root, []);
    assert.equal(afterFix.ok, true, afterFix.text);
    const replayed = await cmdReplay(root, '1');
    assert.match(replayed.text, /differs from the recording from frame \d+/);
    assert.match(replayed.text, /onGround: false → true/);
  });
});

describe('MCP server', { timeout: 120_000 }, () => {
  test('lists tools, replays a tape with a picture, runs tests', async () => {
    const root = copyToTemp(path.join(repo, 'examples', 'sky-hopper'));
    const child = spawn(process.execPath, [path.join(repo, 'bin', 'playonce.js'), 'mcp'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    /** @type {Map<number, (msg: any) => void>} */
    const waiting = new Map();
    const stray = [];
    createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line); // anything that is not JSON-RPC on stdout fails the test
      if (msg.id !== undefined && waiting.has(msg.id)) waiting.get(msg.id)?.(msg);
      else stray.push(msg);
    });
    let nextId = 1;
    const call = (/** @type {string} */ method, /** @type {any} */ params = {}) =>
      new Promise((resolve) => {
        const id = nextId++;
        waiting.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    try {
      const init = /** @type {any} */ (await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }));
      assert.equal(init.result.serverInfo.name, 'playonce');
      assert.equal(init.result.protocolVersion, '2025-06-18');
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      const list = /** @type {any} */ (await call('tools/list'));
      const names = list.result.tools.map((/** @type {any} */ t) => t.name);
      assert.deepEqual(names, ['list_tapes', 'replay_tape', 'view_frame', 'add_check', 'remove_check', 'run_tests', 'record_tape']);
      const tapes = /** @type {any} */ (await call('tools/call', { name: 'list_tapes', arguments: {} }));
      assert.match(tapes.result.content[0].text, /001 {2}jumped on the spring/);
      const replay = /** @type {any} */ (await call('tools/call', { name: 'replay_tape', arguments: { tape: '1' } }));
      assert.equal(replay.result.isError, false, replay.result.content[0].text);
      assert.match(replay.result.content[0].text, /same as the recording/);
      const img = replay.result.content.find((/** @type {any} */ c) => c.type === 'image');
      assert.equal(img.mimeType, 'image/jpeg');
      assert.ok(Buffer.from(img.data, 'base64').length > 5000);
      const flagFrame = (await findTape(root, '1')).flags[0].frame; // the player has fallen through by then
      const frame = /** @type {any} */ (await call('tools/call', { name: 'view_frame', arguments: { tape: '1', frame: String(flagFrame), evals: ['state.y > 600', 'frame'] } }));
      const frameText = frame.result.content.map((/** @type {any} */ c) => c.text || '').join(' | ');
      assert.match(frameText, /state.y > 600 = true/, frameText);
      assert.match(frameText, new RegExp(`frame = ${flagFrame}`), frameText);
      assert.ok(frame.result.content.some((/** @type {any} */ c) => c.type === 'image'));
      const bad = /** @type {any} */ (await call('tools/call', { name: 'replay_tape', arguments: { tape: '99' } }));
      assert.equal(bad.result.isError, true);
      const tests = /** @type {any} */ (await call('tools/call', { name: 'run_tests', arguments: {} }));
      assert.match(tests.result.content[0].text, /playonce test/);
      const unknown = /** @type {any} */ (await call('nope/method'));
      assert.equal(unknown.error.code, -32601);
      assert.deepEqual(stray, []);
    } finally {
      child.stdin.end();
      await new Promise((r) => child.on('close', r));
    }
    assert.match(stderr, /MCP server ready/);
  });
});
