# Stepped diagrams

A picture you click through: step 1, step 2, … of how data, a request or memory moves through the code. Asked for in the chat; drawn by the editor.

**What the user sees:**

- **In Ask:** questions like "how does data move through checkout?", "what happens in memory when orderTotal runs?" or "show me who calls whom" get a short answer and a **diagram card** in the conversation. Three kinds:
  - **Flow:** the parts of the program, top to bottom, with what moves between them.
  - **Memory:** variables (stack) on the left, the objects they point at (heap) on the right. Values change step by step; boxes appear when they come into being and fade when they go away. A note says the values are an example Claude picked, not from running the code.
  - **Calls:** a sequence diagram, one arrow per step, in order.
- **Stepping:** **‹ Back** and **Next ›**, the dots, or the arrow keys. Each step's new arrow is drawn in the same yellow as code pointers, and the boxes it's about are outlined. A step can point at lines: they're highlighted in the editor with "◂ *diagram title*: step 2 of 5", and the chip under the step text opens them. Not while a walkthrough has the code.
- **⤢ Bigger view:** opens the diagram in a tab beside the code. The keyboard stays in the code, and highlights open in the code's column, so the diagram and its lines stay side by side. The chat card and the bigger view stay on the same step, whichever one you step in. A diagram too wide for the chat scrolls sideways and says so. **+ New** closes the old chat's bigger view.
- **In walkthroughs:** a stop can carry a diagram. Its card in the code offers **Show the Diagram**, which opens the bigger view while the tour stays where it is.

**Safety:** Claude never writes the drawing. It sends a description (boxes, arrows, steps) that the editor checks: limited counts and lengths, arrows only between boxes that exist, and code lines only inside the project, found by their exact text as walkthrough stops are (a line that isn't there loses its highlight, not its step). Everything is drawn with `textContent` and numbers, never as HTML. File names inside a diagram never count as files a Build approval may change, and a checkpoint heading inside a diagram's data never makes an Approve button. A box named like JavaScript's own names (`constructor`, `toString`) is just a name, and a diagram that can't be drawn is left out rather than breaking the chat.

**How to check:** `extensions/mentor/test.sh`: a unit test (parsing, checks, layout, each step's state for all three kinds) and the smoke test (a diagram in Ask with a walkthrough sent alongside it that must not start by itself, and a tour stop's diagram). Real app with real Claude: `tools/app.sh tools/fixtures/shop tools/diagram-check.json` asks for flow, memory and sequence diagrams and steps through them. Screenshots: `docs/evidence/2026-11-30/diagram-*.png`.

**Where the code is:** `editor/extensions/mentor/src/diagram.ts` (the format, the checks, the layout and each step's frame; unit tested), `media/diagram.js` and `media/diagram.css` (the card, shared by the chat and the bigger view), `src/chat.ts` (Ask: parsing a reply, step highlights, the bigger view), `src/walkthrough.ts` (the stop card's button).

**Not yet:** editing a diagram, and diagrams in the change tour or the understanding check.
