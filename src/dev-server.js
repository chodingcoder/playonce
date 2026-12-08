// @ts-check
import { execFile, spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import { PlayonceError, sleep, stripAnsi } from './util.js';

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|[a-z0-9.-]+\.(?:localhost|test|local)):\d{2,5}(?:\/[^\s'"`<>)]*)?/i;

// Lines from a dev server that look like real problems (compile errors, crashes).
const SERVER_ERROR_RE = /\b(error|exception|failed to|cannot find|could not|unexpected token|syntaxerror|typeerror|referenceerror|module not found|unhandled)\b/i;
const SERVER_NOT_ERROR_RE = /\b(0 errors?|no errors?|without errors?|errors?: 0)\b/i;

/**
 * Find the first local URL a dev server printed.
 * @param {string} text
 */
export function findServerUrl(text) {
  const m = URL_RE.exec(stripAnsi(text));
  if (!m) return null;
  return m[0].replace('0.0.0.0', '127.0.0.1').replace(/[.,;:]+$/, '');
}

/**
 * Does a URL answer HTTP at all (any status)?
 * @param {string} url
 */
function probe(url) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { timeout: 2000, rejectUnauthorized: false }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

/**
 * Start a dev server command, wait until its URL answers, and give back a handle to stop it.
 * @param {string} command shell command, e.g. "npm run dev"
 * @param {{ cwd?: string, port?: number, timeoutMs?: number }} [opts]
 */
export async function startDevServer(command, { cwd = process.cwd(), port, timeoutMs = 60_000 } = {}) {
  const isWin = process.platform === 'win32';
  const child = spawn(command, {
    shell: true,
    cwd,
    detached: !isWin, // own process group on unix so we can stop the whole tree
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1' },
    windowsHide: true,
  });

  /** @type {string[]} */
  const lines = [];
  let detected = port ? `http://localhost:${port}/` : null;
  let exited = /** @type {null | number} */ (null);
  let readSince = 0;

  /** @param {Buffer} chunk */
  const onData = (chunk) => {
    for (const raw of stripAnsi(chunk.toString('utf8')).split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (!line.trim()) continue;
      lines.push(line);
      if (lines.length > 400) {
        lines.shift();
        readSince = Math.max(0, readSince - 1);
      }
      if (!detected) detected = findServerUrl(line);
    }
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.on('exit', (code) => {
    exited = code ?? 1;
  });

  const stop = async () => {
    if (exited !== null || child.pid === undefined) return;
    const pid = child.pid;
    if (isWin) {
      await new Promise((resolve) => execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => resolve(undefined)));
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
      for (let i = 0; i < 20 && exited === null; i++) await sleep(100);
      if (exited === null) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }
    }
  };

  const started = Date.now();
  while (true) {
    if (exited !== null) {
      throw new PlayonceError(
        [`Dev server exited (code ${exited}) before it was ready: ${command}`, ...lines.slice(-15).map((l) => `  | ${l}`)].join('\n'),
      );
    }
    if (detected && (await probe(detected))) break;
    if (Date.now() - started > timeoutMs) {
      await stop();
      const hint = detected ? `It printed ${detected} but that URL never answered.` : 'It never printed a local URL. Pass --port <number>.';
      throw new PlayonceError([`Dev server was not ready after ${Math.round(timeoutMs / 1000)}s: ${command}`, hint, ...lines.slice(-15).map((l) => `  | ${l}`)].join('\n'));
    }
    await sleep(250);
  }

  return {
    url: /** @type {string} */ (detected),
    stop,
    /** Mark everything printed so far as "seen". */
    markRead() {
      readSince = lines.length;
    },
    /** Error-looking lines printed since markRead(). */
    newErrorLines() {
      return lines.slice(readSince).filter((l) => SERVER_ERROR_RE.test(l) && !SERVER_NOT_ERROR_RE.test(l));
    },
  };
}
