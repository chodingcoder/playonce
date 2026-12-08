# Sky Hopper (playonce example)

A tiny platformer with a bug on purpose: in level 2, jump on the spring and you fall straight through the floor.

`.playonce/tapes/001-…json` is a recording of that bug (made by `scripts/record-example.js`) with one check: the floor must stop the fall.

```bash
npx playonce replay 1    # see the bug: pictures and numbers around the flag
npx playonce test        # fails until game.js is fixed
```

The bug is in `game.js`, marked `BUG:`. Fix it (or ask your AI agent to: *"replay tape 1 with playonce and fix the bug"*) and `npx playonce test` passes.

Record your own: `npx playonce record .` (F8 = flag, F9 = finish).
