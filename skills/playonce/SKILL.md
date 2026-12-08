---
name: playonce
description: Find and fix a bug in a web game (canvas, Three.js, Phaser, Pixi...) that the user recorded by playing it once with playonce. Replays the recording frame by frame, identically, so you can see the bug without playing yourself; then turns the recording into a regression test. Use when the user mentions a playonce tape, a recorded bug, or `.playonce/tapes/`.
---

# playonce

You cannot play the game. The user played it once and playonce recorded every input plus the random seed and the clock, so the replay is identical every time. Frames are 1/60 s.

## Find the bug

1. `npx playonce list` — tapes with the user's one-line note, flags (🚩 = "the bug happened here") and checks.
2. `npx playonce replay <tape>` — replays headless and prints, for frames around each flag: keys held, the game numbers (`state`, if the game calls `window.playonce?.watch(...)`), errors with stack traces, and the path of a contact-sheet picture. **Open the picture.**
3. Narrow it down:
   - `npx playonce replay <tape> --at 560-600` — 8 pictures across that range (`--at` takes `812`, `800-900` or `13.5s`, repeatable)
   - `--eval "player.vy" --eval "level.platforms.length"` — any JavaScript expression, evaluated at each of those frames. `state` and `frame` are available. Globals from the game's scripts are reachable; module-scoped variables are not (read them through `state`, or temporarily expose one with `window.__dbg = ...`).
4. Fix the code.

The first line of the replay report says whether the replay still matches the recording. After you change the game it is expected to differ from the point where your change matters.

## Lock the fix in

1. `npx playonce check <tape> --frame <n> --expect "<expression>" --why "<what it protects>"`
   - A range `--frame 560-700` checks every frame in it (good for "never falls through": `--expect "state.y <= 520"`).
   - It is tried right away: before the fix it should FAIL, after the fix it should pass.
2. `npx playonce test` — replays every tape with checks. Exit code 0 = all pass. It also fails on uncaught errors (`--allow-errors` to ignore them).
3. Run `npx playonce test` again after any later change to the game.

## Tips

- If the game has no `watch` line, suggest adding one to the user (one line, no effect outside playonce):
  `window.playonce?.watch(() => ({ x: player.x, y: player.y, hp: player.hp, level }))`
- `--headed` shows the replay in a window.
- Pictures go to `.playonce/out/<tape>/` (git-ignored). Tapes are tests: keep them in git.
- Do not record tapes yourself (`playonce record` needs the user at the computer) unless the user asks.
- MCP tools (if connected) do the same: list_tapes, replay_tape, view_frame, add_check, remove_check, run_tests.
