// @ts-check
import { existsSync } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir } from './tape.js';

const START = '<!-- playonce:start -->';
const END = '<!-- playonce:end -->';

export const AGENT_SNIPPET = `${START}
## Game bugs: replay the human's recording with playonce

You cannot play this game, but the user can record a bug once with \`npx playonce record\` (tapes live in \`.playonce/tapes/\`). When they mention a tape or a bug they recorded:

1. \`npx playonce list\`, then \`npx playonce replay <tape>\` — it replays the recording frame by frame, identically, and shows the game numbers, keys held and a contact-sheet picture (open it) around the 🚩 flag they set.
2. Dig in with \`npx playonce replay <tape> --at 560-600 --eval "player.vy"\` until you know the cause. Then fix the code.
3. Lock the fix in: \`npx playonce check <tape> --frame <n> --expect "<js that must be true>" --why "<what it protects>"\`, then \`npx playonce test\` must pass. Run \`npx playonce test\` after every later change to the game.

If the playonce MCP server is connected, the same steps are the tools list_tapes, replay_tape, view_frame, add_check and run_tests.
${END}
`;

/** @param {NodeJS.Platform} platform */
export function mcpServerEntry(platform = process.platform) {
  return platform === 'win32' ? { command: 'cmd', args: ['/c', 'npx', '-y', 'playonce', 'mcp'] } : { command: 'npx', args: ['-y', 'playonce', 'mcp'] };
}

/**
 * Teach the AI agents of a project to use playonce:
 *  - make .playonce/ (tapes are kept in git, pictures are ignored)
 *  - add a short section to CLAUDE.md / AGENTS.md / copilot instructions (whichever exist; AGENTS.md is created if none does)
 *  - install the Claude Code skill to .claude/skills/playonce/SKILL.md
 *  - add the MCP server to .mcp.json (Claude Code reads it; other editors get a printed command)
 * Safe to run twice.
 * @param {string} cwd
 * @returns {Promise<string[]>} what was done, one line per item
 */
export async function setupAgents(cwd) {
  const done = [];
  const hadDir = existsSync(path.join(cwd, '.playonce'));
  await ensureDir(cwd);
  done.push(`.playonce/: ${hadDir ? 'already there' : 'created (tapes/ go in git, out/ is ignored)'}`);

  const candidates = ['CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md'].filter((f) => existsSync(path.join(cwd, f)));
  const targets = candidates.length ? candidates : ['AGENTS.md'];
  for (const rel of targets) {
    const file = path.join(cwd, rel);
    const existing = existsSync(file) ? await readFile(file, 'utf8') : null;
    if (existing?.includes(START)) {
      done.push(`${rel}: already set up`);
      continue;
    }
    if (existing === null) {
      await writeFile(file, `# Notes for AI coding agents\n\n${AGENT_SNIPPET}`);
      done.push(`${rel}: created with playonce instructions`);
    } else {
      await appendFile(file, `${existing.endsWith('\n') ? '' : '\n'}\n${AGENT_SNIPPET}`);
      done.push(`${rel}: added playonce instructions`);
    }
  }

  const skillSource = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'playonce', 'SKILL.md');
  const skillTarget = path.join(cwd, '.claude', 'skills', 'playonce', 'SKILL.md');
  if (existsSync(skillTarget)) {
    done.push('.claude/skills/playonce/SKILL.md: already there');
  } else {
    await mkdir(path.dirname(skillTarget), { recursive: true });
    await copyFile(skillSource, skillTarget);
    done.push('.claude/skills/playonce/SKILL.md: installed (Claude Code skill)');
  }

  const mcpFile = path.join(cwd, '.mcp.json');
  /** @type {any} */
  let mcp = { mcpServers: {} };
  let mcpNote = '';
  if (existsSync(mcpFile)) {
    try {
      mcp = JSON.parse(await readFile(mcpFile, 'utf8'));
      if (!mcp || typeof mcp !== 'object') throw new Error('not an object');
      mcp.mcpServers ||= {};
    } catch {
      mcp = null;
      mcpNote = '.mcp.json: left alone (it is not valid JSON); add the server by hand, see below';
    }
  }
  if (mcp) {
    if (mcp.mcpServers.playonce) mcpNote = '.mcp.json: already has playonce';
    else {
      mcp.mcpServers.playonce = mcpServerEntry();
      await writeFile(mcpFile, `${JSON.stringify(mcp, null, 2)}\n`);
      mcpNote = `.mcp.json: added the playonce MCP server (Claude Code asks once before using it)${process.platform === 'win32' ? '; written for Windows (cmd /c npx)' : ''}`;
    }
  }
  done.push(mcpNote);
  done.push('', 'Other agents:', '  Codex:   codex mcp add playonce -- npx -y playonce mcp', '  Cursor:  add { "mcpServers": { "playonce": { "command": "npx", "args": ["-y", "playonce", "mcp"] } } } to .cursor/mcp.json', '  Any agent can also just run the commands (see AGENTS.md).');
  return done;
}
