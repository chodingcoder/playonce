# Contributing to playonce

Thanks for helping! playonce has one promise: **a replay is the same run the human played**, and when it cannot be, playonce says so. Changes that keep that promise, or make reports clearer for agents, are the most welcome.

## Setup

```bash
git clone <your fork>
cd playonce
npm install
npm run check      # type-check + all tests (needs Chrome, Edge or Chromium installed)
```

Try it on the example: `cd examples/sky-hopper && node ../../bin/playonce.js replay 1`.

## Project layout

| Path | What it does |
|---|---|
| `src/runtime.js` | Code that runs **inside the page**: the virtual clock, seeded randomness, the loading gate, input recording, checkpoints, the recording bar |
| `src/record.js` | Opens the game in a window, collects what the page sends, builds and verifies the tape |
| `src/replay.js` | Headless replay: sends inputs as trusted DevTools input after the right frame, takes pictures, evaluates checks |
| `src/compare.js` | Compares checkpoints of a recording and a replay |
| `src/commands.js` | The text reports shared by the CLI and the MCP server |
| `src/cli.js` / `src/mcp.js` | Command line and MCP server (stdio JSON-RPC, written by hand) |
| `src/tape.js` | Tape files: reading, writing, finding |
| `src/sheet.js` | Contact-sheet pictures (drawn by the browser, no image libraries) |
| `test/fixtures/` | Small games: one full of randomness and timers, one with pointer lock, one that *cannot* be replayed (Web Worker) |

## Adding support for something that cannot be replayed yet

1. Add a fixture game in `test/fixtures/` that uses it, and a test in `test/e2e.test.js` that records it with scripted input and expects `tape.verified.ok`.
2. Make it repeatable in `src/runtime.js`. Keep the real behaviour when recording; make replays follow the tape.
3. If it can only be detected, not fixed, add a `warnOnce(..., true)` so drifting replays name it as a possible cause.
4. Update "Limits" in both READMEs and `CHANGELOG.md`.

## Pull requests

- Keep them focused. One thing per PR.
- `npm run check` must pass.
- When you change a report, show before/after in the PR description.
- Tests must stay silent (games are muted in headless runs) and must not open windows.
