# Value history

**What the user sees:** during a replay, hovering a variable in the code shows every value it has held so far in this call, with the line that produced each (`line 8  3`). The panel's **How each value got here** lists the same for variables that have changed, as `0 → 1 → 3 → 6` (the last 8). Only the past is shown.

**How to check:** `extensions/mentor/test.sh`: a unit test on a loop; the smoke test checks the panel and hovers `total` at the sample's last loop check.

**Where the code is:** `valueHistory` in `editor/extensions/mentor/src/trace.ts`; the hover provider and `updatePanel` in `src/extension.ts`.
