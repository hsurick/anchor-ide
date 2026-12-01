# Walkthroughs: codebase tour, trace, change tour

From the Product doc's Chat section: a guided path through real code, one stop at a time. One engine runs every kind.

**What the user sees:** the stop's lines stay bright and the rest of the file fades (**spotlight**). An explanation sits beside the lines, or under them when there's no room (**callout**). A bar along the bottom shows "Stop 3 of 8", back and next, and the files visited so far (**step bar**, **cross-file trail**). When the next stop is in another file, a "continues in auth/password.ts" chip points to it. Optional extras on a stop:
- an **arrow** to the function the lines call;
- a small table between two lines (**between-line panel**);
- every use of a name marked (**highlight**, in a trace);
- a **question before you go on**, answered in your own words in a box under the code. Claude adds a labelled "AI's read" of the answer (decision 007). **Show Me** skips the question.

The Mentor side panel (now called **Guide**) lists the stops and follows along. Keys: `Alt+]` next, `Alt+[` back, `Alt+A` to the answer box, `Esc` ends.

- **Codebase tour:** **Mentor: Walk Me Through…** ("how login works"), a map area's **Start Walkthrough**, or asking Ask to walk you through something. Questions follow "explain the new, ask about the known", using the familiarity map.
- **Trace:** **Mentor: Trace This** on a name (editor right-click). It shows where the value comes from and where it goes, across files. For Python, it then offers a test replay to see real values.
- **Change tour:** **Mentor: Tour My Changes** (also in the Source Control title bar and Ask's "Explain my last change"). Your uncommitted changes, or the last commit, sorted by intent into groups (**grouped diff**), each with a **reasoning card**: why, options considered, good practice, and whether it was needed. The card is labelled **From the session that wrote it** only when the Claude Code session that wrote that change was asked and answered (it is asked what was decided in that conversation, not for its hidden reasoning, which Claude refuses); otherwise it says **AI's best guess**. After Build writes code, Ask offers **Walk Me Through What Claude Wrote**, which asks that same session.
- **Why was this changed?** Hovering over recently changed lines offers it, or use the editor right-click. It gives a reasoning card for one place.
- **Pick up where you left off:** a tour, change tour or quiz is saved as you go. If the window closes (a reload, a crash, the next day), opening the folder again offers "Pick up the walkthrough … where you left it (stop 2 of 3)?" for two weeks; the stops are found again in the code, and one that no longer matches is left out. An understanding check isn't offered this way: it saves its own record after every answer.
- **Quiz me on this file** (Ask's starter, or *Mentor: Quiz Me on This File*): 3 to 5 questions in the code itself, in the file's order, each about behaviour (what it returns, what breaks without a line). You answer in your own words, then see the explanation and an AI's read; the answers count on the map, unlike a quiz in the chat.
- **Write this function yourself** (**hidden-code exercise**): offered at the end of a tour, or from the editor right-click. It opens a scratch copy with the body removed, then **Compare with the Original** shows a diff. The real file is never changed. It counts on the map as written yourself only when it was typed: code mostly pasted in (30+ characters arriving at once), or the original copied line for line, doesn't count, and the editor says so.

**Checks on what the model says:** every stop is checked against the real file. The model gives the exact text of each stop's first line, which finds the right lines when its numbers are off. Stops in files that don't exist, outside the project, or with text that isn't in the file are dropped. If none survive, the walkthrough doesn't start and says why.

**How to check:** `extensions/mentor/test.sh` runs a tour, a trace, a change tour and a chat-started walkthrough against a fake Claude (`tools/fake-claude`) in a real editor window. Unit tests: `src/test/product.test.ts`. Real app with real Claude: `tools/app.sh` with `tools/{tour,change,more,ask-walk}-check.json` on the TypeScript fixture `tools/fixtures/shop`. Screenshots: `docs/evidence/2026-11-30/{codebase-tour,trace,change-tour,walkthrough-from-chat,build-then-change-tour}.png`.

**Where the code is:** the pure parts are in `src/walk.ts` and `src/diff.ts`. The engine is `src/walkthrough.ts`, and the commands that start each kind are in `src/produce.ts`. Drawing the callout, card, bar and chip is in `editor/src/vs/workbench/contrib/mentor/browser/`.
