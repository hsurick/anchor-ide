# Replay a recorded test

**What the user sees:** a "Replay with Anchor" link above every pytest test. Clicking it records the test and opens the first line it ran, highlighted. Buttons in the editor title (and keys) step through the run:

| Key | Does |
|---|---|
| `Alt+]` | Next step, into calls |
| `Alt+[` | Back one step |
| `Alt+\` | Next line here, skipping the functions it calls (panel: **Skip calls**) |
| `Alt+Shift+\` | Finish this function and go back to the code that called it (panel: **Finish function**) |
| `Esc` | Stop (not while a prediction is waiting, or while a hover or suggestion is open: use the Stop button) |

The status bar shows the step number and the function. A failing test still replays up to the failure. If Python or pytest is missing, the error offers **Set Up Python** (a `.venv` with pytest) or **Choose a Python** (opens the `mentor.pythonPath` setting). Starting another replay while one is still recording stops the first, so two test runs never overlap. The step keys don't fire while the prediction box has focus.

**How to check:** `extensions/mentor/test.sh` records `test_running_total` from the sample through the code lens's command and steps forward, over, out and back.

**Where the code is:** `editor/extensions/mentor/src/extension.ts` (replay), `src/recorder.ts` (runs the recorder), `src/trace.ts` (step logic).
