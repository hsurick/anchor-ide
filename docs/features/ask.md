# Ask (chat, with Build mode)

The Chat feature from the [Product doc](https://claude.ai/artifact/YUE3DJLQcc6cnq9yYa2z1K): a chat on the right side, like Cursor's, run by the person's own Claude Code.

**What the user sees:** an **Ask** panel in the right side bar (it opens once in a new profile; **Cmd+L** or **Mentor: Ask About This** on a selection opens it). Its top shows the open file, the selected lines and the level (click to change: beginner, intermediate, advanced).

- **Ask mode:** ask anything about the code. Claude reads the project (it can't change it) and cites lines as chips like `cart.py:14`. The editor highlights those lines with "◂ Ask is pointing here"; clicking a chip opens them. Start buttons: walk me through this file, explain the selected lines, explain my last change, quiz me on this.
- **Ask me first** (on by default): on learning questions it asks what you think before answering. "just tell me" skips it.
- **Walkthroughs from chat:** asking to be walked through something, or to trace a value, starts a walkthrough in the code itself (see [walkthroughs.md](walkthroughs.md)). A chip at the top shows how well you know the open file's area (from the [map](map.md)), and Ask adapts to it.
- **Diagrams from chat:** Claude has a show_diagram tool: asking how data, a request or memory moves, or a general idea like the stack and heap, gets a stepped diagram card you click through (see [diagrams.md](diagrams.md)).
- **Build mode, VibeWise built in:** you decide the design; Claude writes it. It stops at **Build checkpoints** (how would you approach it?), **Design checkpoints** (Confirm and Continue / Discuss) and **Implementation checkpoints** (Approve and Write / Discuss / Skip checkpoints). Its edit tools are off until you approve. Then it may edit only the files the plan named: Claude Code itself refuses any other file. A plan that names no files approves nothing: Ask says so and writes nothing. Paths in backticks count in any language (`lib/main.dart`, `Dockerfile`). It writes, gives an **Implementation report**, and Ask offers **Walk Me Through What Claude Wrote**. Switching between Ask and Build starts a new Claude session, carrying the recent chat over. Changed files are listed, a file the plan never named gets a warning, and edited Python files get the usual replay offer.
- **Paused during predictions:** while a replay waits for an answer, Ask can't send, so it can't give the answer away.

**Safety:** a one-time consent box per folder; the folder must be trusted. Claude Code runs with no settings files, hooks or MCP servers, and with Bash, the web and notebooks always off. Because of that, Claude Code skips everything in the project's `.claude` folder (settings, hooks, skills, agents, commands, `.mcp.json`). The editor reads the project's notes itself (`CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`, up to 40 KB, no `@imports`, no files outside the project) and adds them to Claude's instructions as text. They guide how Claude works in this codebase but can't change what it may do. The conversation is Claude Code's own session, resumed each turn, and it starts fresh when you switch folders.

**How to check:** `extensions/mentor/test.sh` (unit test of the stream parser, pointers, checkpoints and tool flags). Real app, over CDP: `tools/ask-build-check.json` with `tools/cdp.mjs` runs a whole Build session and should end with `item_count` added to the sample's `cart.py`. Screenshots: `docs/evidence/2026-11-30/ask-build-*.png`.

**Where the code is:** `editor/extensions/mentor/src/chat.ts` (the panel and the Claude Code process), `src/chatParse.ts` (pure parts, unit tested), `media/chat.js` and `media/chat.css` (the page; Markdown is drawn with `textContent`, never as HTML).

**Not yet:** Codex as the chat's engine, and running commands (tests) with approval.
