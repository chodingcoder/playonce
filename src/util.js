// @ts-check
import path from 'node:path';

/** Error that should be shown to the user without a stack trace (exit code 2). */
export class PlayonceError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PlayonceError';
  }
}

export const FPS = 60;

/** @param {number} frame */
export function frameTime(frame, fps = FPS) {
  const s = frame / fps;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return m ? `${m}:${rest.toFixed(1).padStart(4, '0')}` : `${rest.toFixed(1)}s`;
}

/** @param {number} ms */
export function formatMs(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

/**
 * Make a short, file-name-safe slug. Keeps letters of every language ("벽 뚫고 떨어짐" -> "벽-뚫고-떨어짐").
 * @param {string} text
 * @param {number} [max]
 */
export function slugify(text, max = 40) {
  const full = String(text || '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  if (full.length <= max) return full;
  let cut = full.slice(0, max);
  // End on a whole word when there is one ("...and-fell" rather than "...and-fell-th").
  if (full[max] !== '-' && cut.includes('-')) cut = cut.slice(0, cut.lastIndexOf('-'));
  return cut.replace(/-+$/, '');
}

/**
 * Path for display: relative to cwd, forward slashes.
 * @param {string} p
 */
export function displayPath(p) {
  const rel = path.relative(process.cwd(), p);
  const shown = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p;
  return shown.split(path.sep).join('/');
}

/**
 * Shorten a long string for one-line display.
 * @param {string} text
 * @param {number} max
 */
export function truncate(text, max) {
  const oneLine = String(text).replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

/** Strip ANSI escape codes. @param {string} text */
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

/** @param {number} ms */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Parse "1280x720" into a size.
 * @param {string} value
 */
export function parseSize(value) {
  const m = /^\s*(\d{2,5})\s*[x×*,]\s*(\d{2,5})\s*$/i.exec(String(value));
  if (!m) throw new PlayonceError(`Not a size: "${value}" (try 1280x720)`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/**
 * Parse a frame or a frame range: "812", "800-900", "13.5s" (seconds -> frame).
 * @param {string | number} value
 * @returns {{ from: number, to: number }}
 */
export function parseFrames(value) {
  if (typeof value === 'number') return { from: Math.round(value), to: Math.round(value) };
  const one = (/** @type {string} */ v) => {
    const s = /^\s*(\d+(?:\.\d+)?)\s*s\s*$/i.exec(v);
    if (s) return Math.round(Number(s[1]) * FPS);
    if (/^\s*\d+\s*$/.test(v)) return Number(v);
    throw new PlayonceError(`Not a frame: "${v}" (try 812, 800-900 or 13.5s)`);
  };
  const parts = String(value).split(/\s*(?:-|\.\.|~)\s*(?=\d)/);
  if (parts.length === 1) {
    const f = one(parts[0]);
    return { from: f, to: f };
  }
  if (parts.length === 2) {
    const from = one(parts[0]);
    const to = one(parts[1]);
    if (to < from) throw new PlayonceError(`Frame range goes backwards: "${value}"`);
    return { from, to };
  }
  throw new PlayonceError(`Not a frame or range: "${value}"`);
}
