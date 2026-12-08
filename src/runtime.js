// @ts-check
/**
 * The in-page runtime. It is injected before any game script runs and makes the game deterministic:
 *
 *  - time is virtual: performance.now, Date, setTimeout/setInterval and requestAnimationFrame only move
 *    when playonce runs a frame ("tick"). One tick = exactly 1000/60 ms of game time.
 *  - Math.random and crypto.getRandomValues come from a seeded generator.
 *  - while the game is loading something (fetch, XHR, images, audio decoding, fonts, wasm), time stands
 *    still, so loads always finish "between the same two frames".
 *  - focus, visibility, fullscreen and pointer lock are virtual, so alt-tabbing during a recording does not
 *    change what the game sees.
 *
 * While recording, real input events are logged with the frame they arrived after. While replaying, the
 * same inputs are sent as real (trusted) browser input between the same two frames.
 *
 * Everything in runtimeMain() runs inside the page, so it must not use anything from this module's scope.
 */

/**
 * @typedef {object} RuntimeConfig
 * @property {'record' | 'replay'} mode
 * @property {number} seed
 * @property {number} epoch   wall-clock time (ms) the game sees at frame 0
 * @property {number} fps
 * @property {number} checkpointEvery
 * @property {string} [lang]
 * @property {Record<string, Array<[number, number] | null>>} [moves] replay: pointer-lock movement per frame
 * @property {boolean} [bar] record: show the recording bar
 * @property {string} [version] playonce version, shown as window.playonce.version
 */

/**
 * @param {RuntimeConfig} cfg
 * @param {((api: any, cfg: RuntimeConfig) => void) | null} recBar
 */
