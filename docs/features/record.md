# Record a test

**What the user sees:** nothing yet on its own. The recorder runs one pytest test in the project's own Python and writes every line it ran in the project's code, with the variable values just before each line, to a file the add-on replays.

**How to check:** `extensions/mentor/.venv/bin/python -m pytest -q extensions/mentor/tracer` (from `editor/`).

**Where the code is:** `editor/extensions/mentor/tracer/record.py`.

**Notes**
- Python 3.12+ uses `sys.monitoring`: line and return events are switched on only for project code, so library code runs at almost full speed. Older Pythons fall back to `sys.settrace`. Set `MENTOR_SETTRACE=1` to force the fallback.
- Checked on Python 3.9 (macOS's own `python3`), 3.10, 3.11, 3.12 and 3.13: the recorder's tests pass on each; up to 3.11 use the fallback. On 3.10 the same test takes 0.31 s plain and 0.75 s recorded.
- Speed, measured 2026-11-30 on a test that parses 60,000 lines: 0.24 s plain pytest, 0.6 s recorded (2.5x). The first build took 4.3 s (17x): most of that was `repr()` of big lists, now cut short as they're built.
- A call that ends in an exception gets `"raised": "ZeroDivisionError: division by zero"` instead of a return value.
- Each time a generator or coroutine resumes counts as a new call; a value a generator hands out is marked `"yielded": true`, and a coroutine pausing at `await` is marked `"awaiting": true` (shown as "pauses at await", never asked about, and not taken for a return). Older Pythons tell a pause from a return by the last instruction.
- In methods, the attributes of `self` are recorded too (`self.items`, up to 12), so changes to an object show beside the code and can be asked about.
- Memory addresses are dropped: `<Stock object at 0x10a>` is recorded as `<Stock object>`.
- A run that hits the step limit says so when the replay starts. A test still running after 2 minutes is stopped; the steps so far are kept and the replay says it was stopped (not that it failed).
- At most 20,000 steps and 120 characters per value.
- With `pytest-cov` installed, recording adds `--no-cov`: coverage's own tracer replaced the recorder on Pythons before 3.12 (an `addopts = "--cov"` project recorded nothing). Found and fixed 2026-11-30; tested on 3.10 and 3.12.
- unittest-style test classes (`class CartTests(unittest.TestCase)`) and Django-style `tests.py` files get code lenses too.
- With `pytest-xdist` installed, recording adds `-n 0`: tests run in worker processes the recorder can't see (an `addopts = "-n auto"` project recorded nothing).
