# Changelog

## 0.1.0 — first release

- `playonce record`: play your web game in a Chrome window with a small recording bar. **F8** flags the moment of the bug, **F9** finishes with a one-line note. The tape is checked right away: playonce replays it and confirms it plays the same way.
- Identical replays without changing the game: a virtual 60 fps clock (`performance.now`, `Date`, timers, `requestAnimationFrame`, event timestamps), seeded `Math.random` / `crypto`, and a loading gate that stops time while files, images, fonts, audio or WebAssembly load. Focus, visibility, fullscreen and pointer lock are virtual.
- Keyboard, mouse, wheel and pointer-lock movement are recorded per frame and replayed as trusted browser input.
- Checkpoints every half second and at the end (canvas thumbnail, page text hash, watched numbers): every replay is compared with the recording and the first difference is reported, with a likely cause when the game uses something that cannot be replayed (Web Workers, WebSocket/WebRTC, the audio clock, gamepads).
- `playonce replay`: headless replay with a text report (keys held, game numbers, errors with stacks) and contact-sheet pictures of the frames before each flag; `--at` frames, `--eval` expressions, `--headed`.
- `playonce check` / `playonce test`: turn tapes into regression tests (a JavaScript condition at a frame or over a range); uncaught errors fail too. Exit codes for CI.
- Optional one line in the game: `window.playonce?.watch(() => ({ ... }))`.
- MCP server (`playonce mcp`, stdio, no SDK): list_tapes, replay_tape (with images), view_frame, add_check, remove_check, run_tests, record_tape.
- `playonce init`: notes in CLAUDE.md / AGENTS.md, a Claude Code skill, and the MCP server in `.mcp.json`.
- Uses the installed Chrome, Edge, Brave or Chromium. No browser download.
