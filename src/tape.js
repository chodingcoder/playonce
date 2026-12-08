// @ts-check
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PlayonceError, slugify } from './util.js';

export const TAPE_VERSION = 1;
export const DIR = '.playonce';

/**
 * @typedef {{ url: string } | { dir: string, path: string } | { serve: string, path: string, port?: number }} Target
 * @typedef {{ frame: number, note: string }} Flag
 * @typedef {{ frame: number, to?: number, expect: string, why?: string, added?: string }} Check
 * @typedef {[number, string | null, string, string | null]} Checkpoint  frame, screen thumbnail (base64 16x9 gray), text hash, game numbers (JSON)
 * @typedef {{ frame: number, kind: string, message: string, at?: string, stack?: string }} PageError
 * @typedef {{
 *   playonce: number, id: string, title: string, note: string, createdAt: string,
 *   target: Target,
 *   env: { viewport: { width: number, height: number }, locale: string, timezone: string, colorScheme: 'light' | 'dark', browser: string, playonce: string },
 *   seed: number, epoch: number, fps: number, frames: number,
 *   flags: Flag[], inputs: any[], checkpointEvery: number, checkpoints: Checkpoint[],
 *   errors: PageError[], warnings: { frame: number, message: string, risk?: boolean }[], watch: boolean, endedBy: string,
 *   checks: Check[],
 *   verified?: { ok: boolean, at: string, compared: number, firstDifference: any, note?: string },
 *   file?: string,
 * }} Tape
 */

/**
 * The project root: the nearest folder (from `start` upwards) that has a .playonce folder, else `start`.
 * @param {string} [start]
 */
export function findRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, DIR))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

/** @param {string} root */
export const tapesDir = (root) => path.join(root, DIR, 'tapes');
/** @param {string} root @param {string} id */
export const outDir = (root, id) => path.join(root, DIR, 'out', id);

/** Make .playonce/ with a .gitignore that keeps tapes (they are tests) and ignores pictures. @param {string} root */
export async function ensureDir(root) {
  await mkdir(tapesDir(root), { recursive: true });
  const ignore = path.join(root, DIR, '.gitignore');
  if (!existsSync(ignore)) await writeFile(ignore, '# pictures from replays; tapes/ are tests, keep them in git\nout/\n');
}

/** @param {string} root */
function tapeFiles(root) {
  const dir = tapesDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => path.join(dir, f));
}

/** @param {string} root */
export function nextId(root) {
  let max = 0;
  for (const f of tapeFiles(root)) {
    const m = /^(\d+)/.exec(path.basename(f));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return String(max + 1).padStart(3, '0');
}

/** @param {string} file @returns {Promise<Tape>} */
export async function readTape(file) {
  let data;
  try {
    data = JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    throw new PlayonceError(`Could not read tape ${file}: ${/** @type {Error} */ (err).message}`);
  }
  const problems = validateTape(data);
  if (problems.length) throw new PlayonceError(`${file} is not a playonce tape:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  data.file = file;
  data.checks ||= [];
  data.flags ||= [];
  data.errors ||= [];
  data.warnings ||= [];
  return data;
}

/** @param {any} t @returns {string[]} */
export function validateTape(t) {
  const p = [];
  if (!t || typeof t !== 'object') return ['not a JSON object'];
  if (t.playonce !== TAPE_VERSION) p.push(`unknown tape version ${t.playonce} (this playonce reads version ${TAPE_VERSION})`);
  if (typeof t.id !== 'string') p.push('id is missing');
  if (!t.target || typeof t.target !== 'object') p.push('target is missing');
  if (!Number.isInteger(t.frames) || t.frames < 0) p.push('frames must be a whole number');
  if (!Number.isFinite(t.seed)) p.push('seed is missing');
  if (!Number.isFinite(t.epoch)) p.push('epoch is missing');
  if (!Array.isArray(t.inputs)) p.push('inputs must be a list');
  if (!t.env || !t.env.viewport) p.push('env.viewport is missing');
  for (const c of t.checks || []) {
    if (!Number.isInteger(c.frame) || typeof c.expect !== 'string') p.push(`bad check: ${JSON.stringify(c)}`);
  }
  return p;
}

/**
 * Write a tape. New tapes get a file name from id + note.
 * @param {string} root @param {Tape} tape
 */
export async function writeTape(root, tape) {
  await ensureDir(root);
  const { file: oldFile, ...data } = tape;
  const name = `${tape.id}${tape.note ? `-${slugify(tape.note, 32)}` : ''}.json`;
  const file = oldFile || path.join(tapesDir(root), name);
  const json = JSON.stringify(data, replacer, 1)
    // keep each input / checkpoint on one line: tapes stay readable and diff well in git
    .replace(/\[\n\s+([^[\]{}]*?)\n\s*\]/g, (m, inner) => `[${inner.replace(/\n\s*/g, ' ')}]`);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${json}\n`);
  await rename(tmp, file);
  tape.file = file;
  return file;
}

/** @param {string} _k @param {any} v */
function replacer(_k, v) {
  return typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v;
}

/** @param {string} root */
export async function listTapes(root) {
  const tapes = [];
  for (const f of tapeFiles(root)) {
    try {
      tapes.push(await readTape(f));
    } catch {
      /* skip broken files */
    }
  }
  return tapes;
}

/**
 * Find a tape by id ("001", "1"), file name part ("wall"), or path.
 * @param {string} root @param {string} ref
 */
export async function findTape(root, ref) {
  const r = String(ref || '').trim();
  if (!r) throw new PlayonceError('Which tape? Give its number, e.g. 001 (see: playonce list)');
  if (/\.json$/i.test(r) && existsSync(r) && statSync(r).isFile()) return readTape(path.resolve(r));
  const files = tapeFiles(root);
  if (!files.length) throw new PlayonceError(`No tapes in ${path.join(root, DIR, 'tapes')}. Record one first: playonce record <url | folder>`);
  const num = /^#?(\d+)$/.exec(r);
  let hit = num ? files.find((f) => Number((/^(\d+)/.exec(path.basename(f)) || [])[1]) === Number(num[1])) : undefined;
  if (!hit) {
    const needle = slugify(r);
    const matches = files.filter((f) => path.basename(f, '.json').toLowerCase().includes(needle));
    if (matches.length > 1) throw new PlayonceError(`"${r}" matches ${matches.length} tapes: ${matches.map((f) => path.basename(f, '.json')).join(', ')}`);
    hit = matches[0];
  }
  if (!hit) throw new PlayonceError(`No tape "${r}". Tapes: ${files.map((f) => path.basename(f, '.json')).join(', ')}`);
  return readTape(hit);
}

/**
 * Movement under pointer lock, per frame, in the order the pointer moves happened (for the replay runtime).
 * @param {any[]} inputs
 */
export function movesByFrame(inputs) {
  /** @type {Record<string, Array<[number, number] | null>>} */
  const moves = {};
  let any = false;
  for (const e of inputs) {
    if (e[1] !== 'mm') continue;
    const list = (moves[e[0]] ||= []);
    if (e.length >= 8) {
      list.push([e[6], e[7]]);
      any = true;
    } else list.push(null);
  }
  if (!any) return undefined;
  for (const k of Object.keys(moves)) if (moves[k].every((m) => m === null)) delete moves[k];
  return moves;
}
