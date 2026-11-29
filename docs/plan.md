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

## Later

Tamper-proof records · visuals over the terminal · team dashboard · signed self-updating app · monthly merge routine
