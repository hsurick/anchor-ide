# Plan

**The only file that tracks status.** One step = one commit, each with a check. Status: `todo` · `doing` · `done`.

## 0. Fork

| # | Step | Check | Status |
|---|---|---|---|
| 0.1 | VS Code 1.146.0, untouched | It's the upstream tag | done |
| 0.2 | Move VS Code into `editor/` | Only renames, no content changes | done |
| 0.3 | `docs/` | Nothing else changed | done |

## 1. Make it ours (hide or exclude, don't delete)

| # | Step | Check | Status |
|---|---|---|---|
| 1.1 | Rename in `product.json` | App launches as "Code Mentor" | done |
| 1.2 | Open VSX store | Extensions view searches Open VSX | done |
| 1.3 | Don't package Copilot | Packaged app has no Copilot | done |
| 1.4 | Empty mentor add-on, built in, hiding built-in AI | Add-on loads; no AI chat on a fresh profile | done |

## 2. Core loop (each step adds its file in `features/` and a test)

| # | Step | Check | Status |
|---|---|---|---|
| 2.1 | Record one Python test | Recorder tests pass | done |
| 2.2 | Replay with highlights, step forward and back | Smoke test steps through the sample | done |
| 2.3 | Values beside the code | Smoke test sees `total = 6` on the right line | done |
| 2.4 | Predict before reveal | Smoke test answers right and wrong | done |
| 2.5 | Save the answers | Record file matches the session | done |

## 3. Gate: test with juniors

| # | Step | Check | Status |
|---|---|---|---|
| 3.1 | Sessions with 3+ juniors on code an agent wrote for them ([guide](junior-sessions.md)) | Notes in `research.md` | todo |
| 3.2 | Decide what to keep, change or drop | A file in `decisions/` | todo |

Nothing below starts before 3.2.

## 4. Next, re-ordered after the gate

Built ahead of the gate at Rick's request (decision 006). Unvalidated with juniors.

| # | Step | Check | Status |
|---|---|---|---|
| 4.1 | Loop table and call arrows (core visuals) | Smoke test sees the editor draw them; screenshot | done |
| 4.2 | Offer a session after an agent edit; AI off during checks | Smoke test | done |
| 4.3 | Side panel | Smoke test | done |
| 4.4 | PR summary | Smoke test | done |
| 4.5 | AI explanation and tour | Online smoke test | done |
| 4.6 | Edit and record again | Smoke test | done |
| 4.7 | Value history | Unit test, smoke test | done |
| 4.8 | Past sessions | Smoke test | done |
| 4.9 | Terminal test links | Unit test | done |

## 5. Extras built overnight (decision 006)

| # | Step | Check | Status |
|---|---|---|---|
| 5.1 | Failing tests: reason, red exception line, jump to the failure | Smoke test | done |
| 5.2 | "Which line runs next?" questions | Unit and smoke tests | done |
| 5.3 | Go back to where a value came from; dim lines a test never ran | Unit and smoke tests | done |
| 5.4 | Run timeline and answering in the panel | Screenshot | done |
| 5.5 | Getting started: walkthrough, practice project, Python setup | Online smoke test, screenshot | done |

## 6. The Product doc (decision 007)

