# Replay a test and predict (Python)

Above every test there is a **Replay with Mentor** link. Click it and Code Mentor runs the test, records every line, and steps through it with you, showing real values beside the code.

| Key | Does |
|---|---|
| `Alt+]` | Next step |
| `Alt+[` | Back |
| `Alt+\` | Next line here, skipping the functions it calls |
| `Alt+Shift+\` | Finish this function |
| `Esc` | Stop |

When a line ends with a yellow **❓**, predict before you move on. Your answers are checked against what really happened, never by AI. **Draw This Call** then shows the call as a diagram with the values the run really had.

Recording needs pytest in the project's Python: **Set Up Python** makes a `.venv` with it.
