// @ts-check
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { AGENT_SNIPPET, mcpServerEntry, setupAgents } from '../src/agent-setup.js';
import { main } from '../src/cli.js';
import { VERSION } from '../src/record.js';
import { compareCheckpoints, screenDifference, stateDiff } from '../src/compare.js';
import { readConfig } from '../src/config.js';
import { cdpFor, describeInput, groupByFrame, keysHeldAt } from '../src/inputs.js';
import { framesToLookAt } from '../src/replay.js';
import { runtimeSource } from '../src/runtime.js';
import { parseTarget } from '../src/session.js';
import { findRoot, findTape, listTapes, nextId, readTape, validateTape, writeTape } from '../src/tape.js';
import { PlayonceError, formatMs, frameTime, parseFrames, parseSize, slugify, truncate } from '../src/util.js';

const temps = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'playonce-unit-'));
  temps.push(d);
  return d;
};
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** @returns {import('../src/tape.js').Tape} */
function sampleTape(over = {}) {
  return {
    playonce: 1,
    id: '',
    title: 'fell through the floor',
    note: 'fell through the floor',
    createdAt: '2026-12-08T10:00:00.000Z',
    target: { dir: '.', path: '/' },
    env: { viewport: { width: 1280, height: 720 }, locale: 'en-US', timezone: 'UTC', colorScheme: 'light', browser: 'chrome 1', playonce: '0.1.0' },
    seed: 42,
    epoch: 1_765_000_000_000,
    fps: 60,
    frames: 600,
    flags: [{ frame: 500, note: '' }],
    inputs: [
      [10, 'kd', 'ArrowRight', 'ArrowRight', 39, 0, 0, 0],
      [20, 'kd', ' ', 'Space', 32, 0, 0, 0],
      [25, 'ku', ' ', 'Space', 32, 0, 0],
      [400, 'ku', 'ArrowRight', 'ArrowRight', 39, 0, 0],
    ],
    checkpointEvery: 30,
    checkpoints: [[30, 'AAAA', 1, '{"x":1.25}']],
    errors: [],
    warnings: [],
    watch: true,
    endedBy: 'finished',
    checks: [],
    ...over,
  };
}

describe('util', () => {
  test('frameTime', () => {
    assert.equal(frameTime(0), '0.0s');
    assert.equal(frameTime(576), '9.6s');
    assert.equal(frameTime(60 * 62.5), '1:02.5');
  });
  test('formatMs', () => {
    assert.equal(formatMs(420), '420ms');
    assert.equal(formatMs(4300), '4.3s');
    assert.equal(formatMs(43_000), '43s');
  });
  test('slugify keeps every language', () => {
    assert.equal(slugify('Jumped on the SPRING, fell!'), 'jumped-on-the-spring-fell');
    assert.equal(slugify('벽 뚫고 떨어짐'), '벽-뚫고-떨어짐');
    assert.equal(slugify('a b c d e f', 5), 'a-b-c');
    assert.equal(slugify(''), '');
  });
  test('parseFrames', () => {
    assert.deepEqual(parseFrames('812'), { from: 812, to: 812 });
    assert.deepEqual(parseFrames('800-900'), { from: 800, to: 900 });
    assert.deepEqual(parseFrames('800..900'), { from: 800, to: 900 });
    assert.deepEqual(parseFrames('13.5s'), { from: 810, to: 810 });
    assert.deepEqual(parseFrames('1s-2s'), { from: 60, to: 120 });
    assert.deepEqual(parseFrames(7), { from: 7, to: 7 });
    assert.throws(() => parseFrames('900-800'), PlayonceError);
    assert.throws(() => parseFrames('soon'), PlayonceError);
  });
  test('parseSize', () => {
    assert.deepEqual(parseSize('1280x720'), { width: 1280, height: 720 });
    assert.deepEqual(parseSize('960×540'), { width: 960, height: 540 });
    assert.throws(() => parseSize('big'), PlayonceError);
  });
  test('truncate', () => {
    assert.equal(truncate('a  b\nc', 10), 'a b c');
    assert.equal(truncate('abcdefghij', 5), 'abcd…');
  });
});

