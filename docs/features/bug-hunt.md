# Bug hunt

Practice debugging without running anything (the Product doc's gap for P4, "can't trace or debug"). Claude plants one realistic bug in a scratch copy of a function and says what goes wrong; you find the line and fix it. The editor knows which line was changed, so it checks your pick and your fix itself, not AI.

**What the user sees:**

- **Start:** put the cursor in a function and choose **Bug Hunt** (the Guide panel, the editor's right-click menu, *Anchor: Bug Hunt in This Function*, or Ask's "Bug hunt in this function" starter).
- A scratch tab opens, "running_total (bug hunt).py", with the symptom at the top ("running_total([1, 2, 3]) returns 7 instead of 6") and the function with one line changed. Your real file is never touched.
- **This Line Is the Bug** (status bar): checks the line under the cursor. A wrong pick gives the next hint ("Look at where the total starts"); after the hints run out, **Show Me the Line** gives it away.
- **Check My Fix** (status bar): your line back as the original is "Fixed"; the bug still there says so; anything else opens your copy next to the original, since nothing ran to prove it works.
- **Check My Fix** works once the line is found (or shown), so it can't give the answer away.
- The map counts it: found on the first try with no hints counts most, more tries or hints some, shown the line least.

**Safety:** Claude's bug is checked before it is shown: exactly one line, not the signature, not empty, same indentation, a change to the code (not just a comment) and not a rewrite, with a symptom. Nothing runs. TypeScript and JavaScript copies start with `// @ts-nocheck`, since the copy can't see its imports and a red squiggle would look like a clue.

**How to check:** `extensions/mentor/test.sh`: unit tests for the plant's checks and the fix comparison; the smoke test plants a bug with the fake Claude, picks a wrong line (a hint), the right line, checks before and after fixing, and confirms the real file is unchanged and the hunt is logged.

**Where the code is:** `editor/extensions/mentor/src/bugPlant.ts` (the prompt and checks, unit tested), `src/bughunt.ts` (the scratch copy, the status bar buttons).
