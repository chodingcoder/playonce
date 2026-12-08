// @ts-check
import { existsSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { launchBrowser } from './browser.js';
import { startDevServer } from './dev-server.js';
import { runtimeSource } from './runtime.js';
import { startStaticServer } from './static-server.js';
import { PlayonceError } from './util.js';

/**
 * Turn what the user typed into a tape target.
 *  - "http://localhost:5173/game" -> { url }
 *  - ":5173" / "5173"             -> { url: http://localhost:5173/ }
 *  - "dist" / "game/index.html"   -> { dir, path }  (served by playonce)
 * @param {string} input @param {string} root @param {{ serve?: string, port?: number }} [opts]
 * @returns {import('./tape.js').Target}
 */
export function parseTarget(input, root, opts = {}) {
  if (opts.serve) {
    let p = input && input.startsWith('/') ? input : '/';
    return { serve: opts.serve, path: p, ...(opts.port ? { port: opts.port } : {}) };
  }
  const s = String(input || '').trim();
  if (!s) throw new PlayonceError('Which game? Give a URL, a folder or an .html file, e.g.  playonce record http://localhost:5173');
  if (/^https?:\/\//i.test(s)) return { url: s };
  const port = /^:?(\d{2,5})(\/.*)?$/.exec(s);
  if (port) return { url: `http://localhost:${port[1]}${port[2] || '/'}` };
  if (/^[\w.-]+:\d+/.test(s)) return { url: `http://${s}` };
  const abs = path.resolve(s);
  if (!existsSync(abs)) throw new PlayonceError(`Not found: ${s} (give a URL like http://localhost:5173, a folder, or an .html file)`);
  const isFile = statSync(abs).isFile();
  const dir = isFile ? path.dirname(abs) : abs;
  const rel = path.relative(root, dir).split(path.sep).join('/') || '.';
  if (rel.startsWith('..')) throw new PlayonceError(`${s} is outside the project folder ${root}. Run playonce from a folder that contains the game.`);
  return { dir: rel, path: isFile ? `/${encodeURIComponent(path.basename(abs))}` : '/' };
}

/** @param {import('./tape.js').Target} target */
export function describeTarget(target) {
  if ('url' in target) return target.url;
  if ('serve' in target) return `"${target.serve}" ${target.path}`;
  return `${target.dir === '.' ? './' : `${target.dir}/`}${decodeURIComponent(target.path.slice(1))}`;
}

/** Does a URL answer HTTP at all? @param {string} url */
function answers(url) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { timeout: 3000, rejectUnauthorized: false }, (res) => {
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
 * Start whatever serves the game and return its URL.
 * @param {import('./tape.js').Target} target @param {string} root
 */
export async function startTarget(target, root) {
  if ('url' in target) {
    if (/^https?:\/\/(localhost|127\.|\[::1\])/i.test(target.url) && !(await answers(target.url))) {
      throw new PlayonceError(`Nothing answers at ${target.url}. Start the game's dev server first (or record with --serve "npm run dev" so playonce can start it).`);
    }
    return { url: target.url, stop: async () => {} };
  }
  if ('serve' in target) {
    const server = await startDevServer(target.serve, { cwd: root, port: target.port });
    return { url: new URL(target.path || '/', server.url).href, stop: server.stop };
  }
  const dir = path.resolve(root, target.dir);
  if (!existsSync(dir)) throw new PlayonceError(`The game folder ${dir} is gone.`);
  const server = await startStaticServer(dir);
  return { url: `${server.origin}${target.path || '/'}`, stop: server.close };
}

/**
 * Open the game in a browser with the playonce runtime installed.
 * @param {{
 *   target: import('./tape.js').Target, root: string, env: import('./tape.js').Tape['env'],
 *   runtime: import('./runtime.js').RuntimeConfig, headed?: boolean, browser?: string,
 *   sink?: (batch: any) => void,
 * }} o
 */
export async function openGame(o) {
  const served = await startTarget(o.target, o.root);
  /** @type {Awaited<ReturnType<typeof launchBrowser>> | null} */
  let launched = null;
  try {
    // Sound only when a person is recording in a window; replays and scripted (headless) runs are silent.
    launched = await launchBrowser({ browser: o.browser, headed: !!o.headed, muted: o.runtime.mode !== 'record' || !o.headed });
    const context = await launched.browser.newContext({
      viewport: o.env.viewport,
      screen: o.env.viewport,
      deviceScaleFactor: 1,
      locale: o.env.locale || undefined,
      timezoneId: o.env.timezone || undefined,
      colorScheme: o.env.colorScheme || 'light',
      reducedMotion: 'no-preference',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    if (o.sink) await page.exposeBinding('__playonceSink', (_source, batch) => o.sink?.(batch));
    await page.addInitScript({ content: runtimeSource(o.runtime) });
    const cdp = await context.newCDPSession(page);
    const browser = launched.browser;
    return {
      page,
      cdp,
      context,
      browser,
      browserLabel: `${/chrome|edge|brave|chromium/i.exec(launched.label)?.[0] || 'Chromium'} ${launched.version}`,
      url: served.url,
      async close() {
        await browser.close().catch(() => {});
        await served.stop().catch(() => {});
      },
    };
  } catch (err) {
    await launched?.browser.close().catch(() => {});
    await served.stop().catch(() => {});
    throw err;
  }
}

/** @param {import('playwright-core').Page} page @param {string} url @param {number} [timeoutMs] */
export async function loadGame(page, url, timeoutMs = 45_000) {
  try {
    await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
  } catch (err) {
    throw new PlayonceError(`Could not open ${url}: ${String(/** @type {Error} */ (err).message).split('\n')[0]}`);
  }
  const ok = await page.evaluate(() => !!(/** @type {any} */ (window).__playonceInternal)).catch(() => false);
  if (!ok) throw new PlayonceError(`playonce could not attach to ${url} (is it a normal web page in the top window?)`);
  await page.evaluate(() => /** @type {any} */ (window).__playonceInternal.waitReady());
}