describe('tapes', () => {
  test('write, read, list and find', async () => {
    const root = tempDir();
    assert.equal(nextId(root), '001');
    const t = sampleTape();
    t.id = nextId(root);
    await writeTape(root, t);
    assert.ok(t.file && t.file.endsWith(path.join('tapes', '001-fell-through-the-floor.json')));
    const text = readFileSync(/** @type {string} */ (t.file), 'utf8');
    assert.match(text, /\[10, ?"kd", ?"ArrowRight"/, 'inputs stay one per line');
    assert.equal(nextId(root), '002');
    const back = await readTape(/** @type {string} */ (t.file));
    assert.deepEqual(back.inputs, t.inputs);
    assert.equal(back.checkpoints[0][3], '{"x":1.25}');
    assert.equal((await listTapes(root)).length, 1);
    assert.equal((await findTape(root, '1')).id, '001');
    assert.equal((await findTape(root, '001')).id, '001');
    assert.equal((await findTape(root, 'floor')).id, '001');
    await assert.rejects(findTape(root, '7'), PlayonceError);
    assert.equal(findRoot(path.join(root, '.playonce', 'tapes')), root);
  });
  test('validateTape lists what is wrong', () => {
    assert.ok(validateTape({ playonce: 1 }).length > 3);
    assert.match(validateTape({ ...sampleTape(), playonce: 99 })[0], /unknown tape version 99/);
    assert.deepEqual(validateTape(sampleTape()), []);
  });
  test('framesToLookAt looks mostly before each flag', () => {
    const groups = framesToLookAt(sampleTape());
    assert.equal(groups.length, 1);
    assert.equal(groups[0].flag, 500);
    assert.deepEqual(groups[0].frames, [380, 425, 455, 475, 490, 500]);
    const noFlags = framesToLookAt(sampleTape({ flags: [] }));
    assert.equal(noFlags[0].frames.length, 6);
    assert.equal(noFlags[0].frames.at(-1), 600);
  });
});

describe('compare', () => {
  const thumb = (v) => Buffer.alloc(144, v).toString('base64');
  test('screenDifference', () => {
    assert.equal(screenDifference(thumb(10), thumb(10)), 0);
    assert.equal(screenDifference(thumb(10), thumb(30)), 20);
    assert.equal(screenDifference(thumb(10), 'AA=='), 255);
  });
  test('same, and the first difference', () => {
    const rec = [
      [30, thumb(10), 1, '{"x":1}'],
      [60, thumb(10), 1, '{"x":2}'],
      [90, thumb(10), 1, '{"x":3}'],
    ];
    assert.equal(compareCheckpoints(rec, rec).same, true);
    const rep = [
      [30, thumb(12), 1, '{"x":1}'],
      [60, thumb(10), 1, '{"x":5}'],
      [90, thumb(90), 2, '{"x":3}'],
    ];
    const c = compareCheckpoints(rec, rep);
    assert.equal(c.same, false);
    assert.equal(c.compared, 3);
    assert.deepEqual(c.firstDifference?.kinds, ['game numbers']);
    assert.equal(c.firstDifference?.frame, 60);
    assert.equal(compareCheckpoints(rec, []).same, false, 'nothing compared is not "same"');
  });
  test('stateDiff', () => {
    assert.deepEqual(stateDiff('{"y":1103,"vy":2300,"onGround":false}', '{"y":520,"vy":0,"onGround":false}'), ['y: 1103 → 520', 'vy: 2300 → 0']);
    assert.deepEqual(stateDiff('{"p":{"x":1}}', '{"p":{"x":2}}'), ['p.x: 1 → 2']);
    assert.deepEqual(stateDiff('not json', '{}'), []);
  });
});

describe('inputs', () => {
  test('keys become trusted DevTools key events', () => {
    const s = { jitter: 0 };
    const a = cdpFor([5, 'kd', 'a', 'KeyA', 65, 0, 0, 0], s);
    assert.equal(a?.params.type, 'keyDown');
    assert.equal(a?.params.text, 'a');
    const arrow = cdpFor([5, 'kd', 'ArrowLeft', 'ArrowLeft', 37, 0, 0, 0], s);
    assert.equal(arrow?.params.type, 'rawKeyDown');
    assert.equal(arrow?.params.text, undefined);
    assert.equal(cdpFor([5, 'kd', 'Enter', 'Enter', 13, 0, 0, 0], s)?.params.text, '\r');
    assert.equal(cdpFor([5, 'kd', 'c', 'KeyC', 67, 0, 2, 0], s)?.params.type, 'rawKeyDown', 'Ctrl+C types nothing');
    assert.equal(cdpFor([5, 'ku', 'a', 'KeyA', 65, 0, 0], s)?.params.type, 'keyUp');
  });
  test('mouse, wheel and pointer lock release', () => {
    const s = { jitter: 0 };
    const md = cdpFor([5, 'md', 100, 200, 2, 2, 0, 1], s);
    assert.equal(md?.params.type, 'mousePressed');
    assert.equal(md?.params.button, 'right');
    const locked1 = cdpFor([5, 'mm', 640, 360, 0, 0, 5, -2], s);
    const locked2 = cdpFor([6, 'mm', 640, 360, 0, 0, 5, -2], s);
    assert.notEqual(locked1?.params.x, locked2?.params.x, 'locked moves are nudged so Chrome sends each one');
    assert.equal(cdpFor([5, 'wh', 1, 2, 0, 120, 0], s)?.params.type, 'mouseWheel');
    assert.equal(cdpFor([5, 'pl', 0], s)?.unlock, true);
  });
  test('keysHeldAt, groupByFrame, describeInput', () => {
    const t = sampleTape();
    assert.deepEqual(keysHeldAt(t.inputs, 10), []);
    assert.deepEqual(keysHeldAt(t.inputs, 11), ['ArrowRight']);
    assert.deepEqual(keysHeldAt(t.inputs, 22), ['ArrowRight', 'Space']);
    assert.deepEqual(keysHeldAt(t.inputs, 500), []);
    assert.equal(groupByFrame([[1, 'a'], [1, 'b'], [2, 'c']]).get(1)?.length, 2);
    assert.equal(describeInput([20, 'kd', ' ', 'Space', 32, 0, 0, 0]), 'Space down');
  });
});

describe('runtime source', () => {
  test('is valid JavaScript and only includes the bar when recording', () => {
    const rec = runtimeSource({ mode: 'record', seed: 1, epoch: 0, fps: 60, checkpointEvery: 30, bar: true });
    const rep = runtimeSource({ mode: 'replay', seed: 1, epoch: 0, fps: 60, checkpointEvery: 30 });
    assert.doesNotThrow(() => new Function(rec));
    assert.doesNotThrow(() => new Function(rep));
    assert.ok(rec.includes('playonce-bar'));
    assert.ok(rep.endsWith(', null);'));
  });
});

describe('targets and config', () => {
  test('parseTarget', () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'index.html'), '<p>hi</p>');
    assert.deepEqual(parseTarget('http://localhost:5173/game', root), { url: 'http://localhost:5173/game' });
    assert.deepEqual(parseTarget(':5173', root), { url: 'http://localhost:5173/' });
    assert.deepEqual(parseTarget(root, root), { dir: '.', path: '/' });
    assert.deepEqual(parseTarget(path.join(root, 'index.html'), root), { dir: '.', path: '/index.html' });
    assert.throws(() => parseTarget(tmpdir(), root), /outside the project folder/);
    assert.equal(parseTarget('', root, { serve: 'npm run dev' }).serve, 'npm run dev');
    assert.throws(() => parseTarget(path.join(root, 'nope'), root), PlayonceError);
  });
  test('readConfig', () => {
    const root = tempDir();
    assert.deepEqual(readConfig(root), {});
    writeFileSync(path.join(root, 'playonce.config.json'), '{ "url": ":3000", "size": "800x600" }');
    assert.equal(readConfig(root).game, ':3000');
    writeFileSync(path.join(root, 'playonce.config.json'), '{ nope');
    assert.throws(() => readConfig(root), PlayonceError);
  });
});

