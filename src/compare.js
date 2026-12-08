// @ts-check

/** Mean difference (0-255) between two screen thumbnails (base64, 16x9 gray). @param {string} a @param {string} b */
export function screenDifference(a, b) {
  const x = Buffer.from(a, 'base64');
  const y = Buffer.from(b, 'base64');
  if (x.length !== y.length || !x.length) return 255;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
  return sum / x.length;
}

/**
 * Compare the checkpoints of a recording with those of a replay.
 * Game numbers (watch) and page text must match exactly; the screen may differ a little, because the
 * recording ran in a window (GPU) and the replay runs headless.
 * @param {import('./tape.js').Checkpoint[]} recorded
 * @param {import('./tape.js').Checkpoint[]} replayed
 * @param {{ screenTolerance?: number }} [opts]
 */
export function compareCheckpoints(recorded, replayed, { screenTolerance = 10 } = {}) {
  const byFrame = new Map(replayed.map((c) => [c[0], c]));
  let compared = 0;
  let worstScreen = 0;
  /** @type {null | { frame: number, kinds: string[], recordedState?: string | null, replayedState?: string | null, screen?: number }} */
  let first = null;
  for (const rec of recorded) {
    const rep = byFrame.get(rec[0]);
    if (!rep) continue;
    compared++;
    const kinds = [];
    /** @type {any} */
    const detail = {};
    if ((rec[3] ?? null) !== (rep[3] ?? null)) {
      kinds.push('game numbers');
      detail.recordedState = rec[3];
      detail.replayedState = rep[3];
    }
    if (rec[2] !== rep[2]) kinds.push('page text');
    if (rec[1] && rep[1]) {
      const d = screenDifference(rec[1], rep[1]);
      worstScreen = Math.max(worstScreen, d);
      if (d > screenTolerance) {
        kinds.push('screen');
        detail.screen = Math.round(d * 10) / 10;
      }
    } else if (!!rec[1] !== !!rep[1]) kinds.push('screen');
    if (kinds.length && !first) first = { frame: rec[0], kinds, ...detail };
  }
  return { compared, total: recorded.length, same: !first && compared > 0, firstDifference: first, worstScreen: Math.round(worstScreen * 10) / 10 };
}

/**
 * Which keys of two JSON objects differ (for "x was 455, now 461").
 * @param {string | null | undefined} a @param {string | null | undefined} b
 */
export function stateDiff(a, b) {
  let x;
  let y;
  try {
    x = a ? JSON.parse(a) : undefined;
    y = b ? JSON.parse(b) : undefined;
  } catch {
    return [];
  }
  /** @type {string[]} */
  const out = [];
  /** @param {any} p @param {any} q @param {string} prefix */
  const walk = (p, q, prefix) => {
    if (out.length >= 6) return;
    if (p && q && typeof p === 'object' && typeof q === 'object') {
      for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) walk(p[k], q[k], prefix ? `${prefix}.${k}` : k);
      return;
    }
    if (JSON.stringify(p) !== JSON.stringify(q)) out.push(`${prefix || 'value'}: ${JSON.stringify(p)} → ${JSON.stringify(q)}`);
  };
  walk(x, y, '');
  return out;
}
