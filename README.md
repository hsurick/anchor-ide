# Anchor IDE

Anchor IDE is a code editor for junior developers who write code with AI. It's a fork of VS Code with Claude Code built in. Claude writes code only after you approve a plan, and the editor has tools for checking that you understand what you're shipping: walkthroughs, debugging practice, test replays and a check before each pull request.

The videos below were recorded in the app with real Claude, on the practice project that comes with it. Click one to open the full-size MP4.

## Ask about the code

Press ⌘L and ask a question. Answers cite the lines they talk about, and clicking a citation highlights those lines in the editor. With "Ask me first" on (the default), Claude asks what you think before it explains.

[![Ask about the code](docs/videos/ask.gif)](docs/videos/ask.mp4)

## Walkthroughs

"Walk me through this file" makes a tour of the code. Each stop highlights some lines, explains them, and draws an arrow to where the code goes next, including into other files. Some stops ask you a question first; Claude reads your answer and shows what a good one covers. Use "Next stop" in the bar under the code to move on.

[![A walkthrough](docs/videos/walkthrough.gif)](docs/videos/walkthrough.mp4)

## Building with checkpoints

Ask for a change and Claude works in steps: it asks how you'd approach it, writes down the design you agreed on, then lists the exact files and edits. Nothing is written until you click "Approve and Write", and Claude can only edit the files in that plan. If the project has tests, Claude suggests a command and the editor runs it once when you click "Run It Once". Claude can't run commands itself.

[![Building with checkpoints](docs/videos/build.gif)](docs/videos/build.mp4)

## Tour of what Claude wrote

After a build, "Walk Me Through What Claude Wrote" groups the change by purpose and explains each part: why it was written that way, what else was considered, and whether it was needed. The explanation comes from the same Claude session that wrote the code, and it's labelled "AI's best guess" when it can't.

[![A change tour](docs/videos/tour.gif)](docs/videos/tour.mp4)

## Bug hunt

Put the cursor in a function and click "Bug hunt in this function". Claude puts one bug into a copy of the function and describes the wrong output. Put the cursor on the line you think is wrong and click "This Line Is the Bug" in the status bar, then fix it and click "Check My Fix". The editor checks your pick and your fix against the line it changed; your real file isn't touched.

[![A bug hunt](docs/videos/bughunt.gif)](docs/videos/bughunt.mp4)

## Test replay

For Python projects, "Replay with Anchor" above a pytest test records a real run and steps through it line by line with the values shown next to the code. At some steps it asks you to predict a value or the next line before showing it.

[![Replaying a test](docs/videos/replay.gif)](docs/videos/replay.mp4)

## Familiarity map

The map shows each part of the project coloured by how well you know it, based on the questions you've answered and the tours you've taken. Ask uses the same information: it explains more in code that's new to you.

[![The familiarity map](docs/videos/map.gif)](docs/videos/map.mp4)

## Understanding check

"Check my change before a pull request" asks a few questions about your change, answered in your own words. Claude reads each answer, and the editor writes a note for your reviewer: which questions you answered, which you skipped, and where to start reviewing. Answers that were mostly pasted in are marked. The note stays on your machine until you copy it or post it to the pull request.

[![The understanding check](docs/videos/check.gif)](docs/videos/check.mp4)

## How Claude is used

- Anchor runs your own `claude` command with your own login. It has no AI account or server of its own.
- Claude can read files but can't run commands, and can only write the files named in a plan you approved.
- Your project's `CLAUDE.md` files are followed. Its Claude Code hooks, settings and MCP servers aren't loaded.
- The first time, Anchor asks before sending any code to Claude. Its records stay in the project's `.mentor` folder, which git ignores.

## Running it

You need macOS, [Claude Code](https://claude.ai/code) (run `claude` once to log in), Node 24 through `fnm`, pnpm, and Python 3 for test replays.

```bash
cd editor
eval "$(fnm env)" && fnm use 24.22.1
pnpm install
./scripts/code.sh
```

The Get Started page in the window that opens has a button that copies the practice project (a small shopping cart with one uncommitted change) and opens it.

To build the Mac app, run `pnpm run gulp vscode-darwin-arm64` from `editor/`. It takes a few minutes and writes `VSCode-darwin-arm64/Anchor IDE.app`.

## Tests

From `editor/`, `extensions/mentor/test.sh` runs the unit tests and a smoke test in a hidden editor window with a stand-in for Claude. `extensions/mentor/tools/release-check.sh` builds the Mac app and checks it.

## Layout

| Path | What's there |
|---|---|
| `editor/extensions/mentor/` | The add-on with nearly all of Anchor: chat, walkthroughs, build checkpoints, bug hunt, replay, map, understanding check |
| `editor/src/vs/workbench/contrib/mentor/` | Changes to VS Code itself: the answer boxes and callouts drawn in the editor |
| `docs/` | Feature notes and design decisions ([docs/README.md](docs/README.md)) |
| `docs/videos/` | The videos above, made with `editor/extensions/mentor/tools/record.mjs` and `feature-video.sh` |

## License

MIT, see [LICENSE](LICENSE). Anchor IDE is built on [VS Code](https://github.com/microsoft/vscode) (Code - OSS, MIT licensed, by Microsoft) and isn't affiliated with or endorsed by Microsoft.
