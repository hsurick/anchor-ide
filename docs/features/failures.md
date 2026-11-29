# Failing tests

**What the user sees:** replaying a failing test says so with pytest's own reason ("failed: AssertionError: assert 0.30000000000000004 == 0.3") and offers **Jump to the Failure**. The Mentor panel shows a red box with pytest's explanation (its `E` lines) and the same button. The line where a call ended in an exception is highlighted red, with `↩ raised …` beside it. Jumping still stops at unanswered predictions on the way. Once the predictions are made, **Explain the Failure** asks the AI why the code produced this result, sending pytest's message and the failing line: it explains and names the usual remedy (for the sample, `pytest.approx` or `Decimal`) without writing the fix.

The sample has one on purpose: `test_cart.py::test_three_pens_cost_thirty_cents` (3 × 0.1 isn't 0.3 in floating point).

**How to check:** the online smoke test asks for the sample's failure explanation and checks it talks about floating point. Also: `extensions/mentor/test.sh` replays the sample's failing test, checks the panel's explanation, jumps to the failure and checks the line.

**Where the code is:** `failureStep` and `pytestErrors` in `editor/extensions/mentor/src/trace.ts`; `toFailure` and the red decoration in `src/extension.ts`.
