// Records the example tape for examples/sky-hopper with scripted input (a stand-in for a human player).
// Usage: node scripts/record-example.js [--headed]
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { record } from '../src/record.js';
import { writeTape } from '../src/tape.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', 'examples', 'sky-hopper');
const headed = process.argv.includes('--headed');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let tape;
for (let attempt = 1; attempt <= 8; attempt++) {
await rm(path.join(root, '.playonce'), { recursive: true, force: true });
let fell = false;
tape = await record({
  root,
  target: { dir: '.', path: '/' },
  headed,
  log: (l) => console.log(l),
  drive: async ({ page, finish, flag }) => {
    const state = () => page.evaluate(() => window.__playonceInternal.state());
    await sleep(600);
    await page.mouse.move(500, 300, { steps: 5 });
    await page.mouse.click(640, 360);
    await sleep(400);
    await page.keyboard.down('ArrowRight');
    await sleep(900);
    await page.keyboard.press('Space');
    for (let i = 0; i < 200 && (await state()).level !== 2; i++) await sleep(50);
    for (let i = 0; i < 200; i++) {
      const s = await state();
      if (s.y > 640) {
        fell = true;
        break;
      }
      await sleep(50);
    }
    await sleep(250);
    await flag();
    await sleep(500);
    await page.keyboard.up('ArrowRight');
    await sleep(500);
    console.log(fell ? 'player fell through the floor' : 'player did NOT fall through');
    await finish('jumped on the spring and fell through the floor');
  },
});
if (fell) break;
console.log(`attempt ${attempt}: the player landed this time; recording again`);
}
// Ship the example with one check, so `npx playonce test` fails until the bug is fixed.
tape.checks = [{ frame: 500, to: tape.frames, expect: 'state.y <= 600', why: 'the level 2 floor must stop the fall', added: new Date().toISOString().slice(0, 10) }];
await writeTape(root, tape);
console.log(tape.file, tape.frames, 'frames', tape.inputs.length, 'inputs', 'verified:', JSON.stringify(tape.verified));