function runtimeMain(cfg, recBar) {
  'use strict';
  /** @type {any} */
  const W = window;
  if (W !== W.top || W.__playonceInternal) return;

  const RECORD = cfg.mode === 'record';
  const REPLAY = cfg.mode === 'replay';
  const DT = 1000 / cfg.fps;

  const real = {
    raf: W.requestAnimationFrame.bind(W),
    setTimeout: W.setTimeout.bind(W),
    clearTimeout: W.clearTimeout.bind(W),
    now: W.performance.now.bind(W.performance),
    Date: W.Date,
    fetch: typeof W.fetch === 'function' ? W.fetch.bind(W) : null,
    reportError: typeof W.reportError === 'function' ? W.reportError.bind(W) : null,
    consoleError: W.console.error.bind(W.console),
    consoleWarn: W.console.warn.bind(W.console),
    MessageChannel: W.MessageChannel,
  };

  let frame = 0; // ticks run so far
  let vt = 0; // virtual time in ms (performance.now)

  /** Events/logs that Node collects. */
  const out = {
    inputs: /** @type {any[]} */ ([]),
    flags: /** @type {any[]} */ ([]),
    errors: /** @type {any[]} */ ([]),
    checkpoints: /** @type {any[]} */ ([]),
    warnings: /** @type {any[]} */ ([]),
  };
  const warned = new Set();
  /**
   * @param {string} key @param {string} message
   * @param {boolean} [risk] a feature that may make a replay drift (shown only when it does)
   */
  function warnOnce(key, message, risk = false) {
    if (warned.has(key)) return;
    warned.add(key);
    out.warnings.push(risk ? { f: frame, m: message, r: 1 } : { f: frame, m: message });
  }

  // ---------------------------------------------------------------- random numbers (seeded sfc32)
  let ra = cfg.seed >>> 0;
  let rb = 0x9e3779b9;
  let rc = 0x243f6a88;
  let rd = 0xb7e15162 ^ (cfg.seed >>> 0);
  function rand32() {
    ra >>>= 0;
    rb >>>= 0;
    rc >>>= 0;
    rd >>>= 0;
    let t = (ra + rb) | 0;
    ra = rb ^ (rb >>> 9);
    rb = (rc + (rc << 3)) | 0;
    rc = (rc << 21) | (rc >>> 11);
    rd = (rd + 1) | 0;
    t = (t + rd) | 0;
    rc = (rc + t) | 0;
    return t >>> 0;
  }
  for (let i = 0; i < 20; i++) rand32();
  Math.random = function random() {
    return rand32() / 4294967296;
  };
  if (W.crypto && W.Crypto) {
    /** @param {ArrayBufferView} view */
    const fill = function getRandomValues(view) {
      if (!ArrayBuffer.isView(view)) throw new TypeError("Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not an ArrayBufferView");
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      for (let i = 0; i < bytes.length; i += 4) {
        const r = rand32();
        for (let j = 0; j < 4 && i + j < bytes.length; j++) bytes[i + j] = (r >>> (j * 8)) & 255;
      }
      return view;
    };
    const uuid = function randomUUID() {
      const b = /** @type {Uint8Array} */ (fill(new Uint8Array(16)));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    };
    try {
      Object.defineProperty(W.Crypto.prototype, 'getRandomValues', { value: fill, configurable: true, writable: true });
      if (typeof W.crypto.randomUUID === 'function') Object.defineProperty(W.Crypto.prototype, 'randomUUID', { value: uuid, configurable: true, writable: true });
    } catch {
      /* keep the real ones */
    }
  }

  // ---------------------------------------------------------------- time
  try {
    Object.defineProperty(W.Performance.prototype, 'now', {
      value: function now() {
        return vt;
      },
      configurable: true,
      writable: true,
    });
  } catch {
    W.performance.now = () => vt;
  }
  const RealDate = real.Date;
  const wallNow = () => Math.floor(cfg.epoch + vt);
  /** @this {any} */
  function FakeDate(/** @type {any[]} */ ...args) {
    if (!new.target) return new RealDate(wallNow()).toString();
    return Reflect.construct(RealDate, args.length ? args : [wallNow()], new.target);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = wallNow;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  Object.defineProperty(FakeDate, 'name', { value: 'Date' });
  FakeDate.toString = () => 'function Date() { [native code] }';
  W.Date = FakeDate;

  const timeStamps = new WeakMap();
  try {
    Object.defineProperty(W.Event.prototype, 'timeStamp', {
      configurable: true,
      get() {
        let t = timeStamps.get(this);
        if (t === undefined) {
          t = vt;
          timeStamps.set(this, t);
        }
        return t;
      },
    });
  } catch {
    /* keep the real one */
  }

  // ---------------------------------------------------------------- timers
  /** @typedef {{ id: number, due: number, seq: number, fn: any, args: any[], interval: number, nesting: number }} Timer */
  /** @type {Map<number, Timer>} */
  const timers = new Map();
  let timerIds = 0;
  let timerSeq = 0;
  let nestingNow = 0;

  /** @param {unknown} err */
  function report(err) {
    if (real.reportError) real.reportError(err);
    else queueMicrotask(() => {
      throw err;
    });
  }

  /** @param {any} fn @param {any} delay @param {any[]} args @param {boolean} repeat */
  function addTimer(fn, delay, args, repeat) {
    let d = Number(delay);
    if (!(d > 0)) d = 0;
    const nesting = nestingNow + 1;
    if (nesting > 5 && d < 4) d = 4;
    if (repeat && d < 1) d = 1;
    const id = ++timerIds;
    timers.set(id, { id, due: vt + d, seq: ++timerSeq, fn, args, interval: repeat ? d : -1, nesting });
    return id;
  }
  W.setTimeout = function setTimeout(/** @type {any} */ fn, /** @type {any} */ delay, /** @type {any[]} */ ...args) {
    return addTimer(fn, delay, args, false);
  };
  W.setInterval = function setInterval(/** @type {any} */ fn, /** @type {any} */ delay, /** @type {any[]} */ ...args) {
    return addTimer(fn, delay, args, true);
  };
  W.clearTimeout = W.clearInterval = function clearTimeout(/** @type {any} */ id) {
    timers.delete(Number(id));
  };
  W.requestIdleCallback = function requestIdleCallback(/** @type {any} */ cb) {
    return addTimer(() => cb({ didTimeout: false, timeRemaining: () => 8 }), 0, [], false);
  };
  W.cancelIdleCallback = W.clearTimeout;

  /** @param {number} limit */
  function nextTimer(limit) {
    /** @type {Timer | null} */
    let best = null;
    for (const t of timers.values()) {
      if (t.due > limit) continue;
      if (!best || t.due < best.due || (t.due === best.due && t.seq < best.seq)) best = t;
    }
    return best;
  }

  /** @param {Timer} t */
  function fireTimer(t) {
    if (t.due > vt) vt = t.due;
    if (t.interval >= 0) {
      t.due += t.interval;
      t.seq = ++timerSeq;
    } else {
      timers.delete(t.id);
    }
    nestingNow = t.nesting;
    try {
      if (typeof t.fn === 'function') t.fn.apply(W, t.args);
      else if (t.fn != null) (0, eval)(String(t.fn));
    } catch (err) {
      report(err);
    } finally {
      nestingNow = 0;
    }
  }

  // ---------------------------------------------------------------- animation frames
  let rafIds = 0;
  /** @type {Map<number, Function>} */
  let rafQueue = new Map();
  /** @type {Map<number, Function>} */
  let rafRunning = new Map();
  W.requestAnimationFrame = function requestAnimationFrame(/** @type {Function} */ cb) {
    const id = ++rafIds;
    rafQueue.set(id, cb);
    return id;
  };
  W.cancelAnimationFrame = function cancelAnimationFrame(/** @type {any} */ id) {
    rafQueue.delete(Number(id));
    rafRunning.delete(Number(id));
  };
  if (W.webkitRequestAnimationFrame) W.webkitRequestAnimationFrame = W.requestAnimationFrame;
  if (W.webkitCancelAnimationFrame) W.webkitCancelAnimationFrame = W.cancelAnimationFrame;

  // ---------------------------------------------------------------- loading gate
  let pending = 0;
  let pendingIds = 0;
  /** @type {Map<number, { label: string, since: number, release: () => void }>} */
  const pendingItems = new Map();
  /** @param {string} label */
  function hold(label) {
    const id = ++pendingIds;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      pending--;
      pendingItems.delete(id);
    };
    pending++;
    pendingItems.set(id, { label, since: real.now(), release });
    return release;
  }
  /** @template T @param {T} p @param {string} label @returns {T} */
  function track(p, label) {
    if (!p || typeof (/** @type {any} */ (p).then) !== 'function') return p;
    const release = hold(label);
    /** @type {any} */ (p).then(release, release);
    return p;
  }
  /** @param {any} input */
  const urlOf = (input) => {
    try {
      return String(input && typeof input === 'object' && 'url' in input ? input.url : input);
    } catch {
      return '?';
    }
  };
  if (real.fetch) {
    W.fetch = function fetch(/** @type {any} */ input, /** @type {any} */ init) {
      const p = real.fetch(input, init);
      if (init && init.keepalive) return p;
      return track(p, `fetch ${urlOf(input)}`);
    };
  }
  if (W.Response) {
    for (const name of ['json', 'text', 'arrayBuffer', 'blob', 'formData', 'bytes']) {
      const orig = W.Response.prototype[name];
      if (typeof orig !== 'function') continue;
      W.Response.prototype[name] = function () {
        return track(orig.apply(this, arguments), 'response body');
      };
    }
  }
  if (W.XMLHttpRequest) {
    const send = W.XMLHttpRequest.prototype.send;
    W.XMLHttpRequest.prototype.send = function () {
      const release = hold('xhr');
      this.addEventListener('loadend', release);
      try {
        return send.apply(this, arguments);
      } catch (err) {
        release();
        throw err;
      }
    };
  }
  /** @param {any} owner @param {string} name @param {string} label */
  function wrapPromise(owner, name, label) {
    if (!owner || typeof owner[name] !== 'function') return;
    const orig = owner[name];
    owner[name] = function () {
      return track(orig.apply(this, arguments), label);
    };
  }
  wrapPromise(W, 'createImageBitmap', 'createImageBitmap');
  wrapPromise(W.HTMLImageElement && W.HTMLImageElement.prototype, 'decode', 'image decode');
  wrapPromise(W.BaseAudioContext && W.BaseAudioContext.prototype, 'decodeAudioData', 'decodeAudioData');
  wrapPromise(W.FontFace && W.FontFace.prototype, 'load', 'font');
  wrapPromise(W.WebAssembly, 'instantiate', 'wasm');
  wrapPromise(W.WebAssembly, 'instantiateStreaming', 'wasm');
  wrapPromise(W.WebAssembly, 'compile', 'wasm');
  wrapPromise(W.WebAssembly, 'compileStreaming', 'wasm');
  if (W.document && W.document.fonts) {
    try {
      wrapPromise(W.document.fonts, 'load', 'font');
    } catch {
      /* ignore */
    }
  }
  const tracked = new WeakSet();
  /** @param {any} el @param {string} label */
  function trackElement(el, label) {
    if (tracked.has(el)) return;
    tracked.add(el);
    const release = hold(label);
    const done = () => {
      el.removeEventListener('load', done);
      el.removeEventListener('error', done);
      tracked.delete(el);
      release();
    };
    el.addEventListener('load', done);
    el.addEventListener('error', done);
  }
  /** @param {any} proto @param {string} prop @param {string} label */
  function trackSrc(proto, prop, label) {
    const desc = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        return desc.get && desc.get.call(this);
      },
      set(v) {
        if (v !== '' && v != null) trackElement(this, `${label} ${String(v).slice(0, 120)}`);
        desc.set.call(this, v);
      },
    });
  }
  trackSrc(W.HTMLImageElement && W.HTMLImageElement.prototype, 'src', 'image');
  trackSrc(W.HTMLScriptElement && W.HTMLScriptElement.prototype, 'src', 'script');

  let loaded = W.document.readyState === 'complete';
  W.addEventListener('load', () => {
    loaded = true;
  });
  const fontsLoading = () => !!(W.document.fonts && W.document.fonts.status === 'loading');
  function ready() {
    return loaded && pending === 0 && !fontsLoading();
  }
  /** Release loads that never finish (15 s of real time) so the game cannot freeze forever. */
  function watchdog() {
    const t = real.now();
    for (const item of pendingItems.values()) {
      if (t - item.since > 15000) {
        out.warnings.push({ f: frame, m: `gave up waiting for: ${item.label}` });
        item.release();
      }
    }
  }

  // ---------------------------------------------------------------- focus, visibility, fullscreen, pointer lock
  /** Work that must happen at the start of the next frame (browser-async events, made frame-exact). */
  /** @type {Array<() => void>} */
  const atNextTick = [];
  /** @param {EventTarget} target @param {string} type */
  const fire = (target, type) => target.dispatchEvent(new Event(type, { bubbles: true }));

  const defineGetter = (/** @type {any} */ obj, /** @type {string} */ prop, /** @type {() => any} */ get) => {
    try {
      Object.defineProperty(obj, prop, { configurable: true, get });
    } catch {
      /* ignore */
    }
  };
  defineGetter(W.Document.prototype, 'hidden', () => false);
  defineGetter(W.Document.prototype, 'visibilityState', () => 'visible');
  W.Document.prototype.hasFocus = function hasFocus() {
    return true;
  };
  for (const prop of ['outerWidth', 'outerHeight']) defineGetter(W, prop, () => (prop === 'outerWidth' ? W.innerWidth : W.innerHeight));
  for (const prop of ['screenX', 'screenY', 'screenLeft', 'screenTop']) defineGetter(W, prop, () => 0);
  /** @param {Event} e */
  const swallow = (e) => {
    if (e.isTrusted) e.stopImmediatePropagation();
  };
  W.addEventListener('blur', (/** @type {Event} */ e) => e.target === W && swallow(e), true);
  W.addEventListener('focus', (/** @type {Event} */ e) => e.target === W && swallow(e), true);
  W.document.addEventListener('visibilitychange', swallow, true);

  /** @type {Element | null} */
  let fullscreenEl = null;
  const enterFullscreen = function requestFullscreen(/** @type {any} */ this_) {
    const el = this_;
    atNextTick.push(() => {
      fullscreenEl = el;
      fire(W.document, 'fullscreenchange');
    });
    return Promise.resolve();
  };
  W.Element.prototype.requestFullscreen = function () {
    return enterFullscreen(this);
  };
  if (W.Element.prototype.webkitRequestFullscreen) W.Element.prototype.webkitRequestFullscreen = W.Element.prototype.requestFullscreen;
  W.Document.prototype.exitFullscreen = function exitFullscreen() {
    atNextTick.push(() => {
      fullscreenEl = null;
      fire(W.document, 'fullscreenchange');
    });
    return Promise.resolve();
  };
  if (W.Document.prototype.webkitExitFullscreen) W.Document.prototype.webkitExitFullscreen = W.Document.prototype.exitFullscreen;
  defineGetter(W.Document.prototype, 'fullscreenElement', () => fullscreenEl);
  defineGetter(W.Document.prototype, 'webkitFullscreenElement', () => fullscreenEl);
  W.document.addEventListener('fullscreenchange', swallow, true);

  const plDesc = Object.getOwnPropertyDescriptor(W.Document.prototype, 'pointerLockElement');
  const realLockEl = () => (plDesc && plDesc.get ? plDesc.get.call(W.document) : null);
  const realRequestLock = W.Element.prototype.requestPointerLock;
  const realExitLock = W.Document.prototype.exitPointerLock;
  /** @type {Element | null} */
  let lockEl = null;
  W.Element.prototype.requestPointerLock = function requestPointerLock(/** @type {any} */ options) {
    const el = this;
    if (RECORD && realRequestLock) {
      try {
        const r = realRequestLock.call(el, options);
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch {
        /* the human can still play without a captured mouse */
      }
    }
    atNextTick.push(() => {
      lockEl = el;
      fire(W.document, 'pointerlockchange');
    });
    return Promise.resolve();
  };
  W.Document.prototype.exitPointerLock = function exitPointerLock() {
    if (RECORD && realExitLock && realLockEl()) {
      try {
        realExitLock.call(W.document);
      } catch {
        /* ignore */
      }
    }
    atNextTick.push(() => {
      lockEl = null;
      fire(W.document, 'pointerlockchange');
    });
  };
  defineGetter(W.Document.prototype, 'pointerLockElement', () => lockEl);
  /** The human pressed Esc (or alt-tabbed): the browser released the real pointer lock. */
  function virtualUnlock() {
    atNextTick.push(() => {
      if (!lockEl) return;
      lockEl = null;
      fire(W.document, 'pointerlockchange');
    });
  }
  W.document.addEventListener(
    'pointerlockchange',
    (/** @type {Event} */ e) => {
      if (!e.isTrusted) return;
      e.stopImmediatePropagation();
      if (RECORD && lockEl && !realLockEl()) {
        out.inputs.push([frame, 'pl', 0]);
        virtualUnlock();
      }
    },
    true,
  );
  W.document.addEventListener('pointerlockerror', swallow, true);

  // ---------------------------------------------------------------- input: record (real events) / replay (delivery count)
  let inputSeen = 0;
  /** @param {any} e */
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  /** @param {number} n */
  const r2 = (n) => Math.round(n * 100) / 100;
  const bit = (/** @type {number} */ button) => [1, 4, 2, 8, 16][button] || 0;
  /** @type {any[] | null} last mouse press, so the following mousedown can fill in its click count */
  let lastPress = null;
  /** Set by the recording bar so its own clicks and keys never reach the game or the tape. */
  let isBarEvent = (/** @type {Event} */ _e) => false;

  const mvDesc = Object.getOwnPropertyDescriptor(W.MouseEvent.prototype, 'movementX');
  const myDesc = Object.getOwnPropertyDescriptor(W.MouseEvent.prototype, 'movementY');
  const realMove = (/** @type {any} */ e) => [mvDesc && mvDesc.get ? mvDesc.get.call(e) : 0, myDesc && myDesc.get ? myDesc.get.call(e) : 0];

  W.addEventListener(
    'keydown',
    (/** @type {KeyboardEvent} */ e) => {
      if (!e.isTrusted || isBarEvent(e)) return;
      inputSeen++;
      if (RECORD) out.inputs.push([frame, 'kd', e.key, e.code, e.keyCode, e.location, mods(e), e.repeat ? 1 : 0]);
    },
    true,
  );
  W.addEventListener(
    'keyup',
    (/** @type {KeyboardEvent} */ e) => {
      if (!e.isTrusted || isBarEvent(e)) return;
      inputSeen++;
      if (RECORD) out.inputs.push([frame, 'ku', e.key, e.code, e.keyCode, e.location, mods(e)]);
    },
    true,
  );
  W.addEventListener(
    'pointerdown',
    (/** @type {PointerEvent} */ e) => {
      if (!e.isTrusted || e.pointerType !== 'mouse' || isBarEvent(e)) return;
      inputSeen++;
      if (RECORD) {
        lastPress = [frame, 'md', r2(e.clientX), r2(e.clientY), e.button, e.buttons, mods(e), 1];
        out.inputs.push(lastPress);
      }
    },
    true,
  );
  W.addEventListener(
    'mousedown',
    (/** @type {MouseEvent} */ e) => {
      if (!RECORD || !e.isTrusted || !lastPress) return;
      if (lastPress[0] === frame && lastPress[4] === e.button && e.detail > 1) lastPress[7] = e.detail;
    },
    true,
  );
  W.addEventListener(
    'pointerup',
    (/** @type {PointerEvent} */ e) => {
      if (!e.isTrusted || e.pointerType !== 'mouse' || isBarEvent(e)) return;
      inputSeen++;
      if (RECORD) {
        const clicks = lastPress && lastPress[4] === e.button ? lastPress[7] : 1;
        out.inputs.push([frame, 'mu', r2(e.clientX), r2(e.clientY), e.button, e.buttons, mods(e), clicks]);
      }
    },
    true,
  );
  W.addEventListener(
    'pointermove',
    (/** @type {PointerEvent} */ e) => {
      if (!e.isTrusted || e.pointerType !== 'mouse' || isBarEvent(e)) return;
      inputSeen++;
      if (!RECORD) return;
      if (e.button >= 0) {
        // a second mouse button changed while another was held ("chorded")
        const down = (e.buttons & bit(e.button)) !== 0;
        const entry = [frame, down ? 'md' : 'mu', r2(e.clientX), r2(e.clientY), e.button, e.buttons, mods(e), 1];
        if (down) lastPress = entry;
        out.inputs.push(entry);
        return;
      }
      const entry = [frame, 'mm', r2(e.clientX), r2(e.clientY), e.buttons, mods(e)];
      if (lockEl) {
        const [mx, my] = realMove(e);
        entry.push(r2(mx), r2(my));
      }
      out.inputs.push(entry);
    },
    true,
  );
  W.addEventListener(
    'wheel',
    (/** @type {WheelEvent} */ e) => {
      if (!e.isTrusted || isBarEvent(e)) return;
      inputSeen++;
      if (RECORD) {
        const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
        out.inputs.push([frame, 'wh', r2(e.clientX), r2(e.clientY), r2(e.deltaX * k), r2(e.deltaY * k), mods(e)]);
      }
    },
    { capture: true, passive: true },
  );

  // Replay: give mouse events the movementX/Y that was recorded under pointer lock.
  if (REPLAY && cfg.moves && mvDesc && mvDesc.get && myDesc && myDesc.get) {
    const moves = cfg.moves;
    /** @type {WeakMap<Event, [number, number]>} */
    const assigned = new WeakMap();
    let mvFrame = -1;
    let mvIndex = 0;
    /** @type {[number, number] | null} */
    let current = null;
    W.addEventListener(
      'pointermove',
      (/** @type {PointerEvent} */ e) => {
        if (!e.isTrusted || e.pointerType !== 'mouse' || e.button >= 0) return;
        if (frame !== mvFrame) {
          mvFrame = frame;
          mvIndex = 0;
        }
        const list = moves[String(frame)];
        current = list ? list[mvIndex++] || null : null;
        if (current) assigned.set(e, current);
      },
      true,
    );
    W.addEventListener(
      'mousemove',
      (/** @type {MouseEvent} */ e) => {
        if (e.isTrusted && current) assigned.set(e, current);
      },
      true,
    );
    const mvGet = mvDesc.get;
    const myGet = myDesc.get;
    Object.defineProperty(W.MouseEvent.prototype, 'movementX', {
      configurable: true,
      get() {
        const m = assigned.get(this);
        return m ? m[0] : mvGet.call(this);
      },
    });
    Object.defineProperty(W.MouseEvent.prototype, 'movementY', {
      configurable: true,
      get() {
        const m = assigned.get(this);
        return m ? m[1] : myGet.call(this);
      },
    });
  }

  // ---------------------------------------------------------------- things playonce cannot replay yet: say so once
  /** @param {any} owner @param {string} name @param {string} key @param {string} message */
  const warnOnConstruct = (owner, name, key, message) => {
    const Real = owner && owner[name];
    if (typeof Real !== 'function') return;
    try {
      owner[name] = new Proxy(Real, {
        construct(target, args, newTarget) {
          warnOnce(key, message, true);
          return Reflect.construct(target, args, newTarget === owner[name] ? target : newTarget);
        },
      });
    } catch {
      /* leave it */
    }
  };
  const ONLINE = 'replies from the server are not recorded, so an online game will not replay the same way';
  warnOnConstruct(W, 'Worker', 'worker', 'the game uses a Web Worker: its timing is real, so its answers may arrive at other frames in a replay');
  warnOnConstruct(W, 'SharedWorker', 'worker', 'the game uses a SharedWorker: its timing is real, so its answers may arrive at other frames in a replay');
  warnOnConstruct(W, 'WebSocket', 'online', `the game opened a WebSocket: ${ONLINE}`);
  warnOnConstruct(W, 'EventSource', 'online', `the game opened an EventSource: ${ONLINE}`);
  warnOnConstruct(W, 'RTCPeerConnection', 'online', `the game uses WebRTC: ${ONLINE}`);
  try {
    const proto = W.BaseAudioContext && W.BaseAudioContext.prototype;
    const d = proto && Object.getOwnPropertyDescriptor(proto, 'currentTime');
    if (d && d.get) {
      const realGet = d.get;
      Object.defineProperty(proto, 'currentTime', {
        configurable: true,
        enumerable: d.enumerable,
        get() {
          warnOnce('audio-clock', 'the game reads AudioContext.currentTime (the sound clock runs in real time); gameplay timed by it may drift in a replay', true);
          return realGet.call(this);
        },
      });
    }
  } catch {
    /* leave it */
  }
  try {
    const nav = W.Navigator && W.Navigator.prototype;
    const realPads = nav && nav.getGamepads;
    if (realPads) {
      Object.defineProperty(nav, 'getGamepads', {
        configurable: true,
        writable: true,
        value: function getGamepads() {
          warnOnce('gamepad', 'the game reads gamepads, which are not recorded yet (keyboard and mouse are)', true);
          return realPads.call(this);
        },
      });
    }
  } catch {
    /* leave it */
  }

  // ---------------------------------------------------------------- errors
  /** @param {any} v */
  const show = (v) => {
    if (v instanceof Error) return `${v.name}: ${v.message}`;
    if (typeof v === 'string') return v;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  W.addEventListener(
    'error',
    (/** @type {any} */ e) => {
      if (out.errors.length > 300) return;
      if (e instanceof W.ErrorEvent) {
        const err = e.error;
        out.errors.push({
          f: frame,
          kind: 'error',
          m: err instanceof Error ? `${err.name}: ${err.message}` : String(e.message),
          at: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : '',
          stack: err && err.stack ? String(err.stack).split('\n').slice(0, 6).join('\n') : '',
        });
      } else if (e.target && e.target !== W) {
        const t = e.target;
        out.errors.push({ f: frame, kind: 'load', m: `failed to load ${t.currentSrc || t.src || t.href || t.tagName}` });
      }
    },
    true,
  );
  W.addEventListener('unhandledrejection', (/** @type {PromiseRejectionEvent} */ e) => {
    if (out.errors.length > 300) return;
    const r = e.reason;
    out.errors.push({
      f: frame,
      kind: 'rejection',
      m: `Unhandled promise rejection: ${show(r)}`,
      stack: r && r.stack ? String(r.stack).split('\n').slice(0, 6).join('\n') : '',
    });
  });
  W.console.error = function error(/** @type {any[]} */ ...args) {
    if (out.errors.length <= 300) out.errors.push({ f: frame, kind: 'console', m: args.map(show).join(' ').slice(0, 500) });
    return real.consoleError(...args);
  };

  // ---------------------------------------------------------------- game numbers (optional) and checkpoints
  /** @type {null | (() => any)} */
  let watchFn = null;
  function state() {
    if (!watchFn) return undefined;
    try {
      return watchFn();
    } catch (err) {
      return { playonceWatchError: String(err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err) };
    }
  }
  /** @param {string} s */
  function fnv(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  /** @type {any} */
  let thumb = null;
  function screenSignature() {
    /** @type {HTMLCanvasElement | null} */
    let best = null;
    let bestArea = 0;
    for (const c of W.document.querySelectorAll('canvas')) {
      if (!c.width || !c.height) continue;
      const r = c.getBoundingClientRect();
      const w = Math.min(r.right, W.innerWidth) - Math.max(r.left, 0);
      const h = Math.min(r.bottom, W.innerHeight) - Math.max(r.top, 0);
      const area = w > 0 && h > 0 ? w * h : 0;
      if (area > bestArea) {
        bestArea = area;
        best = c;
      }
    }
    if (!best) return null;
    try {
      if (!thumb) {
        const c = W.document.createElement('canvas');
        c.width = 64;
        c.height = 36;
        thumb = c.getContext('2d', { willReadFrequently: true });
        thumb.imageSmoothingQuality = 'high';
      }
      thumb.clearRect(0, 0, 64, 36);
      thumb.drawImage(best, 0, 0, 64, 36);
      const d = thumb.getImageData(0, 0, 64, 36).data;
      const cells = new Uint8Array(16 * 9);
      for (let by = 0; by < 9; by++) {
        for (let bx = 0; bx < 16; bx++) {
          let sum = 0;
          for (let y = 0; y < 4; y++) {
            for (let x = 0; x < 4; x++) {
              const i = ((by * 4 + y) * 64 + bx * 4 + x) * 4;
              sum += (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
            }
          }
          cells[by * 16 + bx] = Math.round(sum / 16);
        }
      }
      let bin = '';
      for (const v of cells) bin += String.fromCharCode(v);
      return btoa(bin);
    } catch {
      warnOnce('canvas-read', 'could not read the game canvas (cross-origin image?) — screen comparison is off');
      return null;
    }
  }
  let lastCheckpointFrame = -1;
  function checkpoint() {
    lastCheckpointFrame = frame;
    let text = '';
    try {
      text = fnv(W.document.body ? W.document.body.innerText : '');
    } catch {
      /* ignore */
    }
    let st = null;
    const s = state();
    if (s !== undefined) {
      try {
        st = JSON.stringify(s);
        if (st && st.length > 4000) st = `#${fnv(st)}`;
      } catch {
        st = null;
      }
    }
    out.checkpoints.push([frame, screenSignature(), text, st]);
  }

  // ---------------------------------------------------------------- the frame step
  let ticking = false;
  /** @type {Array<(frame: number) => void>} */
  const afterTick = [];
  function tick() {
    if (ticking) return;
    ticking = true;
    try {
      frame += 1;
      const target = frame * DT;
      for (const fn of atNextTick.splice(0)) {
        try {
          fn();
        } catch (err) {
          report(err);
        }
      }
      let fired = 0;
      for (;;) {
        const t = nextTimer(target);
        if (!t) break;
        fireTimer(t);
        if (++fired > 20000) {
          warnOnce('timer-storm', `more than 20000 timers in one frame at frame ${frame} — the rest waits for the next frame`);
          break;
        }
      }
      vt = target;
      rafRunning = rafQueue;
      rafQueue = new Map();
      for (const [id, cb] of rafRunning) {
        rafRunning.delete(id);
        try {
          cb(vt);
        } catch (err) {
          report(err);
        }
      }
      if (frame % cfg.checkpointEvery === 0) checkpoint();
      for (const fn of afterTick) fn(frame);
    } finally {
      ticking = false;
    }
  }

  // A macrotask boundary: lets every microtask (promise callback) of the last frame finish first.
  const channel = new real.MessageChannel();
  /** @type {Array<() => void>} */
  const yielders = [];
  channel.port1.onmessage = () => {
    const r = yielders.shift();
    if (r) r();
  };
  const yieldTask = () =>
    new Promise((resolve) => {
      yielders.push(() => resolve(undefined));
      channel.port2.postMessage(0);
    });
  const realSleep = (/** @type {number} */ ms) => new Promise((resolve) => real.setTimeout(resolve, ms));
  async function waitReady(maxMs = 20000) {
    const start = real.now();
    while (!ready()) {
      watchdog();
      if (real.now() - start > maxMs) {
        for (const item of [...pendingItems.values()]) {
          out.warnings.push({ f: frame, m: `gave up waiting for: ${item.label}` });
          item.release();
        }
        loaded = true;
        break;
      }
      await realSleep(4);
    }
  }

  // ---------------------------------------------------------------- record: drive frames from the real display clock
  let recording = RECORD;
  let clockRunning = RECORD;
  let finalSent = false;
  /** @type {null | ((batch: any) => any)} */
  let sink = null;
  let lastFlush = 0;
  function takeOut() {
    const batch = {
      frame,
      inputs: out.inputs.splice(0),
      flags: out.flags.splice(0),
      errors: out.errors.splice(0),
      checkpoints: out.checkpoints.splice(0),
      warnings: out.warnings.splice(0),
    };
    return batch;
  }
  function flush(force = false) {
    if (!sink) sink = typeof W.__playonceSink === 'function' ? W.__playonceSink : null;
    if (!sink) return;
    const t = real.now();
    if (!force && t - lastFlush < 250) return;
    lastFlush = t;
    try {
      const r = sink(takeOut());
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch {
      /* Node is gone */
    }
  }
  if (RECORD) {
    let last = -1;
    let acc = 0;
    let pumping = false;
    const loop = (/** @type {number} */ ts) => {
      if (!recording) return;
      real.raf(loop);
      const elapsed = last < 0 ? 0 : Math.min(ts - last, 100);
      last = ts;
      if (pumping || !clockRunning) return;
      if (!ready()) {
        watchdog();
        acc = 0;
        return;
      }
      acc += elapsed;
      let n = 0;
      while (acc >= DT - 0.5 && n < 4) {
        acc -= DT;
        n++;
      }
      if (n === 4) acc = Math.min(acc, DT);
      if (!n) return;
      pumping = true;
      (async () => {
        for (let i = 0; i < n && clockRunning; i++) {
          if (!ready()) break;
          tick();
          if (i < n - 1) await yieldTask();
        }
        pumping = false;
        flush();
      })();
    };
    real.raf(loop);
  }

  // ---------------------------------------------------------------- APIs
  const internal = {
    version: 1,
    get frame() {
      return frame;
    },
    get inputSeen() {
      return inputSeen;
    },
    get pending() {
      return [...pendingItems.values()].map((p) => p.label);
    },
    ready,
    waitReady,
    /**
     * Replay: run n frames, each in its own task. Resolves with the frame number reached.
     * `expectedInputs` = how many input events Node has sent so far; wait until the page has seen them all
     * (Chrome delivers mouse moves with the next display frame, a little after the command returns).
     */
    async runFrames(/** @type {number} */ n, /** @type {number} */ expectedInputs = 0) {
      if (inputSeen < expectedInputs) {
        const start = real.now();
        while (inputSeen < expectedInputs && real.now() - start < 1500) await realSleep(1);
        if (inputSeen < expectedInputs) {
          warnOnce('lost-input', `some recorded input never reached the page (first at frame ${frame}); the replay may drift from here`);
          inputSeen = expectedInputs;
        }
      }
      for (let i = 0; i < n; i++) {
        if (!ready()) await waitReady();
        tick();
        await yieldTask();
      }
      return frame;
    },
    state,
    virtualUnlock,
    hasWatch: () => !!watchFn,
    /** A checkpoint at this frame (the end of a tape), unless there is one already. */
    checkpointNow() {
      if (lastCheckpointFrame !== frame) checkpoint();
    },
    takeOut,
    flush,
    /** Record: add a flag at this frame. */
    flag(/** @type {string} */ note = '') {
      const f = { f: frame, note };
      out.flags.push(f);
      flush(true);
      return frame;
    },
    /** Record: stop the clock and send everything to Node. */
    finish(/** @type {string} */ note = '', /** @type {string} */ endedBy = 'finished') {
      if (!RECORD || finalSent) return frame;
      finalSent = true;
      if (recording || clockRunning) internal.finishClock();
      const batch = takeOut();
      try {
        const r = (sink || W.__playonceSink)({ ...batch, final: true, note, endedBy });
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch {
        /* Node is gone */
      }
      return frame;
    },
    get recording() {
      return recording;
    },
    /**
     * Record: the end of the tape. Freeze the game (no more frames, no more recorded input) while the human types
     * the note, and take a last checkpoint so the very end is compared too.
     */
    finishClock() {
      clockRunning = false;
      recording = false;
      if (lastCheckpointFrame !== frame) checkpoint();
    },
    realSetTimeout: real.setTimeout,
    realClearTimeout: real.clearTimeout,
    setBarFilter(/** @type {(e: Event) => boolean} */ fn) {
      isBarEvent = fn;
    },
    afterTick,
    lang: cfg.lang || '',
  };
  Object.defineProperty(W, '__playonceInternal', { value: internal, configurable: false, enumerable: false });

  /** Public, tiny API for games: window.playonce?.watch(() => ({ x: player.x, y: player.y })) */
  const publicApi = Object.freeze({
    version: cfg.version || '',
    mode: cfg.mode,
    get frame() {
      return frame;
    },
    /** Tell playonce which game numbers to compare and show. Call once; the function is called when needed. */
    watch(/** @type {() => any} */ fn) {
      if (typeof fn === 'function') watchFn = fn;
    },
  });
  Object.defineProperty(W, 'playonce', { value: publicApi, configurable: true, enumerable: false, writable: false });

  if (RECORD && recBar) {
    try {
      recBar(internal, cfg);
    } catch (err) {
      real.consoleWarn('[playonce] recording bar failed:', err);
    }
  }
}

/**
 * The recording bar: a small pill at the top of the game window. F8 = flag, F9 = finish.
 * Its own clicks and keys never reach the game (they are stopped at the window before the game sees them).
 * @param {any} api
 * @param {RuntimeConfig} cfg
 */
function recBarMain(api, cfg) {
  /** @type {any} */
  const W = window;
  const ko = /^ko\b/i.test(cfg.lang || W.navigator.language || '');
  const T = ko
    ? {
        rec: '녹화 중',
        flag: '깃발',
        finish: '끝내기',
        flagged: '깃발',
        hint: 'F8 = 버그 순간 표시 · F9 = 끝내기',
        ask: '무엇이 잘못됐나요? (한 줄)',
        placeholder: '예: 오른쪽 벽에 붙어 점프하면 벽을 뚫고 떨어짐',
        save: '저장',
        saved: '저장했습니다. 이 창을 닫아도 됩니다.',
        loading: '불러오는 중…',
      }
    : {
        rec: 'REC',
        flag: 'Flag',
        finish: 'Finish',
        flagged: 'Flag',
        hint: 'F8 = mark the bug moment · F9 = finish',
        ask: 'What went wrong? (one line)',
        placeholder: 'e.g. jumping against the right wall falls through it',
        save: 'Save',
        saved: 'Saved. You can close this window.',
        loading: 'loading…',
      };

  const host = W.document.createElement('playonce-bar');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
<style>
:host { all: initial; position: fixed; z-index: 2147483647; top: 6px; left: 50%; transform: translateX(-50%);
  font: 600 12px/1 system-ui, -apple-system, "Segoe UI", "Malgun Gothic", sans-serif; color: #fff; user-select: none; }
.pill { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 10px; border-radius: 999px;
  background: rgba(17, 17, 20, .86); box-shadow: 0 2px 10px rgba(0,0,0,.35); backdrop-filter: blur(6px); white-space: nowrap; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: #ff3b3b; animation: blink 1.2s steps(2, start) infinite; }
@keyframes blink { to { visibility: hidden; } }
.time { font-variant-numeric: tabular-nums; opacity: .9; min-width: 38px; }
.hint { opacity: .6; font-weight: 500; }
button { all: unset; cursor: pointer; padding: 5px 10px; border-radius: 999px; background: rgba(255,255,255,.12); }
button:hover { background: rgba(255,255,255,.22); }
button.stop { background: #ff3b3b; }
button.stop:hover { background: #ff5a5a; }
.toast { position: absolute; top: 40px; left: 50%; transform: translateX(-50%); padding: 6px 12px; border-radius: 8px;
  background: #ffcc00; color: #111; opacity: 0; transition: opacity .2s; pointer-events: none; }
.toast.on { opacity: 1; }
.note { display: none; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; width: min(460px, 90vw);
  background: rgba(17, 17, 20, .94); box-shadow: 0 6px 24px rgba(0,0,0,.45); }
.note.on { display: flex; }
.note label { font-size: 13px; }
.note input { all: unset; background: #fff; color: #111; border-radius: 8px; padding: 9px 10px; font: 500 14px system-ui, sans-serif; }
.note .row { display: flex; gap: 8px; justify-content: flex-end; align-items: center; }
.note .row span { margin-right: auto; opacity: .6; font-weight: 500; }
</style>
<div class="pill" part="pill">
  <span class="dot"></span><b>${T.rec}</b><span class="time">0.0s</span>
  <button data-act="flag" tabindex="-1">🚩 ${T.flag} <span class="count"></span></button>
  <button data-act="finish" class="stop" tabindex="-1">■ ${T.finish}</button>
  <span class="hint">${T.hint}</span>
</div>
<div class="note">
  <label>${T.ask}</label>
  <input type="text" maxlength="200" placeholder="${T.placeholder}">
  <div class="row"><span class="flags"></span><button data-act="save">${T.save}</button></div>
</div>
<div class="toast"></div>`;
  const $ = (/** @type {string} */ s) => /** @type {any} */ (root.querySelector(s));
  const pill = $('.pill');
  const note = $('.note');
  const input = $('input');
  const time = $('.time');
  const count = $('.count');
  const toast = $('.toast');
  let flags = 0;
  let finishing = false;
  let toastTimer = 0;

  const isHotkey = (/** @type {any} */ e) => (e.type === 'keydown' || e.type === 'keyup') && (e.key === 'F8' || e.key === 'F9');
  api.setBarFilter((/** @type {Event} */ e) => isHotkey(e) || e.composedPath().includes(host));

  const fps = cfg.fps;
  const fmt = (/** @type {number} */ f) => {
    const s = f / fps;
    const m = Math.floor(s / 60);
    return m ? `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
  };
  api.afterTick.push((/** @type {number} */ f) => {
    if (f % 6 === 0) time.textContent = fmt(f);
  });

  function addFlag() {
    if (finishing) return;
    const f = api.flag('');
    flags++;
    count.textContent = `· ${flags}`;
    toast.textContent = `🚩 ${T.flagged} ${flags} — ${fmt(f)} (frame ${f})`;
    toast.classList.add('on');
    api.realClearTimeout(toastTimer);
    toastTimer = api.realSetTimeout(() => toast.classList.remove('on'), 1600);
  }
  function startFinish() {
    if (finishing) return;
    finishing = true;
    api.finishClock();
    api.flush(true);
    pill.style.display = 'none';
    api.realClearTimeout(toastTimer);
    toast.classList.remove('on'); // a flag notice must not cover the note box
    note.classList.add('on');
    $('.flags').textContent = flags ? `🚩 × ${flags}` : '';
    input.focus();
  }
  function save() {
    const text = String(input.value || '').trim();
    note.innerHTML = `<label>${T.saved}</label>`;
    api.finish(text, 'finished');
  }

  /** @param {any} e */
  const guard = (e) => {
    if (!e.isTrusted) return;
    const inBar = e.composedPath().includes(host);
    if (e.type === 'keydown' && !inBar) {
      if (e.key === 'F8') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) addFlag();
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        e.stopImmediatePropagation();
        startFinish();
        return;
      }
    }
    if (e.type === 'keyup' && !inBar && (e.key === 'F8' || e.key === 'F9')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!inBar) return;
    e.stopImmediatePropagation();
    if (e.type === 'mousedown' || e.type === 'pointerdown') {
      if (!e.composedPath().includes(input)) e.preventDefault(); // keep keyboard focus on the game
    }
    if (e.type === 'click') {
      const btn = e.composedPath().find((/** @type {any} */ n) => n && n.dataset && n.dataset.act);
      const act = btn && btn.dataset.act;
      if (act === 'flag') addFlag();
      else if (act === 'finish') startFinish();
      else if (act === 'save') save();
    }
    if (e.type === 'keydown' && e.key === 'Enter' && finishing) save();
  };
  for (const type of ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchend', 'touchmove']) {
    W.addEventListener(type, guard, { capture: true, passive: false });
  }
  const mount = () => W.document.documentElement.appendChild(host);
  if (W.document.readyState === 'loading') W.document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
}

/**
 * Source text for page.addInitScript().
 * @param {RuntimeConfig} cfg
 */
export function runtimeSource(cfg) {
  const bar = cfg.mode === 'record' && cfg.bar !== false ? recBarMain.toString() : 'null';
  return `(${runtimeMain.toString()})(${JSON.stringify(cfg)}, ${bar});`;
}
