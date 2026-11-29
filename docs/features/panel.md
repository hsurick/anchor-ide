# Side panel

**What the user sees:** a Mentor icon (a graduation cap) in the activity bar opens the **Replay** panel. It opens by itself when a replay starts, without taking focus from the code.

During a replay it shows:
- the test, the step number, the function and line, and whether the test failed;
- a slider to scrub through the run (moving forward still stops at unanswered questions), and Back / Next / Over / Out / Stop buttons;
- the score so far, the question waiting with an **Answer** button, and the verdict on the line just answered;
- **Values now**, **What the last line changed** (before → after), and **Functions running**, outermost first; clicking one jumps to it.

With no replay running it explains how to start one, with buttons.

**Keyboard and screen readers:** every control is a button or input (the call entries and recent sessions included), the question and verdict are announced, tables are labelled with row headers, and focus (with a half-typed answer) survives the panel updating. The timeline is decorative; the slider is the keyboard control for the same thing. From a Codex accessibility review, 2026-11-30.

**How to check:** `extensions/mentor/test.sh` checks the panel's state at the sample's last loop check and after stopping. Screenshot with `demo.ts`.

**Where the code is:** `editor/extensions/mentor/src/panel.ts` (the view), `media/panel.js` and `media/panel.css` (the page), `updatePanel` in `src/extension.ts`. Values are inserted with `textContent`, never as HTML.
