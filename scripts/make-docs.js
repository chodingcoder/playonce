// Makes the pictures in docs/ from the example game (headless, silent).
// Usage: node scripts/make-docs.js
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../src/browser.js';
import { cmdReplay } from '../src/commands.js';
import { loadGame, openGame } from '../src/session.js';
import { VERSION } from '../src/version.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
const docs = path.join(repo, 'docs');
mkdirSync(docs, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {string} from @param {string} to */
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name));
    else copyFileSync(path.join(from, e.name), path.join(to, e.name));
  }
}

const example = path.join(repo, 'examples', 'sky-hopper');
const env = { viewport: { width: 960, height: 540 }, locale: 'en-US', timezone: 'UTC', colorScheme: /** @type {const} */ ('light'), browser: '', playonce: VERSION };

// 1. The recording window: the bar, a flag, then the note box.
const game = await openGame({
  target: { dir: '.', path: '/' },
  root: example,
  env,
  headed: false,
  sink: () => {},
  runtime: { mode: 'record', seed: 7, epoch: Date.UTC(2026, 11, 8, 10), fps: 60, checkpointEvery: 30, lang: 'en-US', bar: true },
});
try {
  await loadGame(game.page, game.url);
  const page = game.page;
  await page.mouse.click(480, 270);
  await page.keyboard.down('ArrowRight');
  await sleep(1100);
  await page.keyboard.press('Space');
  await sleep(500);
  await page.keyboard.press('F8');
  await sleep(250);
  await page.screenshot({ path: path.join(docs, 'recording.png') });
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('F9');
  await page.keyboard.type('jumped on the spring and fell through the floor');
  await sleep(150);
  await page.screenshot({ path: path.join(docs, 'note.png') });
} finally {
  await game.close();
}

// 2. What the AI gets back: the replay report and its contact sheet.
const work = mkdtempSync(path.join(tmpdir(), 'playonce-docs-'));
try {
  copyDir(example, work);
  rmSync(path.join(work, '.playonce', 'out'), { recursive: true, force: true });
  const cwd = process.cwd();
  process.chdir(work);
  let r;
  try {
    r = await cmdReplay(work, '1');
  } finally {
    process.chdir(cwd);
  }
  writeFileSync(path.join(docs, 'demo-output.txt'), `$ npx playonce replay 1\n${r.text}\n`);
  writeFileSync(path.join(docs, 'contact-sheet.jpg'), r.result.sheets[0].jpeg);

  // 3. The picture at the top of the README: you play once → your AI sees it.
  const b64 = async (/** @type {string} */ f, /** @type {string} */ type) => `data:${type};base64,${(await readFile(f)).toString('base64')}`;
  const rec = await b64(path.join(docs, 'recording.png'), 'image/png');
  const note = await b64(path.join(docs, 'note.png'), 'image/png');
  const sheet = await b64(path.join(docs, 'contact-sheet.jpg'), 'image/jpeg');
  const lines = r.text.split('\n');
  const report = lines
    .filter((l) => /Replay:|^ +frame |Errors/.test(l))
    .slice(0, 9)
    .map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
    .join('\n');
  const { browser } = await launchBrowser({ headed: false, muted: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:#0d1117;color:#e6edf3;font:18px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
      #hero{width:1600px;padding:36px 40px 40px;box-sizing:border-box}
      h1{margin:0 0 6px;font-size:34px} .sub{color:#9da7b3;margin:0 0 28px;font-size:20px}
      .row{display:flex;gap:28px;align-items:flex-start}
      .col{flex:1;min-width:0} .col.left{flex:0 0 560px} .col.right{flex:1} .step{font-weight:700;font-size:20px;margin:0 0 10px} .step b{color:#f0b429}
      img{width:100%;border-radius:10px;border:1px solid #30363d;display:block}
      pre{margin:12px 0 0;background:#161b22;border:1px solid #30363d;border-radius:10px;padding:12px 14px;font:12.5px/1.5 ui-monospace,Consolas,monospace;white-space:pre;overflow:hidden;color:#c9d1d9}
      .arrow{align-self:center;font-size:44px;color:#f0b429}
    </style><div id="hero">
      <h1>▶ playonce</h1><p class="sub">Play your web game once to show the bug. Your AI agent replays it, frame by frame, and fixes it.</p>
      <div class="row">
        <div class="col left"><p class="step"><b>1</b> You play. Press F8 when the bug happens.</p><img src="${rec}"><p class="step" style="margin-top:22px">Then F9 and one line about it.</p><img src="${note}"></div>
        <div class="arrow">→</div>
        <div class="col right"><p class="step"><b>2</b> Your AI replays the exact same run.</p><img src="${sheet}"><pre>${report}</pre></div>
      </div></div>`);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.locator('#hero').screenshot({ path: path.join(docs, 'hero.png') });
  } finally {
    await browser.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('docs/: recording.png, note.png, contact-sheet.jpg, hero.png, demo-output.txt');
