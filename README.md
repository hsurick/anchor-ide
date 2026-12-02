# Anchor IDE

**A code editor for junior developers who work with AI.** Claude Code is built in, but you stay in charge: you decide how things work, Claude writes only what you approve, and Anchor shows you whether you really understand the code you're about to ship.

Anchor is a fork of VS Code. Everything VS Code does still works; Anchor adds a chat, walkthroughs, debugging practice and a check before every pull request.

> The videos below are recorded from the real app with real Claude, on the practice project that ships with Anchor. Click any one to open the full-size video.

---

## Ask about the code

Press **⌘L** and ask anything. Answers point at the real lines (the highlighted citations jump into the code) instead of pasting it. With **Ask me first** on, a learning question gets a question back first, so you think before you read the answer.

[![Ask about the code](docs/videos/ask.gif)](docs/videos/ask.mp4)

**How to use it:** open a file, press **⌘L**, type a question, press **Enter**. Turn **Ask me first** off in the chat's start screen to get answers straight away.

## Walkthroughs in the code

**Walk me through this file** builds a guided tour of the code itself: each stop highlights the lines, explains them, and draws arrows to where the code goes next. Some stops ask a question first; an AI reads your answer and tells you what a good answer says.

[![A walkthrough](docs/videos/walkthrough.gif)](docs/videos/walkthrough.mp4)

**How to use it:** in the chat, click **Walk me through this file** (or run **Anchor: Walk Me Through…** and type a topic). Move with **Next stop** in the bar under the code; answer questions in the box that appears.

## Build something, your way (VibeWise)

Ask for a change and Claude follows three checkpoints: it asks how *you* would do it, sums up the design you agreed on, then lists the exact files and changes. **Nothing is written until you click Approve and Write**, and only the files in the plan can change. Afterwards Claude can suggest a test command; the editor runs it once when you click **Run It Once** (Claude itself can't run anything).

[![Building with checkpoints](docs/videos/build.gif)](docs/videos/build.mp4)

**How to use it:** describe what you want in the chat ("Add a function that…"). Answer the build checkpoint in your own words, click **Confirm and Continue**, then **Approve and Write**. Click **Run It Once** to run the tests it suggests.

## A tour of what Claude wrote

After a build, **Walk Me Through What Claude Wrote** groups the change by intent and gives each part a reasoning card: why it was written that way, the options considered, good practice, and whether it was needed. The card says **From the session that wrote it** when Claude's own build session explained it, and **AI's best guess** otherwise.

[![A change tour](docs/videos/tour.gif)](docs/videos/tour.mp4)

**How to use it:** click **Walk Me Through What Claude Wrote** under Claude's report, or run **Anchor: Tour My Changes** for any uncommitted change or your last commit.

## Bug hunt: practise debugging

Claude plants one realistic bug in a scratch copy of the function at your cursor and tells you what goes wrong. You find the line and fix it. The editor knows which line was changed, so it checks your pick and your fix itself (not an AI). Your real file is never touched.

[![A bug hunt](docs/videos/bughunt.gif)](docs/videos/bughunt.mp4)

**How to use it:** put the cursor inside a function and click **Bug hunt in this function** in the chat. Put the cursor on the line you think is wrong and click **This Line Is the Bug** in the status bar (a wrong pick gets a hint). Fix the line, then click **Check My Fix**.

## Replay a test and predict

For Python, **Replay with Anchor** above any pytest test records a real run and steps through it line by line, with the values beside the code. Before some lines, it asks you to predict a value or the next line; a wrong guess shows the real value with **Why?** and **Hint**.

[![Replaying a test](docs/videos/replay.gif)](docs/videos/replay.mp4)

**How to use it:** click **Replay with Anchor** above a test. Step with **Next** in the Anchor panel (or **Alt+]**); type your prediction in the box at the top and press **Enter**.

## The map: how well you know the code

The familiarity map shows each area of the project coloured by how well you know it, from what you've answered and toured (not from which files you opened), with **You are here** on the file you're in. Ask uses it too: it explains more in code that's new to you, and asks more in code you know.

[![The familiarity map](docs/videos/map.gif)](docs/videos/map.mp4)

**How to use it:** click **Show me the map** in the chat, or run **Anchor: Open the Familiarity Map**.

## Check your understanding before a pull request

**Check my change before a pull request** asks you a few questions about your change, in your own words. An AI reads each answer (it isn't a grade), and Anchor writes a reviewer note: what you explained well, what you skipped, and where a reviewer should start. Answers that were mostly pasted in are marked as such. The note stays on your machine until you copy it or post it to the pull request.

[![The understanding check](docs/videos/check.gif)](docs/videos/check.mp4)

**How to use it:** with changes on your branch (or uncommitted), click **Check my change before a pull request**. Answer or skip each question, then **Finish Check** to see the note.

---

## How the AI works

- **Your own Claude Code.** Anchor runs the `claude` command you already have, logged in with your account. It has no AI account of its own.
- **Locked down.** Claude reads files but can't run commands, and it can only write the files named in a plan you approved. Your project's `CLAUDE.md` files are followed; its hooks, settings and MCP servers are not loaded.
- **Nothing leaves without asking.** The first time, Anchor asks before sending code to the AI. Records and reviewer notes stay in the project's `.mentor` folder, which git ignores.

## Get started

You need macOS, [Claude Code](https://claude.ai/code) (run `claude` once to log in), Node 24 (through `fnm`), pnpm, and Python 3 for test replays.

```bash
cd editor
eval "$(fnm env)" && fnm use 24.22.1
pnpm install
./scripts/code.sh
```

In the window that opens, **Get Started with Anchor IDE** walks you through opening the practice project (a small shopping cart with one change to try everything on).

To build the Mac app: `pnpm run gulp vscode-darwin-arm64` (about 3 minutes; the app lands in `VSCode-darwin-arm64/Anchor IDE.app`).

## Tests

From `editor/`:

```bash
extensions/mentor/test.sh
```

Recorder tests, unit tests, and a smoke test in a real (invisible) editor window with a stand-in Claude. `extensions/mentor/tools/release-check.sh` builds the Mac app and checks it end to end.

## Where things are

| Path | What |
|---|---|
| `editor/extensions/mentor/` | The Anchor add-on: chat, walkthroughs, build checkpoints, bug hunt, replay, map, understanding check |
| `editor/src/vs/workbench/contrib/mentor/` | Anchor's part of VS Code itself: answer boxes in the code, and how much of an answer was pasted |
| `docs/` | Plan, decisions, and one file per feature ([docs/README.md](docs/README.md)) |
| `docs/videos/` | The videos above; `editor/extensions/mentor/tools/record.mjs` and `feature-video.sh` make them |

## License

MIT, see [LICENSE](LICENSE). Anchor IDE is built on [VS Code](https://github.com/microsoft/vscode) (Code - OSS, MIT, Microsoft) and isn't affiliated with or endorsed by Microsoft.