The spec is the [Product doc](https://claude.ai/artifact/YUE3DJLQcc6cnq9yYa2z1K) of 2026-11-18: Chat, Familiarity map, Proof of understanding. Every feature it names has a row. Status here is `todo`, `partly` (with the reason) or `done`.

| # | Feature (Product doc name) | Check | Status |
|---|---|---|---|
| 6.1 | **Chat: Ask panel** (file, selection, level; points at code) | Real-app run: an answer highlights its lines | done |
| 6.2 | **Building: Checkpoint cards** (VibeWise) | Real-app run: writes only after Approve and Write | done |
| 6.3 | Walkthrough engine: **Step bar**, **Spotlight**, **Callout**, **Cross-file trail** | Smoke test walks a tour with a fake `claude` | done |
| 6.4 | **Arrow** between stops, in a file and across files | Smoke test sees it drawn | done |
| 6.5 | **Inline question** at a stop | Smoke test answers one | done |
| 6.6 | **Between-line panel** at a stop | Smoke test sees it drawn | done (drawn when a stop has a table; the fake test checks it is drawn, real Claude rarely adds one) |
| 6.7 | **Codebase tour** ("walk me through login") | Real-app run on the TypeScript fixture | done |
| 6.8 | **Change tour**: **Grouped diff** with a **Reasoning card** per group | Real-app run on uncommitted changes | done |
| 6.9 | **Reasoning card** on any changed chunk, labelled agent's reasoning or best guess | Unit test of the label; real-app run | done |
| 6.10 | **Trace**: **Highlight** every use of a value; **Inline values** when the code can run | Real-app run | done; real values need a run, so for Python a trace offers a test replay at the end |
| 6.11 | **Hidden-code exercise** | Smoke test opens and compares one | done |
| 6.12 | Chat starts walkthroughs; Build ends in a change tour | Real-app run | done |
| 6.13 | **Familiarity map**: **Codebase map** with "you are here", zoom into files | Real-app screenshot on both fixtures | done |
| 6.14 | **Familiarity colors**, earned by answers and tours, cooling over time, with a "why" | Unit test of the scoring | done |
| 6.15 | Chat adapts to the area's familiarity | Unit test of the prompt | done |
| 6.16 | **Understanding check**: 3 to 5 questions about your own diff | Smoke test with a fake `claude` | done |
| 6.17 | **Reviewer note** for the pull request, weak spots first | Unit test of the note | done |
| 6.18 | Works on any language, without running the code | Tours, map and check run on the TypeScript fixture | done |
| 6.19 | Packaged app rebuilt with all of it; release check green | `tools/release-check.sh` | done: rebuilt from 1cfadf54 (everything, including the fixes from driving every flow by hand); release check 7/7; bug hunt checked by hand in the rebuilt app |
| 6.20 | **Stepped diagrams** (flow, memory, calls) in Ask and on walkthrough stops, with a bigger view beside the code | Unit test, smoke test, `tools/diagram-check.json` with real Claude | done |
| 6.21 | **show_diagram tool** for Ask (our own MCP server), diagrams for general ideas, several per answer | Unit test of the server over stdio; real Claude drew flow, stack/heap and hash-map diagrams and skipped one for a factual question | done |
| 6.22 | Diagram cards: boxes open their code, **Why?** on a step, **Guess First** | Real app with fake Claude: guess, result, Why? question | done |
| 6.23 | **Draw This Call** from a recorded run (no AI); diagrams in change tours and the check, with the guess score in the reviewer note | Unit test from a recording; smoke test; real app on the sample | done |
| 6.24 | Ask and Build follow the project's **CLAUDE.md** files (read by the editor, added as text; the project's settings, hooks, skills and MCP servers stay off) | Unit test (symlink out skipped); real Claude in `editor/` quoted its CLAUDE.md, which it couldn't before | done |
| 6.25 | Build can suggest a test command; the editor runs it once when you click Run, never Claude; a failure goes to Claude only if you ask | Unit tests (command flags, Claude never gets Bash); smoke test runs the fake's suggestion | done |
| 6.26 | **Bug hunt** (Product doc gap P4): a planted one-line bug in a scratch copy; the editor checks the pick and the fix | Unit tests; smoke test with the fake Claude | done |
| 6.27 | Draw This Call draws lists and objects as heap boxes; names sharing one point at the same box | Recorder test (shared list); unit test from a recording's shape; checked on a real recording | done |
| 6.28 | **One chat, no modes** (Product doc): questions get answers, change requests get checkpoints; writes still only after Approve and Write | Unit test (one prompt); smoke test builds without a mode switch; real Claude routed 6 mixed requests correctly | done |
| 6.29 | **Bug hunt** and **heap objects** reviewed by Fable twice; test windows invisible | Release check 7/7 on 95ea4740 | done |
| 6.30 | Proof: the reviewer note says when an answer was **mostly pasted in** (measured by the editor's answer box) | Unit test; real check: a pasted answer marked, a typed one not | done |
| 6.31 | First impression: Get Started, the Guide panel and the empty editor lead with Ask and understanding; the chat starts wider | Real app screenshots | done |
| 6.32 | **Quiz Me on This File** (answers count on the map) and **pick up a tour where you left it** after the window closes | Smoke test (quiz answered; tour saved while open, forgotten when finished); real app: reload, Continue, back at stop 2 of 3 | done |
| 6.33 | Failed walkthroughs, quizzes, traces, change tours and bug hunts offer **Try Again**; Get Started ticks a step only when it really started | Smoke test | done |
| 6.34 | Build in a JavaScript project: a new chat knows where the tests are (the plan added a test instead of saying there were none); code blocks indented under a list show as code | Real Claude in a `node --test` project; renderer fed an indented block in the real app | done |
| 6.35 | A tour of what Claude wrote uses **the session that wrote it** again: it had always fallen back to a guess, because Claude refused "your real reasoning" as reasoning extraction | Unit test on the wording; real app: "From the session that wrote it" | done |
| 6.36 | Every flow driven by hand in the packaged app with real Claude; fixed: Ask me first answered its own question, a tour mislabelled a merged hunk, a bug hunt's note corrected itself | Unit tests for the hunk and the note; real app | done |

## Later

Tamper-proof records · visuals over the terminal · team dashboard · signed self-updating app · monthly merge routine
