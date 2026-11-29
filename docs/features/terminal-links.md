# Test names in the terminal

**What the user sees:** in pytest's output in the terminal, test names such as `tests/test_calc.py::TestAdd::test_add` (in `FAILED …` lines or `-v` output) are links. Clicking one records that test and replays it. For a parametrized test (`test_y[1-2]`) the link records the whole test.

**How to check:** unit test on sample pytest lines (`extensions/mentor/test.sh`). A real Cmd+click on a `FAILED …` line in the terminal, over CDP: `extensions/mentor/tools/ui-check.sh extensions/mentor/tools/terminal-check.json` (2026-11-30: the replay started).

**Where the code is:** `testsInTerminalLine` in `editor/extensions/mentor/src/trace.ts`; the link provider in `src/extension.ts`.
