# Side panel

**What the user sees:** a Mentor icon (a graduation cap) in the activity bar opens the **Replay** panel. It opens by itself when a replay starts, without taking focus from the code.

During a replay it shows:
- the test, the step number, the function and line, and whether the test failed;
- a slider to scrub through the run (moving forward still stops at unanswered questions), and Back / Next / Over / Out / Stop buttons;
- the score so far, the question waiting with an **Answer** button, and the verdict on the line just answered;
- **Values now**, **What the last line changed** (before → after), and **Calls in progress**, outermost first; clicking a call jumps to it.

With no replay running it explains how to start one, with buttons.

**How to check:** `extensions/mentor/test.sh` checks the panel's state at the sample's last loop check and after stopping. Screenshot with `demo.ts`.

**Where the code is:** `editor/extensions/mentor/src/panel.ts` (the view), `media/panel.js` and `media/panel.css` (the page), `updatePanel` in `src/extension.ts`. Values are inserted with `textContent`, never as HTML.
