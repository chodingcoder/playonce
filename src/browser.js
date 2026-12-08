// @ts-check
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PlayonceError } from './util.js';

/** Well-known install locations, tried after Playwright's own channel lookup. */
function systemBrowserPaths() {
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env['LOCALAPPDATA']].filter(Boolean);
    const rel = [
      'Google/Chrome/Application/chrome.exe',
      'Microsoft/Edge/Application/msedge.exe',
      'BraveSoftware/Brave-Browser/Application/brave.exe',
      'Chromium/Application/chrome.exe',
    ];
    return roots.flatMap((root) => rel.map((r) => path.join(/** @type {string} */ (root), r)));
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
    '/usr/bin/brave-browser',
  ];
}

/**
 * Flags that must be the same for recording (a window) and replay (headless), so the game sees the same browser.
 * Playwright adds the hover/pointer settings in headless mode only; we add them to windows too.
 */
const SAME_BROWSER_FLAGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--hide-scrollbars',
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  '--disable-features=Translate,CalculateNativeWinOcclusion',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];

/**
 * Launch a Chromium-based browser that is already on this machine.
 * Order: explicit choice -> $PLAYONCE_BROWSER -> Chrome -> Edge -> common paths -> Playwright's Chromium.
 * @param {{ browser?: string, headed?: boolean, muted?: boolean }} opts
 */
export async function launchBrowser({ browser, headed = false, muted = !headed } = {}) {
  /** @type {Array<{ label: string, options: import('playwright-core').LaunchOptions }>} */
  const attempts = [];
  const choice = browser || process.env['PLAYONCE_BROWSER'];
  if (choice) {
    if (/^(chrome|msedge)(-beta|-dev|-canary)?$/.test(choice)) attempts.push({ label: choice, options: { channel: choice } });
    else if (choice === 'chromium') attempts.push({ label: 'chromium', options: {} });
    else attempts.push({ label: choice, options: { executablePath: choice } });
  } else {
    attempts.push({ label: 'chrome', options: { channel: 'chrome' } });
    attempts.push({ label: 'msedge', options: { channel: 'msedge' } });
    for (const p of systemBrowserPaths()) if (existsSync(p)) attempts.push({ label: p, options: { executablePath: p } });
    attempts.push({ label: 'playwright chromium', options: {} });
  }

  const failures = [];
  for (const { label, options } of attempts) {
    try {
      const instance = await chromium.launch({
        ...options,
        headless: !headed,
        args: [...SAME_BROWSER_FLAGS, ...(muted ? ['--mute-audio'] : [])],
      });
      return { browser: instance, label, version: instance.version() };
    } catch (err) {
      failures.push(`${label}: ${String(/** @type {Error} */ (err).message).split('\n')[0]}`);
    }
  }
  throw new PlayonceError(
    [
      'Could not start a Chromium-based browser (Chrome, Edge, Brave or Chromium).',
      'Install Google Chrome, or run:  npx playwright install chromium',
      'Or point to one:  playonce ... --browser /path/to/chrome',
      '',
      ...failures.map((f) => `  - ${f}`),
    ].join('\n'),
  );
}
