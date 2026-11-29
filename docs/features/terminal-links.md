# Test names in the terminal

**What the user sees:** in pytest's output in the terminal, test names such as `tests/test_calc.py::TestAdd::test_add` (in `FAILED …` lines or `-v` output) are links. Clicking one records that test and replays it. For a parametrized test (`test_y[1-2]`) the link records the whole test.

**How to check:** unit test on sample pytest lines (`extensions/mentor/test.sh`). Clicking a real link was not tested by a person.

**Where the code is:** `testsInTerminalLine` in `editor/extensions/mentor/src/trace.ts`; the link provider in `src/extension.ts`.
