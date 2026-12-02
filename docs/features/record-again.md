# Edit and record again

**What the user sees:** during a replay, editing and saving a file the run went through offers once: "calc.py changed since this run was recorded. Record again and compare?" **Record Again** (also a ↻ button in the editor title, and **Anchor: Record Again and Compare**) records the same test again without questions, stays at the same place in the run (the same visit to the same line; if the edit removed it, the closest line of the same function), and says in one sentence what changed, for example "add() now returns 2 (it returned 1 before)." or "add() now raises ValueError: … (it returned 1 before)." The sentence also shows in the panel under **Since your edit**. It works after a replay has been stopped too.

**How to check:** `extensions/mentor/test.sh`: unit tests for the comparison and for finding the same place; the smoke test edits `add` in the sample, records again from inside `add()`, and checks the sentence and the position.

**Where the code is:** `compareRuns` and `matchingStep` in `editor/extensions/mentor/src/trace.ts`; `recordAgain` in `src/extension.ts`.
