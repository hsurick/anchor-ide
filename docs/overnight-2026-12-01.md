# Overnight, 1 December 2026

What was built overnight and through the morning, on `overnight-1130` (not pushed, not merged). Every commit passed `test.sh` before it was made.

## New

- **One chat, no modes** (as the Product doc says). A question about code gets an answer; asking to build, add, change or fix something starts the VibeWise checkpoints, with a **✦ Building** chip while one waits. Writing still needs **Approve and Write** (or Skip checkpoints), only for the files the plan names, and only in the folder the plan was made in. Checked with real Claude on six mixed requests: questions got answers, change requests got checkpoints, nothing was written without an approval. ([ask.md](features/ask.md))
- **Build runs tests, only when you click.** After writing code, Claude can end its report with `✦ Run tests: <command>`. Ask shows the exact command, warns if it isn't a plain test runner, and runs it once in the project folder when you click **Run It Once**. Claude itself still can't run anything. Python test commands use the project's own Python. A failure's output is shown to you first; **Ask Claude Why It Failed** sends it on.
- **Bug hunt** (the Product doc's one gap, P4 "can't trace or debug"). Claude plants one realistic bug in a scratch copy of the function at your cursor and says what goes wrong. You find the line and fix it; the editor knows which line it changed, so it checks your pick and your fix itself, not AI. ([bug-hunt.md](features/bug-hunt.md))
- **Quiz Me on This File**: 3 to 5 questions about the file's behaviour, in the code itself, answered in your own words, then explained. The answers count on the map (a quiz in the chat didn't).
- **Draw This Call shows lists and objects** as heap boxes, with an arrow from each name that holds one: "same now points at the same list as cart", then "the list cart and same point at becomes [1, 2]". Swaps move both arrows. ([diagrams.md](features/diagrams.md))
- **Proof of understanding notes pasted answers.** The answer box counts what arrived by paste; an answer mostly pasted in says so in the reviewer note ("Mostly pasted in (96 of its 96 characters arrived by paste; noted by the editor, not AI)"), doesn't count as explained well, and doesn't move the map. Code pasted into Write It Yourself doesn't count as written yourself either.
- **First impression leads with the chat.** Get Started is now: open the practice project, ask about the code, build something, practise debugging, replay a test (Python), see what you know, show what you understood. The Guide panel starts with understanding the code; the empty editor's first tip is **Ask About the Code ⌘L**; the chat starts wider (380px).
- **Test windows stay out of your way.** Checks open the editor invisible and click-through, never taking focus, out of the Dock and Cmd-Tab (`CODE_MENTOR_NO_FOCUS`, only for launches a check drives). Checks still read and screenshot it over the debugging port.

## Fixed

- **Five Fable reviews, every finding fixed.** The serious ones: an answer that only mentioned a checkpoint could show Approve, and Skip could write any file; a test run could outlive the editor or hang; a CLAUDE.md file could break every turn or escape its wrapper; Check My Fix could give credit (and the answer) before the line was found; the recorder kept objects alive (which could change what a test does); paste counts never went down; an approval could land in another folder of a multi-folder workspace; usage-limit errors read as "wrong model".
- **From playing with the real app:** Guess First almost never asked; `[[file]]` citations showed brackets; the chat opened scrolled to the top; bold text hid pointers; the Guide panel showed raw backticks; a wrong model name showed its error twice with "Run --model" advice; the map never showed "you are here" and cut off big file counts; change tours asked before explaining in code new to you; Write It Yourself doubled its template when started twice; a replay opened a second tab when the project path had a symlink.

## Morning (from 09:10)

- **"Explain what Claude wrote" really used Claude's own session for the first time.** The resumed session that wrote the code always refused the question ("Details: `[reasoning_extraction]`"), because it asked for "your real reasoning from then". The editor quietly fell back to a fresh guess, labelled "AI's best guess". It now asks what was decided in the conversation (the design choices, the plan, the options turned down), and the tour says **From the session that wrote it**. A unit test keeps the old wording out.
- **Build in a JavaScript project** (real Claude, `node --test`): the plan said "I found no tests in the project" although `todos.test.js` was there, so a new chat now tells Claude where the test files are; the plan then added a test. A code block indented under a numbered step showed its backticks as text and restarted the numbering; both fixed.
- **Every flow driven by hand in the packaged app with real Claude** (practice project): Ask, a 7-stop walkthrough with an answered question, Build (checkpoints, Approve and Write, a real pytest run), the tour of what Claude wrote, a bug hunt (wrong pick, hint, right pick, fix checked), a test replay with predictions (one wrong on purpose), the map, and the understanding check with its reviewer note. Three fixes came out of it: with Ask me first on, Claude asked for a guess and then answered in the same reply (it now stops after the question); the tour still said "AI's best guess" when git merged Claude's 2-line write with an earlier change into one hunk (two matching lines now count); a bug hunt's "What goes wrong" note showed Claude correcting itself ("Wait, ... use a different case"), so Claude now traces the input first and a self-correcting note is asked for again.
- **Release checks open the right app.** The source build and the packaged app share a bundle id, and macOS kept starting the source build, so the packaged checks hung. A packaged app now starts from its own binary (its windows still never take focus). Release check 7/7 on a48f42ee, and again on 1cfadf54 after the fixes below.
- **Try Again** on failed walkthroughs, quizzes, traces, change tours and bug hunts; Get Started ticks a step only when it really started.

## Decided, not built

- **Codex as the chat's engine: no** (decision 008). It can't limit Build's writes to the approved files or switch off commands.

## Checked

- `test.sh`: recorder tests, 54 unit tests, the smoke test (fake Claude), all green at each commit.
- Real app with real Claude: Ask with the project's CLAUDE.md; mixed questions and builds in one chat; a full Build with a test run; walkthroughs, change tours and quizzes with AI-read answers; the understanding check and reviewer note with a pasted answer; bug hunts in TypeScript and Python; Draw This Call; the map on the shop sample and on VS Code's own `src/vs/base` (571 files, under 3 seconds); Ask on a 1,400-line file.
- Packaged app: see plan.md row 6.19 for the build it was last made from and its release check.

## Your call

- Whether to merge `overnight-1130` into `main` and push.
