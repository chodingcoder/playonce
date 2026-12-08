// @ts-check
import { frameTime } from './util.js';

/** @param {string} s */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[/** @type {'&'} */ (c)]);

/**
 * One picture with several frames side by side and the game numbers under each, so an AI agent can see the
 * moment of a bug in a single image.
 * @param {import('playwright-core').Browser} browser
 * @param {{ title: string, subtitle?: string, cells: Array<{ frame: number, jpeg: Buffer, state?: any, mark?: string, keys?: string[] }>, fps?: number, width?: number }} o
 */
export async function contactSheet(browser, o) {
  const fps = o.fps || 60;
  const columns = o.cells.length <= 4 ? 2 : 3;
  const width = o.width || (columns === 2 ? 560 : 440);
  const cells = o.cells
    .map((c) => {
      const numbers = c.state === undefined ? '' : esc(JSON.stringify(c.state)).slice(0, 220);
      const keys = c.keys && c.keys.length ? `<span class="keys">⌨ ${esc(c.keys.join(' + '))}</span>` : '';
      return `<figure class="${c.mark ? 'mark' : ''}">
  <img src="data:image/jpeg;base64,${c.jpeg.toString('base64')}">
  <figcaption><b>frame ${c.frame}</b> <span>${frameTime(c.frame, fps)}</span>${c.mark ? ` <em>${esc(c.mark)}</em>` : ''} ${keys}
  ${numbers ? `<code>${numbers}</code>` : ''}</figcaption>
</figure>`;
    })
    .join('\n');
  const html = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; background: #16161b; color: #eee; font: 14px/1.35 system-ui, "Segoe UI", "Malgun Gothic", sans-serif; }
#sheet { display: inline-block; padding: 14px; }
h1 { margin: 0 0 2px; font-size: 17px; } p { margin: 0 0 12px; color: #aaa; }
.grid { display: grid; grid-template-columns: repeat(${columns}, ${width}px); gap: 10px; }
figure { margin: 0; background: #23232b; border-radius: 8px; overflow: hidden; border: 2px solid transparent; }
figure.mark { border-color: #ffcc00; }
img { display: block; width: 100%; }
figcaption { padding: 6px 8px 8px; }
figcaption span { color: #aaa; } em { color: #ffcc00; font-style: normal; font-weight: 700; }
.keys { color: #8fd3ff; }
code { display: block; margin-top: 3px; color: #b8f5b0; font: 12px/1.3 ui-monospace, Consolas, monospace; word-break: break-all; }
</style><div id="sheet"><h1>${esc(o.title)}</h1>${o.subtitle ? `<p>${esc(o.subtitle)}</p>` : ''}<div class="grid">${cells}</div></div>`;
  const page = await browser.newPage({ viewport: { width: columns * (width + 10) + 40, height: 400 } });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return await page.locator('#sheet').screenshot({ type: 'jpeg', quality: 82 });
  } finally {
    await page.close();
  }
}
