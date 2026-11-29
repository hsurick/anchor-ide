# Loop tables and call arrows

**What the user sees:** while replaying, two things drawn into the code that a plain add-on can't draw:

- **Loop table.** Under the latest loop in the function on screen, a small table with the values as each pass starts, after the loop variable is set (`pass | total | x`). The final check that ends the loop is not a pass. The pass running now is highlighted while the replay is inside the loop. Only the last 6 passes show, under a "… N earlier passes" row. Only values that change between passes get a column.
- **Where a call came from.** A dashed arrow from the line that made the call to the function's `def`, labelled "call 3 of add()". If the caller is in another file, a line above the `def` says "↖ call 1 of running_total(), from test_calc.py line 5" instead.

Both show only the past: nothing from after the current step.

**Switching them off:** `mentor.inCodeVisuals: false` leaves only the current line's values and your prediction marks in the code; the loop table, call arrows and earlier lines' values go (the panel still has everything). The vision asks whether in-code visuals add anything; this makes it testable with juniors.

**How to check:** `extensions/mentor/test.sh`. Unit tests check the table and the call labels; the smoke test checks that the editor core drew the table, label and arrow at three points in the sample run. Screenshots: `demo.ts` (see its header) with `--remote-debugging-port`, captured over CDP.

**Where the code is:** `loopBlock` and `callVisuals` in `editor/extensions/mentor/src/trace.ts`. Drawing: `editor/src/vs/workbench/contrib/mentor/browser/` (the only core code), through the internal commands `_mentor.setVisuals` and `_mentor.clearVisuals`. In plain VS Code those commands don't exist and the add-on carries on without visuals.
