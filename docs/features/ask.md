# Ask (chat, with Build mode)

The Chat feature from the [Product doc](https://claude.ai/artifact/YUE3DJLQcc6cnq9yYa2z1K): a chat on the right side, like Cursor's, run by the person's own Claude Code.

**What the user sees:** an **Ask** panel in the right side bar (it opens once in a new profile; **Cmd+L** or **Mentor: Ask About This** on a selection opens it). Its top shows the open file, the selected lines and the level (click to change: beginner, intermediate, advanced).

- **Ask mode:** ask anything about the code. Claude reads the project (it can't change it) and cites lines as chips like `cart.py:14`. The editor highlights those lines with "◂ Ask is pointing here"; clicking a chip opens them. Start buttons: walk me through this file, explain the selected lines, explain my last change, quiz me on this.
- **Ask me first** (on by default): on learning questions it asks what you think before answering. "just tell me" skips it.
- **Build mode, VibeWise built in:** you decide the design; Claude writes it. It stops at **Build checkpoints** (how would you approach it?), **Design checkpoints** (Confirm and Continue / Discuss) and **Implementation checkpoints** (Approve and Write / Discuss / Skip checkpoints). Its edit tools are off until you approve; then it writes and gives an **Implementation report**. Changed files are listed, a file the plan never named gets a warning, and edited Python files get the usual replay offer.
- **Paused during predictions:** while a replay waits for an answer, Ask can't send, so it can't give the answer away.

**Safety:** a one-time consent box per folder; the folder must be trusted. Claude Code runs with no settings files, hooks or MCP servers, and with Bash, the web and notebooks always off. The conversation is Claude Code's own session, resumed each turn, and it starts fresh when you switch folders.

**How to check:** `extensions/mentor/test.sh` (unit test of the stream parser, pointers, checkpoints and tool flags). Real app, over CDP: `tools/ask-build-check.json` with `tools/cdp.mjs` runs a whole Build session and should end with `item_count` added to the sample's `cart.py`. Screenshots: `docs/evidence/2026-11-30/ask-build-*.png`.

**Where the code is:** `editor/extensions/mentor/src/chat.ts` (the panel and the Claude Code process), `src/chatParse.ts` (pure parts, unit tested), `media/chat.js` and `media/chat.css` (the page; Markdown is drawn with `textContent`, never as HTML).

**Not yet:** Codex as the chat's engine, running commands with approval, walkthrough UI (step bar, spotlight), and the familiarity map behind "level".
