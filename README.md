<h1 align="center">▶ playonce</h1>

<p align="center">
  <b>Play it once. Your AI fixes it.</b><br>
  Record a bug in your web game by playing it once. Your AI coding agent replays the exact same run, frame by frame, finds the cause, and keeps the recording as a test.
</p>

<p align="center">
  <a href="https://github.com/chodingcoder/playonce/actions/workflows/ci.yml"><img src="https://github.com/chodingcoder/playonce/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-339933" alt="node >= 22">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT">
  <img src="https://img.shields.io/badge/MCP-ready-7c3aed" alt="MCP ready">
</p>

<p align="center">
  <a href="README.ko.md">한국어</a> ·
  <a href="#the-loop-in-three-moves">The loop</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-your-agent-sees">What your agent sees</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#connect-your-agent">MCP</a> ·
  <a href="#limits">Limits</a>
</p>

![You play and press F8 when the bug happens. Your AI agent replays the same run and gets pictures and numbers of the frames before the flag.](docs/hero.png)

A bug in a game is a moment in time. Text cannot carry that moment: *"sometimes, when I jump on the spring in level 2, I fall through the floor"* is a guess about when and why. playonce carries the moment itself, so your agent can stand in it as often as it needs.

## The loop in three moves

| | What happens | What you type |
|---|---|---|
| **1. You play** | Your game opens in a window with a small recording bar. Play normally. Press **F8** the instant the bug happens, **F9** when you are done, then one line about what went wrong. | `npx playonce record http://localhost:5173` |
| **2. The agent replays** | The same run, headless, identical every time: the frames *before* your flag, a picture of each, the game's numbers, the keys you were holding, any errors. | *"replay tape 1 with playonce and fix the bug"* |
| **3. The fix stays fixed** | The tape becomes a test that fails while the bug is there and passes after the fix, then runs with your other tests and in CI. | `npx playonce check 1 --frame 500-639 --expect "state.y <= 600"` |

## Install

**Requirements:** Node.js 22+ and Chrome, Edge, Brave or Chromium. Nothing to install first; `npx` fetches it.

For a global `playonce` command:

```bash
npm install -g playonce
```

## Quick start

**1. Record.** Start your game's dev server as usual, then:

```bash
npx playonce record http://localhost:5173    # or :5173, a folder like dist/, an .html file,
                                             # or --serve "npm run dev" to start the server too
```

A Chrome window opens with your game and a small recording bar. Play until the bug happens. Press **F8** at that moment (as often as you like). Press **F9**, type one line about what went wrong, and press Enter. playonce saves the tape to `.playonce/tapes/001-….json` and immediately checks that it replays the same way.

**2. Hand it to your agent.**

```bash
npx playonce init     # once per project: AGENTS.md / CLAUDE.md notes, a Claude Code skill, .mcp.json
```

Then just ask: *"replay tape 1 with playonce and fix the bug"*.

**3. Lock the fix in.**

```bash
npx playonce check 1 --frame 500-639 --expect "state.y <= 600" --why "the floor must stop the fall"
npx playonce test
```

> Until this package is published to npm, the same command straight from this repository is `npx github:chodingcoder/playonce record …`.

### Try it on the example

The repository includes [Sky Hopper](examples/sky-hopper), a tiny platformer that has one bug on purpose, and a tape of that bug:

