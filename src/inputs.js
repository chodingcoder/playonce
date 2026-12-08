// @ts-check
/**
 * Recorded inputs, one per array:
 *   [frame, 'kd', key, code, keyCode, location, modifiers, repeat]   key down
 *   [frame, 'ku', key, code, keyCode, location, modifiers]           key up
 *   [frame, 'mm', x, y, buttons, modifiers, movementX?, movementY?]  mouse move (movement only under pointer lock)
 *   [frame, 'md', x, y, button, buttons, modifiers, clickCount]      mouse button down
 *   [frame, 'mu', x, y, button, buttons, modifiers, clickCount]      mouse button up
 *   [frame, 'wh', x, y, deltaX, deltaY, modifiers]                   wheel
 *   [frame, 'pl', 0]                                                 pointer lock released by the browser (Esc)
 * "frame" = how many frames the game had run when the input arrived; replay sends it right after that frame.
 * Modifiers: Alt 1, Ctrl 2, Meta 4, Shift 8 (the same bits Chrome DevTools uses).
 */

const BUTTONS = ['left', 'middle', 'right', 'back', 'forward'];

/** @param {number} buttons */
function heldButton(buttons) {
  if (buttons & 1) return 'left';
  if (buttons & 2) return 'right';
  if (buttons & 4) return 'middle';
  if (buttons & 8) return 'back';
  if (buttons & 16) return 'forward';
  return 'none';
}

/**
 * Chrome DevTools Protocol commands for one recorded input.
 * @param {any[]} e @param {{ jitter: number }} state
 * @returns {null | { method: string, params?: any, unlock?: boolean }}
 */
export function cdpFor(e, state) {
  switch (e[1]) {
    case 'kd': {
      const [, , key, code, keyCode, location, modifiers, repeat] = e;
      const plain = !(modifiers & (2 | 4));
      const text = key === 'Enter' ? '\r' : plain && [...String(key)].length === 1 ? key : undefined;
      return {
        method: 'Input.dispatchKeyEvent',
        params: {
          type: text ? 'keyDown' : 'rawKeyDown',
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          nativeVirtualKeyCode: keyCode,
          location,
          modifiers,
          autoRepeat: !!repeat,
          isKeypad: location === 3,
          ...(text ? { text, unmodifiedText: text } : {}),
        },
      };
    }
    case 'ku': {
      const [, , key, code, keyCode, location, modifiers] = e;
      return {
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, location, modifiers, isKeypad: location === 3 },
      };
    }
    case 'mm': {
      const [, , x, y, buttons, modifiers] = e;
      // Under pointer lock the recorded position does not move; nudge it so Chrome always sends the event.
      const locked = e.length >= 8;
      const dx = locked ? (state.jitter = state.jitter === 1 ? 0 : 1) : 0;
      return { method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: x + dx, y, buttons, button: heldButton(buttons), modifiers } };
    }
    case 'md':
    case 'mu': {
      const [, type, x, y, button, buttons, modifiers, clickCount] = e;
      return {
        method: 'Input.dispatchMouseEvent',
        params: { type: type === 'md' ? 'mousePressed' : 'mouseReleased', x, y, button: BUTTONS[button] || 'left', buttons, clickCount: clickCount || 1, modifiers },
      };
    }
    case 'wh': {
      const [, , x, y, deltaX, deltaY, modifiers] = e;
      return { method: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers } };
    }
    case 'pl':
      return { method: '', unlock: true };
    default:
      return null;
  }
}

/**
 * Group inputs by frame, keeping their order.
 * @param {any[]} inputs
 */
export function groupByFrame(inputs) {
  /** @type {Map<number, any[]>} */
  const map = new Map();
  for (const e of inputs) {
    const list = map.get(e[0]);
    if (list) list.push(e);
    else map.set(e[0], [e]);
  }
  return map;
}

/** How many input events the page should see for these inputs (pointer lock release is not an input event). @param {any[]} list */
export const deliveredCount = (list) => list.filter((e) => e[1] !== 'pl').length;

/** Short human description of an input, for reports. @param {any[]} e */
export function describeInput(e) {
  switch (e[1]) {
    case 'kd':
      return `${e[2] === ' ' ? 'Space' : e[2]} down`;
    case 'ku':
      return `${e[2] === ' ' ? 'Space' : e[2]} up`;
    case 'md':
      return `mouse ${BUTTONS[e[4]] || e[4]} down at ${Math.round(e[2])},${Math.round(e[3])}`;
    case 'mu':
      return `mouse ${BUTTONS[e[4]] || e[4]} up at ${Math.round(e[2])},${Math.round(e[3])}`;
    case 'mm':
      return e.length >= 8 ? `mouse move ${e[6]},${e[7]} (locked)` : `mouse to ${Math.round(e[2])},${Math.round(e[3])}`;
    case 'wh':
      return `wheel ${e[5] > 0 ? 'down' : 'up'}`;
    case 'pl':
      return 'pointer lock released';
    default:
      return e[1];
  }
}

/**
 * Keys held down at a frame (for "what was the player pressing?").
 * @param {any[]} inputs @param {number} frame
 */
export function keysHeldAt(inputs, frame) {
  /** @type {Map<string, string>} */
  const held = new Map();
  for (const e of inputs) {
    if (e[0] >= frame) break;
    if (e[1] === 'kd') held.set(e[3] || e[2], e[2] === ' ' ? 'Space' : e[2]);
    else if (e[1] === 'ku') held.delete(e[3] || e[2]);
  }
  return [...held.values()];
}