describe('init', () => {
  test('sets up agents once, keeps existing files', async () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'CLAUDE.md'), '# My game\n');
    writeFileSync(path.join(root, '.mcp.json'), '{ "mcpServers": { "other": { "command": "x" } } }');
    const first = await setupAgents(root);
    assert.ok(first.some((l) => l.startsWith('CLAUDE.md: added')));
    assert.ok(existsSync(path.join(root, '.claude', 'skills', 'playonce', 'SKILL.md')));
    assert.ok(existsSync(path.join(root, '.playonce', 'tapes')));
    assert.match(readFileSync(path.join(root, '.playonce', '.gitignore'), 'utf8'), /^out\/$/m);
    const mcp = JSON.parse(readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    assert.ok(mcp.mcpServers.other, 'other servers are kept');
    assert.deepEqual(mcp.mcpServers.playonce, mcpServerEntry());
    const claude = readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
    assert.ok(claude.startsWith('# My game\n') && claude.includes(AGENT_SNIPPET));
    const second = await setupAgents(root);
    assert.ok(second.includes('CLAUDE.md: already set up'));
    assert.equal(readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'), claude);
  });
  test('creates AGENTS.md when there is no instructions file', async () => {
    const root = tempDir();
    await setupAgents(root);
    assert.ok(readFileSync(path.join(root, 'AGENTS.md'), 'utf8').includes('npx playonce replay'));
  });
  test('the MCP entry works on Windows and elsewhere', () => {
    assert.equal(mcpServerEntry('win32').command, 'cmd');
    assert.deepEqual(mcpServerEntry('linux'), { command: 'npx', args: ['-y', 'playonce', 'mcp'] });
  });
});

describe('cli', () => {
  /** @param {string[]} args */
  async function run(args) {
    let out = '';
    let err = '';
    const ow = process.stdout.write;
    const ew = process.stderr.write;
    process.stdout.write = /** @type {any} */ ((s) => ((out += s), true));
    process.stderr.write = /** @type {any} */ ((s) => ((err += s), true));
    try {
      return { code: await main(args), out, err };
    } finally {
      process.stdout.write = ow;
      process.stderr.write = ew;
    }
  }
  test('--version and --help', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(VERSION, pkg.version, 'the version comes from package.json');
    assert.deepEqual(await run(['--version']), { code: 0, out: `${pkg.version}\n`, err: '' });
    const help = await run(['--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /playonce record/);
    assert.equal((await run([])).code, 2);
  });
  test('bad input exits with 2 and a message', async () => {
    const unknown = await run(['dance']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /Unknown command/);
    const badFlag = await run(['replay', '--nope']);
    assert.equal(badFlag.code, 2);
    const cwd = process.cwd();
    process.chdir(tempDir());
    try {
      const noTape = await run(['replay', '3']);
      assert.equal(noTape.code, 2);
      assert.match(noTape.err, /playonce: /);
      const list = await run(['list']);
      assert.equal(list.code, 0);
      assert.match(list.out, /No tapes yet/);
    } finally {
      process.chdir(cwd);
    }
  });
});
