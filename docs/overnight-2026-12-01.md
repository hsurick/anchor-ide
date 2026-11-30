# Overnight, 1 December 2026

What was built while Rick slept, on `overnight-1130` (not pushed, not merged). Every commit passed `test.sh` before it was made.

## New

- **Build runs tests, only when you click.** After writing code, Claude can end its report with `✦ Run tests: <command>`. Ask shows the exact command, warns if it isn't a plain test runner (it chains, redirects, reaches the network, loads other code), and runs it once in the project folder when you click **Run It Once**. Claude itself still can't run anything. Python test commands use the project's own Python. A failure's output is shown to you first; **Ask Claude Why It Failed** sends it on. ([ask.md](features/ask.md))
- **Bug hunt** (the Product doc's one gap, P4 "can't trace or debug"). Claude plants one realistic bug in a scratch copy of the function at your cursor and says what goes wrong. You put the cursor on the line you think is wrong and click **This Line Is the Bug**; the editor knows which line it changed, so it checks your pick and your fix itself, not AI. Hints after a wrong pick, then **Show Me the Line**. The map counts it. ([bug-hunt.md](features/bug-hunt.md))
- **Draw This Call shows lists and objects** as boxes on the heap side, with an arrow from each name that holds one, so "same now points at the same list as cart", then "the list cart and same point at becomes [1, 2]". The recorder now notes which names share an object. ([diagrams.md](features/diagrams.md))
- **Test windows stay out of your way.** For launches a check drives (a debugging port or extension tests) with `CODE_MENTOR_NO_FOCUS=1`, the editor's windows never take focus, are invisible and let clicks through, keep rendering at full speed, and the app stays out of the Dock and Cmd-Tab. `tools/launch.sh` starts it with `open -g`; every test script uses it. Checks still read and screenshot it over the debugging port.

## Fixed

- Two Fable reviews (26 findings), all fixed. Among them: a test run that outlived the editor, Stop that a stubborn command could ignore, a Run card raised by quoted text, a blocklist warning with holes (now an allowlist of test runners), a NUL byte in CLAUDE.md breaking every turn, a `</file>` in CLAUDE.md escaping its wrapper, memory diagrams losing a variable's starting arrow, Check My Fix giving credit (and the answer) before the line was found, the recorder keeping objects alive (which could change what a test does), a swap drawing only one of its two arrows, and a test run that could hang or pass on a stale marker (see the commit messages).
- From playing with the real app: Guess First almost never asked (fixed arrows were already drawn), `[[file]]` citations showed brackets, the chat opened scrolled to the top after a reload, bold text hid code pointers, the bigger view didn't guess when its card did, TypeScript squiggles in scratch copies looked like clues, a bug hunt said "line 2" for editor line 9, and a replay opened a second tab for the same file when the project path has a symlink in it (like /tmp).

## Decided, not built

- **Codex as the chat's engine: no** (decision 008). It can't limit Build's writes to the approved files or switch off commands, so it would weaken the chat's guarantees.
- **Ask and Build stay two modes for now.** The Product doc says "no modes, you just ask", but also lists "Build mode: on by default for juniors?" as open. The modes are also what keeps writes behind an approval. Your call.

## Checked

- `test.sh`: recorder tests, 50 unit tests, the smoke test (fake Claude), all green at each commit.
- Real app with real Claude: Ask with the project's CLAUDE.md, a full Build (checkpoints, approval, writes only to the plan's file), a change tour with an AI-read answer, the understanding check and reviewer note, Stop and resume, Why?, a test run (failed with "command not found", then passed with the project's Python), two bug hunts (TypeScript and Python), Draw This Call with heap boxes, a flow diagram in the bigger view.
- Packaged app: rebuilt from 95ea4740 and release-checked, 7 of 7 green (`../VSCode-darwin-arm64/Code Mentor.app`).
