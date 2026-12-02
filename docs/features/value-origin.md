# Where a value came from, and lines a test never ran

**Where a value came from:** during a replay, hovering a variable shows its history and a link, **Go back to where it got this value**. It jumps back to the line that last changed it in this call; if the value arrived as an argument, it jumps to the line in the caller that made the call, so a value can be followed back through calls. Also in the editor's right-click menu (**Anchor: Go Back to Where This Value Was Set**, for the word at the cursor).

**Lines a test never ran:** **Dim Unrun Lines** (panel button, right-click menu, or **Anchor: Dim or Undim Lines This Test Never Ran**) fades the lines inside the functions this run called that it never reached, such as the `raise` in a branch the test doesn't exercise. It refuses while predictions are still waiting, because it would give away which way the code goes. Functions the test never called aren't faded.

**How to check:** `extensions/mentor/test.sh`: unit tests for tracing values and finding unrun lines; the smoke test follows `line` back to the `apply_discount` call in the cart sample and checks the faded lines.

**Where the code is:** `valueOrigin` and `unrunLines` in `editor/extensions/mentor/src/trace.ts`; `whereSet`, `toggleUnrun` and the hover in `src/extension.ts`.
