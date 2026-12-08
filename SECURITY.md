# Security

playonce opens the game you point it at in a local browser and, with `--serve`, runs the command you pass (also when a tape that was recorded with `--serve` is replayed). Only record and replay games and tapes you trust. A tape's checks are JavaScript expressions that run in the game page.

The built-in static server listens on `127.0.0.1` only, on a random port, and refuses paths outside the folder it serves. The MCP server talks over stdio only; it opens no network port.

To report a vulnerability, please use GitHub's private vulnerability reporting ("Security" tab → "Report a vulnerability") instead of a public issue.
