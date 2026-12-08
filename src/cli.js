// @ts-check
import { parseArgs } from 'node:util';
import { setupAgents } from './agent-setup.js';
import { cmdCheck, cmdList, cmdRecord, cmdReplay, cmdTest } from './commands.js';
import { readConfig } from './config.js';
import { serveMcp } from './mcp.js';
import { VERSION } from './record.js';
import { parseTarget } from './session.js';
import { findRoot } from './tape.js';
import { PlayonceError, parseSize } from './util.js';

const HELP = `playonce ${VERSION} — play your web game once to show a bug; your AI agent replays it.

Usage
  playonce record [game]        open the game in a window and record you playing
                                F8 = mark the moment of the bug, F9 = finish and write one line
  playonce list                 list the tapes of this project
  playonce replay <tape>        replay a tape headless: pictures and game numbers around each flag
  playonce check <tape> ...     turn a tape into a test: "at frame N, this must be true"
  playonce test [tape ...]      replay every tape that has checks; exit code 1 if one fails
  playonce init                 teach this project's AI agents to use playonce
                                (AGENTS.md / CLAUDE.md, a Claude Code skill, .mcp.json)
  playonce mcp                  run as an MCP server for Claude Code, Codex, Cursor...

  [game] is a URL (http://localhost:5173), a port (:5173), a folder or an .html file.
  <tape> is a tape number (001 or 1) or part of its name.

Examples
  playonce record http://localhost:5173
  playonce record dist --size 960x540
  playonce record --serve "npm run dev"
  playonce replay 001
  playonce replay 001 --at 560-600 --eval "player.vy"
  playonce check 001 --frame 600 --expect "state.y < 600" --why "the floor must stop the fall"
  playonce test

Options
  record:  --serve <cmd>        start the dev server with this command (and again for every replay)
           --port <n>           port of the --serve server, if it does not print its URL
           --size <WxH>         game window size (default 1280x720; replays use the same size)
           --note <text>        the one-line note, instead of typing it at the end
           --dark               prefers-color-scheme: dark
           --no-verify          skip the replay check right after recording
  replay:  --at <frames>        frames to look at: 812, 800-900, 13.5s (repeatable)
           --eval <js>          a JavaScript expression to show at each of those frames (repeatable);
                                the game's numbers are in \`state\` (see window.playonce.watch)
           --headed             show the replay in a window
  check:   --frame <n | a-b>    the frame (or every frame in a range) to check
           --expect <js>        must be true there, e.g. "state.y < 600"
           --why <text>         what the check protects, shown when it fails
           --remove <n>         remove check number n instead
  test:    --allow-errors       do not fail a tape because the game threw an error
           --json               print results as JSON
  all:     --browser <name>     chrome | msedge | chromium | /path/to/browser
  -h, --help, --version

Settings can live in playonce.config.json: { "game": "http://localhost:5173", "serve": "npm run dev", "size": "1280x720" }
Tapes are saved in .playonce/tapes/ — commit them, they are your tests. Pictures go to .playonce/out/ (git-ignored).
Exit codes: 0 = ok, 1 = a test failed, 2 = could not run.`;

/**
 * @param {string[]} argv
 * @returns {Promise<number>} exit code
 */
export async function main(argv) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        serve: { type: 'string' },
        port: { type: 'string' },
        size: { type: 'string' },
        note: { type: 'string' },
        dark: { type: 'boolean' },
        'no-verify': { type: 'boolean' },
        at: { type: 'string', multiple: true },
        eval: { type: 'string', multiple: true },
        headed: { type: 'boolean' },
        frame: { type: 'string' },
        expect: { type: 'string' },
        why: { type: 'string' },
        remove: { type: 'string' },
        'allow-errors': { type: 'boolean' },
        json: { type: 'boolean' },
        browser: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
      },
    }));
  } catch (err) {
    process.stderr.write(`${/** @type {Error} */ (err).message}\n\nRun playonce --help for usage.\n`);
    return 2;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command || command === 'help') {
    process.stdout.write(`${HELP}\n`);
    return command || values.help ? 0 : 2;
  }

  const out = (/** @type {string} */ s) => process.stdout.write(`${s}\n`);
  try {
    const root = findRoot();
    switch (command) {
      case 'record': {
        const config = readConfig(root);
        const game = rest[0] || config.game || '';
        const serve = values.serve || (rest[0] ? undefined : config.serve);
        const target = parseTarget(game, root, { serve, port: values.port ? Number(values.port) : config.port });
        const sizeText = values.size || config.size;
        const r = await cmdRecord({
          root,
          target,
          size: sizeText ? parseSize(sizeText) : undefined,
          note: values.note,
          headed: true,
          verify: !values['no-verify'],
          colorScheme: values.dark ? 'dark' : 'light',
          browser: values.browser || config.browser,
          log: out,
        });
        out('');
        out(r.text);
        return 0;
      }
      case 'list':
      case 'ls': {
        out((await cmdList(root)).text);
        return 0;
      }
      case 'replay':
      case 'show': {
        const r = await cmdReplay(root, rest[0], { at: values.at, evals: values.eval, headed: values.headed, browser: values.browser });
        out(r.text);
        return 0;
      }
      case 'check': {
        const r = await cmdCheck(root, rest[0], {
          frame: values.frame,
          expect: values.expect,
          why: values.why,
          remove: values.remove !== undefined ? Number(values.remove) : undefined,
          browser: values.browser,
        });
        out(r.text);
        return 0;
      }
      case 'test': {
        const r = await cmdTest(root, rest, { allowErrors: values['allow-errors'], browser: values.browser });
        out(values.json ? JSON.stringify({ ok: r.ok, results: r.results }, null, 2) : r.text);
        return r.ok ? 0 : 1;
      }
      case 'init': {
        const done = await setupAgents(process.cwd());
        out(['playonce is set up for this project:', ...done.map((d) => `  ${d}`), '', 'Record your first tape:  npx playonce record <url | folder>'].join('\n'));
        return 0;
      }
      case 'mcp': {
        await serveMcp();
        return 0;
      }
      default:
        process.stderr.write(`Unknown command "${command}". Run playonce --help.\n`);
        return 2;
    }
  } catch (err) {
    if (err instanceof PlayonceError) {
      process.stderr.write(`playonce: ${err.message}\n`);
      return 2;
    }
    throw err;
  }
}
