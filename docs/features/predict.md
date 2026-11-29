# Predict before reveal

**What the user sees:** when a replay reaches a line worth asking about, the line ends with a yellow question, for example `❓ What will total be after line 8 runs? (Alt+] to answer)`, and the status bar says "predict". Arriving at that line opens a prediction box at the top straight away, so a typed answer never lands in the code; Esc closes it to keep looking, and going forward opens it again (or type it into the question card in the Mentor panel and press Enter); an empty answer skips, Esc stays on the line to keep looking. Once past the line, it shows `✓ total = 1` in green or `✗ you said 999: total = 0` in red. Stopping says how many were right.

Moving forward never skips past an unanswered question: "next line in this call", "finish this call", the slider, the timeline and Jump to the Failure all stop at each question on the way.

While predictions are still to make, nothing shows the run ahead: no step count or timeline, no failing test's reason (pytest prints values), no Dim Unrun Lines, no Record Again comparison, and no AI tour. A later attempt at the same test never asks a question whose answer an earlier record showed.

About a third of the questions are about control flow: at an `if` or `elif`, "Which line runs after line 14?"; at a loop when it ends, where it goes next; and wherever the run jumps somewhere other than the next line, such as an exception caught by `except` or a `break` (going back up to a loop for its next pass doesn't count). Answer with a line number (`16` or `line 16`).

Value questions are lines where running the line changes exactly one value, so there is one factual answer from the recording. Up to `mentor.questionsPerSession` (default 5) per run, spread over the run and over different lines. Values that were cut short, functions, or objects that print only their type aren't asked, nor values written on the line itself (`total = 0`). Questions come from the test's own run when it has enough, not from its fixtures. Answers are compared the forgiving way: `6.0` is `6`, `hi` is `'hi'`, `[1,2]` is `[1, 2]`, `true` is `True`, and `3.14` is right for `3.141592653589793` (right to the digits typed). Floating-point noise stays strict: `0.3` and `0.30` are wrong for `0.30000000000000004`, since that is the lesson.

**How to check:** `extensions/mentor/test.sh`: unit tests for picking questions and comparing answers; the smoke test answers a whole session on the sample, the first answer wrong on purpose.

**Where the code is:** `findQuestions` and `isCorrect` in `editor/extensions/mentor/src/trace.ts`; asking and the ✓/✗ marks in `src/extension.ts`.
