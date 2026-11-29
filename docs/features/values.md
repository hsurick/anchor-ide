# Values beside the code

**What the user sees:** while replaying, the current line ends with the values just before it runs (`xs = [1, 2, 3], total = 6, x = 3`). Lines this call already ran end, fainter, with what running them changed the last time (`→ total = 6`). Nothing that hasn't happened yet is shown. A return step shows `↩ returns 6`, or `↩ raised ZeroDivisionError: …`. Long values are cut at 100 characters on screen; hovering shows the recorded value, which the recorder itself keeps to 120 characters.

**How to check:** `extensions/mentor/test.sh`. The unit test (`src/test/unit.test.ts`) checks the values in a loop; the smoke test checks them on the sample's `running_total` at its last loop check.

**Where the code is:** `inlineValues` in `editor/extensions/mentor/src/trace.ts`; drawn in `show()` in `src/extension.ts`.
