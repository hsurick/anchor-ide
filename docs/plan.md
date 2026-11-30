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
| 6.3 | Walkthrough engine: **Step bar**, **Spotlight**, **Callout**, **Cross-file trail** | Smoke test walks a tour with a fake `claude` | partly: works in a real-app run on the TypeScript fixture; no smoke test yet |
| 6.4 | **Arrow** between stops, in a file and across files | Smoke test sees it drawn | partly: works in a real-app run on the TypeScript fixture; no smoke test yet |
| 6.5 | **Inline question** at a stop | Smoke test answers one | partly: code written and compiles; not yet run in the app |
| 6.6 | **Between-line panel** at a stop | Smoke test sees it drawn | partly: code written and compiles; not yet run in the app |
| 6.7 | **Codebase tour** ("walk me through login") | Real-app run on the TypeScript fixture | partly: works in a real-app run on the TypeScript fixture; no smoke test yet |
| 6.8 | **Change tour**: **Grouped diff** with a **Reasoning card** per group | Real-app run on uncommitted changes | partly: code written and compiles; not yet run in the app |
| 6.9 | **Reasoning card** on any changed chunk, labelled agent's reasoning or best guess | Unit test of the label; real-app run | partly: code written and compiles; not yet run in the app |
| 6.10 | **Trace**: **Highlight** every use of a value; **Inline values** when the code can run | Real-app run | partly: code written and compiles; not yet run in the app |
| 6.11 | **Hidden-code exercise** | Smoke test opens and compares one | partly: code written and compiles; not yet run in the app |
| 6.12 | Chat starts walkthroughs; Build ends in a change tour | Real-app run | partly: code written and compiles; not yet run in the app |
| 6.13 | **Familiarity map**: **Codebase map** with "you are here", zoom into files | Real-app screenshot on both fixtures | partly: code written and compiles; not yet run in the app |
| 6.14 | **Familiarity colors**, earned by answers and tours, cooling over time, with a "why" | Unit test of the scoring | partly: unit tested; not yet run in the app |
| 6.15 | Chat adapts to the area's familiarity | Unit test of the prompt | partly: code written and compiles; not yet run in the app |
| 6.16 | **Understanding check**: 3 to 5 questions about your own diff | Smoke test with a fake `claude` | partly: code written and compiles; not yet run in the app |
| 6.17 | **Reviewer note** for the pull request, weak spots first | Unit test of the note | partly: unit tested; not yet run in the app |
| 6.18 | Works on any language, without running the code | Tours, map and check run on the TypeScript fixture | todo |
| 6.19 | Packaged app rebuilt with all of it; release check green | `tools/release-check.sh` | todo |

## Later

Tamper-proof records · visuals over the terminal · team dashboard · signed self-updating app · monthly merge routine