**[Play the buggy game in your browser →](https://chodingcoder.github.io/playonce/examples/sky-hopper/)** (on level 2, jump onto the spring and keep going right)

```bash
cd examples/sky-hopper
npx playonce replay 1    # see the bug
npx playonce test        # fails until you fix game.js
```

## What your agent sees

```text
$ npx playonce replay 1
Tape 001 "jumped on the spring and fell through the floor"
  game: ./ · 1280×720 · 639 frames (10.7s) · recorded 2026-12-08 in chrome 158.0.8127.108
  🚩 flag 1 at frame 578 (9.6s)
  inputs: 12 (keys ArrowRight, Space · 1 mouse press · 6 mouse moves)

Replay: same as the recording (22 of 22 checkpoints matched).   [replayed in 4.3s]

Flag 1 at frame 578:
  frame   458    7.6s  keys: ArrowRight  {"level":2,"x":930,"y":-564,"vy":-600,"onGround":false,"coins":0}
  frame   503    8.4s  keys: ArrowRight  {"level":2,"x":1155,"y":-583,"vy":525,"onGround":false,"coins":0}
  frame   533    8.9s  keys: ArrowRight  {"level":2,"x":1246,"y":-127,"vy":1275,"onGround":false,"coins":0}
  frame   553    9.2s  keys: ArrowRight  {"level":2,"x":1246,"y":386,"vy":1775,"onGround":false,"coins":0}
  frame   568    9.5s  keys: ArrowRight  {"level":2,"x":1246,"y":880,"vy":2150,"onGround":false,"coins":0}
  frame   578    9.6s 🚩  keys: ArrowRight  {"level":2,"x":1246,"y":1261,"vy":2400,"onGround":false,"coins":0}
  picture: .playonce/out/001/sheet-1.jpg
  single frames: .playonce/out/001/frame-*.jpg

Inputs near flag 1: 609: ArrowRight up

Errors during the replay: none
```

…plus a contact sheet of those frames:

![Six frames of the replay, ending with the flagged one: the player falls through the floor while vy keeps growing](docs/contact-sheet.jpg)

From here the agent digs deeper on its own: *how far does the player fall in one frame, compared with how thick the floor is?*

```bash
npx playonce replay 1 --at 550-570 --eval "Math.round(state.vy / 60)" --eval "state.y + 40"
```

```text
  frame   553    9.2s  keys: ArrowRight  {"level":2,"x":1246,"y":386,"vy":1775,"onGround":false,"coins":0}
      Math.round(state.vy / 60) = 30
      state.y + 40 = 426
```

`--eval` takes any JavaScript expression. `state` holds the watched numbers (see below) and `frame` holds the frame number. Globals are reachable too. Variables inside a module or a closure are not: expose what you need through `watch`.

Once the agent has fixed the code, the replay explains what changed:

```text
Replay: differs from the recording from frame 570 (9.5s) — game numbers.
  y: 953 → 520
  vy: 2200 → 0
  onGround: false → true
```

## On screen while you play

Nothing is added to your game's files. A bar floats at the top of the window, and the note is one line you can write in a second.

| Recording | Writing the one line |
|---|---|
| ![The recording bar: recording time, flag count, Finish, and the F8/F9 reminder](docs/recording.png) | ![The note dialog: "What went wrong? (one line)" with the text "jumped on the spring and fell through the floor"](docs/note.png) |

## Why

AI coding agents write games well, but **they cannot play them**. So every bug turns into a description:

> "Sometimes, when I jump on the spring in level 2, I fall through the floor. Not always."

The agent reads the code, guesses, changes something and says *"Fixed!"*. You play again. It is not fixed. Timing bugs, physics bugs and "only after 3 minutes" bugs are the worst, because the agent never sees the moment it goes wrong, and you cannot show it.

**playonce lets you show it.** You play once, normally. playonce records your input *and* everything that makes a game run differently each time: the clock, the random numbers, how long files take to load. Your agent replays that run headless, **identically, every time**, and looks at the exact frames where it went wrong: pictures, the game's numbers, the keys you were holding, the errors. After the fix, the recording stays behind as a test, so the bug never comes back quietly.

- 🎮 **No changes to your game.** Works with Three.js, Phaser, Pixi, Babylon, plain canvas or DOM. One optional line makes reports sharper.
- 🎯 **Identical replays.** The same frame shows the same screen and the same numbers on every replay, and playonce checks that it does.
- 🚩 **F8 marks the moment.** The agent gets the frames *before* your flag, where the cause is.
- 🧪 **Recordings become tests.** `playonce check` adds "at frame 600 the player must be above the floor"; `playonce test` runs every tape, locally or in CI.
- 🤖 **For agents.** Short text reports, contact-sheet pictures, an MCP server, and `playonce init` to teach Claude Code / Codex / Cursor how to use it.
- 🔒 **Local.** Nothing leaves your machine. No account, no telemetry, no cloud.

### playonce and the alternatives

| | What your agent gets | Can it be re-run after a code change? | Can it fail a build? |
|---|---|---|---|
| **playonce** | Frames before the bug with pictures, the game's numbers, the inputs, the errors | Yes, identically, every time | Yes, `playonce test` |
| A screen recording | A video of the bug | No: one fixed take | No |
| A written description | A sentence about a moment | No | No |
| A scripted browser test (Playwright, Puppeteer) | Assertions you wrote by hand | Only if you got the waits right; games flake | Yes |
| An engine's own replay feature | A trace inside that engine | Sometimes | Sometimes |

## Commands

| Command | What it does |
|---|---|
| `playonce record [game]` | Opens the game in a window and records you. **F8** = flag the bug moment, **F9** = finish and write one line. `--serve "<cmd>"`, `--port <n>` (when the server does not print its URL), `--size 960x540` (default `1280x720`), `--note "..."`, `--dark`, `--no-verify` |
| `playonce list` | Tapes of this project, with their notes, flags and checks |
| `playonce replay <tape>` | Replays headless. Reports the frames around each flag (or `--at 812`, `--at 800-900`, `--at 13.5s`), with pictures. `--eval "<js>"` shows any expression at those frames. `--headed` to watch. `--at` and `--eval` are repeatable. |
| `playonce check <tape> --frame <n\|a-b> --expect "<js>"` | Turns a tape into a test. Tried right away, so you see whether it passes now. `--why`, `--remove <n>` |
| `playonce test [tape…]` | Replays every tape that has checks. Fails on a failed check or an uncaught error (`--allow-errors`). `--json`. Exit code 1 on failure |
| `playonce init` | Teaches this project's agents to use playonce |
| `playonce mcp` | Runs the MCP server (stdio) |

Shared options:

- `--browser <name>`: choose `chrome`, `msedge`, `chromium`, or a browser executable path.
- `-h`, `--help`: show usage.
- `--version`: print the version.

`<tape>` is a number (`1`, `001`) or part of its name. Exit codes: `0` ok, `1` a test failed, `2` could not run.

## Configuration

Settings can live in `playonce.config.json`: `{ "game": "http://localhost:5173", "serve": "npm run dev", "size": "1280x720" }`.

The file lives at the project root and supplies recording defaults. It also accepts `port` and `browser`.

Set `PLAYONCE_BROWSER` to a browser name or executable path to override automatic detection. An explicit `--browser` choice, or `browser` in the recording config, takes precedence.

## One optional line: the game's numbers

playonce works without touching your game. But if you tell it which numbers matter, replays are compared on those numbers, reports show them, and checks can use them as `state`:

```js
window.playonce?.watch(() => ({ x: player.x, y: player.y, hp: player.hp, level }))
```

`window.playonce` only exists while playonce runs the game, so this line does nothing anywhere else. Keep the object small (a few numbers); it is read twice a second.

Without it, checks can still use anything the page exposes (`document.querySelector('#score').textContent`, globals) and replays are compared by screen and page text.

## Connect your agent

`npx playonce init` does the usual setup in one go. It adds a short section to `CLAUDE.md` / `AGENTS.md`, installs a Claude Code skill in `.claude/skills/playonce/`, and adds the MCP server to `.mcp.json`. Any agent that can run shell commands can use the CLI directly. For MCP:

```bash
claude mcp add playonce -- npx -y playonce mcp     # Claude Code
codex mcp add playonce -- npx -y playonce mcp      # Codex
```

Cursor / others: add `{ "mcpServers": { "playonce": { "command": "npx", "args": ["-y", "playonce", "mcp"] } } }` to `.cursor/mcp.json` (or your client's MCP config). On Windows, use `"command": "cmd", "args": ["/c", "npx", "-y", "playonce", "mcp"]`.

| MCP tool | What it does |
|---|---|
| `list_tapes` | Tapes, notes, flags, checks |
| `replay_tape` | Replay report plus contact-sheet images |
| `view_frame` | One frame: full screenshot, game numbers, your expressions |
| `add_check` / `remove_check` | Turn a tape into a test |
| `run_tests` | Run all checks |
| `record_tape` | Opens the game for **the user** to record (needs a person at the computer) |

## In CI

Tapes are small JSON files. Commit `.playonce/tapes/` and run them like any other test (Chrome is preinstalled on GitHub's runners):

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm ci
- run: npx playonce test
```

Tapes recorded from a folder (`playonce record dist`) or with `--serve "npm run dev"` start the game by themselves. Tapes recorded from a URL need that server to be running.

## How it works

A game runs differently every time because of time, randomness and loading. playonce makes all three repeatable, inside the page, without touching your code:

1. **A virtual clock.** `performance.now()`, `Date`, `setTimeout`/`setInterval`, `requestAnimationFrame` and event timestamps run on a clock that moves exactly 1/60 s per frame. While you record, that clock follows the real one; during a replay it runs as fast as the game can render.
2. **Seeded randomness.** `Math.random()`, `crypto.getRandomValues()` and `crypto.randomUUID()` come from a seed stored in the tape.
3. **Loading does not count.** While files, images, fonts, sounds or WebAssembly are loading, the clock stands still, so a slow disk or network cannot change what happens.
4. **Real input, replayed as real input.** Keyboard, mouse, wheel and pointer lock (mouse look) are recorded with the frame they arrived at and sent back as genuine browser input after that same frame.
5. **No surprises from the window.** Focus, visibility and fullscreen are virtual, so alt-tabbing during a recording does not pause the game in the tape.
6. **Proof.** Every half second (and at the end), playonce stores a checkpoint: a tiny thumbnail of the game canvas, a hash of the page text, and your watched numbers. Each replay is compared with it. If a replay drifts, you see the first frame and what differed. It never quietly pretends.

It was tested on the example and on four real hobby games: a Three.js 3D action game, a 3D canvas toy, a 2D canvas action game and a DOM game. Each was recorded and replayed identically, and recording in a window then replaying headless matched exactly. A replay usually runs 2–3× faster than real time.

The test suite is 28 tests (23 unit, 5 end-to-end) on Linux (Node 22 and 24) and Windows (Node 24). The last CI step expects a failure: the example tape must still fail while the bug is in `game.js`. A macOS run is available from the Actions tab (**CI (macOS)** → *Run workflow*).

## Limits

playonce tells you when a replay drifts, and names a likely cause when it can. Things it cannot replay yet:

- **Online and multiplayer games.** Replies from a server (WebSocket, WebRTC, live API data) are not recorded.
- **Web Workers**, whose answers arrive in real time. (playonce warns about these, and about the two below, when a replay drifts.)
- **Gameplay timed by the sound clock** (`AudioContext.currentTime`). Sound itself is fine.
- **Gamepad and touch input** are not recorded yet. Keyboard, mouse, wheel and pointer lock are.
- **CSS animations/transitions, the Web Animations API and `<video>`** run on real time. Fine for decoration, but not if game logic waits for them.
- **Iframes:** only the top page is recorded. Record the game's own URL rather than a page that embeds it.
- **A reload or navigation** ends the recording.
- **Files are not stored in the tape.** A replay loads your *current* game. That is the point after a fix, but if levels change, old tapes may need re-recording.
- **Every run starts fresh:** no saved games, cookies or logins carry over.
- Recording runs the game at **60 frames per second**, also on high-refresh monitors.
- Chromium-based browsers only.

## The tape format

A tape is one JSON file, readable and diff-friendly (one input per line):

```jsonc
{
  "playonce": 1, "id": "001", "title": "jumped on the spring and fell through the floor",
  "target": { "dir": ".", "path": "/" },              // or { "url": ... } or { "serve": "npm run dev", "path": "/" }
  "env": { "viewport": { "width": 1280, "height": 720 }, "locale": "en-US", "timezone": "Europe/Berlin", ... },
  "seed": 1932040541, "epoch": 1765188000000, "fps": 60, "frames": 639,
  "flags": [{ "frame": 578, "note": "" }],
  "inputs": [
    [84, "md", 640, 360, 0, 1, 0, 1],                  // [frame, type, ...details]
    [109, "kd", "ArrowRight", "ArrowRight", 39, 0, 0, 0],
    ...
  ],
  "checkpoints": [[30, "<16×9 thumbnail>", 3125810287, "{\"x\":120,...}"], ...],
  "checks": [{ "frame": 500, "to": 639, "expect": "state.y <= 600", "why": "the floor must stop the fall" }]
}
```

Pictures from replays go to `.playonce/out/`, which `playonce` git-ignores for you.

## FAQ

**Does it change my game?** No. It adds a small script to the page only while playonce runs it. Your files are never modified.

**Can my agent record by itself?** Recording is for you: playonce exists because agents can't play. Agents replay, inspect, check and test.

**Why not a screen recording?** A video shows what happened once. A tape can be *re-run* against your changed code, which is how the agent proves the fix and how the bug stays fixed.

**Why not ordinary end-to-end tests?** Scripted browser tests flake on games, because time and randomness differ every run. And someone has to write the script. With playonce you just play.

**Does it send anything anywhere?** No. No account, no telemetry, no cloud. The tape is a file on your disk.

**What happens when my game changes a lot?** Old tapes are compared by screen, page text and your watched numbers. If a level is reworked, record that scene again; a tape is cheap to make.

## Development

From the repository root:

```bash
npm install
npm test
```

## Contributing

Bug reports with a tape attached are the best kind. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
