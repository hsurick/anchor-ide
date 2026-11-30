# Stepped diagrams

A picture you click through: step 1, step 2, … of how data, a request or memory moves, either in your code or as a general idea. Claude describes it; the editor checks it and draws it.

**What the user sees:**

- **In Ask:** Claude has a **show_diagram** tool. It uses it when asked how something moves ("how does data move through checkout?", "who calls whom?"), and on its own when an idea is easier to see than to read, in the code or in general ("how do the stack and heap work?", "how does a hash map find a key?"). A quick factual answer stays in words. The card appears in the conversation as soon as Claude draws it, and one answer can hold several. Three kinds:
  - **Flow:** parts of the program, top to bottom, with what moves between them. A reply going back up goes around the boxes in between.
  - **Memory:** variables (stack) on the left, the objects they point at (heap) on the right. Values change step by step; boxes appear when they come into being and fade when they go away. A note says the values are an example Claude picked, not from running the code.
  - **Calls:** a sequence diagram, one arrow per step, in order.
- **Stepping:** **‹ Back** and **Next ›**, the dots, or the arrow keys. Each step's new arrow is drawn in the same yellow as code pointers, over the boxes, and the boxes it's about are outlined. A step can point at lines: they're highlighted in the editor with "◂ *diagram title*: step 2 of 5", and the chip under the step text opens them. Not while a walkthrough has the code.
- **Boxes open their code:** a box that is a function or file has its lines; clicking it (or Enter on it) opens them.
- **Why?** under a step asks Ask why that step happens, with the step's words and lines. Hidden while you guess, and in the bigger view during an understanding check.
- **Guess First** (on when *Ask me first* is on): before an arrow is drawn, the card asks where it goes ("Where does "one line" go from items list? Click the box you think.") and says whether you were right. **Show Me** skips the guess. The last step shows the score.
- **⤢ Bigger view:** opens the diagram in a tab beside the code. The keyboard stays in the code, and highlights open in the code's column. The chat card and the bigger view stay on the same step. A diagram too wide for the chat scrolls sideways and says so. **+ New** closes the old chat's bigger view.
- **Draw This Call** (replay panel, or *Mentor: Draw This Call as a Diagram*): during a replay, the function call you're in becomes a memory diagram **with the values the run really had**, built from the recording by the editor, not by AI. Each step is a line that changed a variable, a call and what it returned, or the return; long loops are cut short. Lists, dicts and objects are boxes on the heap side with an arrow from each name that holds one, so two names sharing a list point at the same box ("same now points at the same list as cart", then "the list cart and same point at becomes [1, 2]"). The recorder notes which names share an object. It is offered only after your predictions, since it shows the answers.
- **In walkthroughs, change tours and the understanding check:** a stop (or a change tour group, or a check question) can carry a diagram. Its card in the code offers **Show the Diagram**. In a check it opens with Guess First on, and the reviewer note says "Guessed 3 of 4 moves in the diagram before seeing them (checked by the editor, not AI)".

**How Claude makes one:** Ask runs your Claude Code with one extra MCP server of ours (`--mcp-config`, and `--strict-mcp-config` so no other server loads). It offers one tool, `show_diagram`, whose input is the diagram as JSON (boxes, arrows, steps). The server only checks it and tells Claude "shown" or what to fix; it has no network or files. The editor reads the tool call from Claude Code's stream and draws it. If the tool isn't available, Claude can write the same JSON in a ` ```diagram ` block instead.

**Safety:** Claude never writes the drawing. Its description is checked: limited counts and lengths, arrows only between boxes that exist, code lines only inside the project, found by their exact text as walkthrough stops are (a line that isn't there loses its highlight, not its step). Everything is drawn with `textContent` and numbers, never as HTML. File names inside a diagram never count as files a Build approval may change, a checkpoint heading inside a diagram never makes an Approve button, and only the editor can mark a diagram as recorded.

**How to check:** `extensions/mentor/test.sh`:
- unit tests: parsing, checks, layout and each step's state for all three kinds, the tool server over stdio, Draw This Call from a recording;
- the smoke test: a tool diagram, a general-idea diagram, the fallback block, a walkthrough sent alongside that must not start, a tour stop's diagram, a change tour group's diagram, and a check score in the reviewer note.

Real app with real Claude: `tools/app.sh tools/fixtures/shop tools/diagram-check.json`. Screenshots: `docs/evidence/2026-11-30/diagram-*.png`.

**Where the code is:**
- `editor/extensions/mentor/src/diagram.ts`: the format, checks, layout and each step's frame, the tool's schema and Draw This Call.
- `src/diagramServer.ts`: the tool server.
- `media/diagram.js` and `media/diagram.css`: the card, shared by the chat and the bigger view.
- `src/chat.ts`: Ask, step highlights, the bigger view, Why?.
- `src/walkthrough.ts`: stop cards and the check score.
- `src/extension.ts`: Draw This Call.

**Not yet:** editing a diagram; what is inside an object (its fields as boxes of their own): an object shows as its value's text.
