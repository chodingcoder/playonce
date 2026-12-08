// @ts-check
/**
 * playonce as an MCP server (stdio, newline-delimited JSON-RPC 2.0). Written by hand: no SDK dependency.
 * stdout carries only protocol messages; everything else goes to stderr.
 */
import { createInterface } from 'node:readline';
import { cmdCheck, cmdList, cmdRecord, cmdReplay, cmdTest } from './commands.js';
import { VERSION } from './record.js';
import { replayTape } from './replay.js';
import { parseTarget } from './session.js';
import { findRoot, findTape } from './tape.js';
import { PlayonceError, frameTime, parseSize } from './util.js';

const PROTOCOL = '2025-06-18';

const INSTRUCTIONS = `playonce replays a recording ("tape") of a human playing a web game, frame by frame and identically, so you can see the bug they saw without playing yourself.
Typical loop: list_tapes → replay_tape (pictures + game numbers around the 🚩 flag the human set) → view_frame / evaluate expressions to find the cause → fix the code → add_check (a condition that must hold at a frame) → run_tests until it passes.
Frames are 1/60 s. "state" in expressions is what the game reports through window.playonce.watch(...), if it does.`;

/** @type {Array<{ name: string, description: string, inputSchema: any, annotations?: any }>} */
const TOOLS = [
  {
    name: 'list_tapes',
    description: 'List the recorded tapes of this project (id, title = the human\'s note, length, flags, checks).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'replay_tape',
    description:
      'Replay a tape headless and report what happened: whether it still plays like the recording, the game numbers and keys held at frames around each flag (or the frames you ask for), errors, and a contact-sheet picture of those frames. Use this first to see the bug.',
    inputSchema: {
      type: 'object',
      properties: {
        tape: { type: 'string', description: 'Tape number (e.g. "1" or "001") or part of its name.' },
        frames: { type: 'array', items: { type: 'string' }, description: 'Optional frames to look at instead of the flags: "812", "800-900" or "13.5s". At most 600 frames per range (8 pictures are taken across a range).' },
        evals: { type: 'array', items: { type: 'string' }, description: 'Optional JavaScript expressions evaluated in the page at each of those frames, e.g. "player.vy" or "state.y". `state` = the watched game numbers, `frame` = the frame number.' },
      },
      required: ['tape'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'view_frame',
    description: 'Replay a tape up to one frame and return a full-size screenshot of the game there, its watched numbers, and the values of any expressions you give. Use it to look closely at one moment.',
    inputSchema: {
      type: 'object',
      properties: {
        tape: { type: 'string', description: 'Tape number or part of its name.' },
        frame: { type: 'string', description: 'The frame: "812" or "13.5s".' },
        evals: { type: 'array', items: { type: 'string' }, description: 'JavaScript expressions to evaluate there. `state` and `frame` are available.' },
      },
      required: ['tape', 'frame'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_check',
    description:
      'Turn a tape into a regression test: at a frame (or every frame of a range), a JavaScript expression must be truthy. The check is tried right away and the answer says whether it passes now. Add it before or after fixing; once fixed, run_tests must pass.',
    inputSchema: {
      type: 'object',
      properties: {
        tape: { type: 'string', description: 'Tape number or part of its name.' },
        frame: { type: 'string', description: 'A frame ("600"), a range ("560-640", checked on every frame, at most 3600) or a time ("10s").' },
        expect: { type: 'string', description: 'Expression that must be truthy, e.g. "state.y < 600" or "document.querySelector(\'#hp\').textContent !== \'0\'".' },
        why: { type: 'string', description: 'What the check protects, in a few words. Shown when it fails.' },
      },
      required: ['tape', 'frame', 'expect'],
      additionalProperties: false,
    },
  },
  {
    name: 'remove_check',
    description: 'Remove check number n (1-based, as list_tapes shows them) from a tape.',
    inputSchema: {
      type: 'object',
      properties: { tape: { type: 'string' }, n: { type: 'integer', minimum: 1 } },
      required: ['tape', 'n'],
      additionalProperties: false,
    },
    annotations: { destructiveHint: true },
  },
  {
    name: 'run_tests',
    description: 'Replay every tape that has checks (or the ones named) and evaluate the checks. A tape fails if a check fails or the game throws an uncaught error.',
    inputSchema: {
      type: 'object',
      properties: {
        tapes: { type: 'array', items: { type: 'string' }, description: 'Optional tape numbers; default all.' },
        allow_errors: { type: 'boolean', description: 'Do not fail a tape because of uncaught errors.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'record_tape',
    description:
      'Open the game in a browser window on the user\'s screen so THEY can play and show the bug (F8 marks the moment, F9 finishes with a one-line note). Waits until they finish, which can take minutes. Only call this when the user asks to record; it needs a person at the computer.',
    inputSchema: {
      type: 'object',
      properties: {
        game: { type: 'string', description: 'URL (http://localhost:5173), port (":5173"), folder or .html file. Default: "game" in playonce.config.json.' },
        serve: { type: 'string', description: 'Optional dev server command, e.g. "npm run dev".' },
        size: { type: 'string', description: 'Window size, default "1280x720".' },
      },
      additionalProperties: false,
    },
  },
];

/** @param {any} v */
const str = (v) => (v === undefined || v === null ? undefined : String(v));

/**
 * @param {string} name @param {any} args
 * @param {{ progress: (msg: string) => void }} ctx
 * @returns {Promise<Array<{ type: 'text', text: string } | { type: 'image', data: string, mimeType: string }>>}
 */
async function callTool(name, args, ctx) {
  const root = findRoot();
  args = args || {};
  switch (name) {
    case 'list_tapes':
      return [{ type: 'text', text: (await cmdList(root)).text }];
    case 'replay_tape': {
      const r = await cmdReplay(root, str(args.tape) || '', { at: args.frames, evals: args.evals });
      /** @type {any[]} */
      const content = [{ type: 'text', text: r.text }];
      for (const s of r.result.sheets.slice(0, 4)) content.push({ type: 'image', data: s.jpeg.toString('base64'), mimeType: 'image/jpeg' });
      return content;
    }
    case 'view_frame': {
      const tape = await findTape(root, str(args.tape) || '');
      const frameText = str(args.frame) || '';
      const m = /^(\d+(?:\.\d+)?)s$/.exec(frameText.trim());
      const frame = m ? Math.round(Number(m[1]) * tape.fps) : Number(frameText);
      if (!Number.isInteger(frame) || frame < 0) throw new PlayonceError(`"${frameText}" is not a frame number (use 812 or 13.5s).`);
      const r = await replayTape(tape, { root, capture: [frame], evals: args.evals, untilEnd: false });
      const c = r.captures[0];
      const lines = [`Tape ${tape.id} at frame ${frame} (${frameTime(frame, tape.fps)})${frame > tape.frames ? ` — after the end of the recording (${tape.frames}); the game kept running with no input` : ''}`];
      if (c?.state !== undefined) lines.push(`state: ${JSON.stringify(c.state)}`);
      for (const ev of c?.evals || []) lines.push(`${ev.expr} = ${ev.error ? `ERROR ${ev.error}` : JSON.stringify(ev.value)}`);
      const errs = r.errors.filter((e) => e.f <= frame);
      if (errs.length) lines.push(`errors so far: ${errs.slice(0, 5).map((e) => `frame ${e.f} ${e.kind}: ${e.m}`).join(' | ')}`);
      /** @type {any[]} */
      const content = [{ type: 'text', text: lines.join('\n') }];
      if (c?.jpeg) content.push({ type: 'image', data: c.jpeg.toString('base64'), mimeType: 'image/jpeg' });
      return content;
    }
    case 'add_check': {
      const r = await cmdCheck(root, str(args.tape) || '', { frame: str(args.frame), expect: str(args.expect), why: str(args.why) });
      return [{ type: 'text', text: r.text }];
    }
    case 'remove_check': {
      const r = await cmdCheck(root, str(args.tape) || '', { remove: Number(args.n) });
      return [{ type: 'text', text: r.text }];
    }
    case 'run_tests': {
      const r = await cmdTest(root, (args.tapes || []).map(String), { allowErrors: !!args.allow_errors, onTape: ctx.progress });
      return [{ type: 'text', text: r.text }];
    }
    case 'record_tape': {
      const { readConfig } = await import('./config.js');
      const config = readConfig(root);
      const game = str(args.game) || config.game || '';
      const target = parseTarget(game, root, { serve: str(args.serve) || (args.game ? undefined : config.serve), port: config.port });
      const size = str(args.size) || config.size;
      const r = await cmdRecord({ root, target, size: size ? parseSize(size) : undefined, headed: true, log: ctx.progress });
      return [{ type: 'text', text: r.text }];
    }
    default:
      throw new PlayonceError(`Unknown tool "${name}".`);
  }
}

/**
 * Run the MCP server on stdin/stdout until stdin closes.
 * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream }} [io]
 */
export function serveMcp(io = {}) {
  const input = io.input || process.stdin;
  const output = io.output || process.stdout;
  // Anything that tries to print to stdout would break the protocol.
  if (output === process.stdout) {
    console.log = console.info = console.warn = console.debug = (...a) => process.stderr.write(`${a.join(' ')}\n`);
  }
  const send = (/** @type {any} */ msg) => output.write(`${JSON.stringify(msg)}\n`);
  const rl = createInterface({ input, crlfDelay: Infinity });
  let pending = 0;
  let closed = false;
  /** @type {() => void} */
  let resolveDone = () => {};
  const done = new Promise((r) => (resolveDone = () => r(undefined)));
  const maybeExit = () => {
    if (closed && pending === 0) resolveDone();
  };

  /** @param {any} msg */
  const handle = async (msg) => {
    const { id, method, params } = msg;
    const isRequest = id !== undefined && id !== null;
    try {
      let result;
      switch (method) {
        case 'initialize':
          result = {
            protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'playonce', title: 'playonce', version: VERSION },
            instructions: INSTRUCTIONS,
          };
          break;
        case 'ping':
          result = {};
          break;
        case 'tools/list':
          result = { tools: TOOLS };
          break;
        case 'tools/call': {
          const token = params?._meta?.progressToken;
          let step = 0;
          const progress = (/** @type {string} */ message) => {
            process.stderr.write(`${message}\n`);
            if (token !== undefined) send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++step, message } });
          };
          try {
            const content = await callTool(params?.name, params?.arguments, { progress });
            result = { content, isError: false };
          } catch (err) {
            const text = err instanceof PlayonceError ? err.message : `${/** @type {Error} */ (err).stack || err}`;
            result = { content: [{ type: 'text', text: `playonce: ${text}` }], isError: true };
          }
          break;
        }
        case 'resources/list':
          result = { resources: [] };
          break;
        case 'prompts/list':
          result = { prompts: [] };
          break;
        default:
          if (!isRequest) return; // notifications such as notifications/initialized
          send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
          return;
      }
      if (isRequest) send({ jsonrpc: '2.0', id, result });
    } catch (err) {
      if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(/** @type {Error} */ (err).message || err) } });
    }
  };

  rl.on('line', (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const batch = Array.isArray(msg) ? msg : [msg];
    for (const m of batch) {
      pending++;
      handle(m).finally(() => {
        pending--;
        maybeExit();
      });
    }
  });
  rl.on('close', () => {
    closed = true;
    maybeExit();
  });
  process.stderr.write(`playonce ${VERSION} MCP server ready (stdio)\n`);
  return done;
}
