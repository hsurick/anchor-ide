# Understanding check and reviewer note (proof of understanding)

**What the user sees:** **Mentor: Check My Understanding Before a Pull Request** (also in Ask and the Guide panel). Claude reads your branch's changes, or your uncommitted ones, and asks 3 to 5 questions about this specific change. Each question appears under the changed lines it is about.
- You answer in your own words. Claude adds a labelled **AI's read** (explained well, partly, or missed, with one sentence why). It is never a score.
- **I'm Not Sure, Show Me a Tour** explains that part first, and the note records that you needed it.
- **Skip** is allowed.
- Ask is paused while the check is open, so the answers are your own.

At the end, the **reviewer note** opens. It holds each question, your answer word for word, how it was produced, and the AI's read, weakest first, starting with "Start your review at …". If most of an answer was pasted into the box rather than typed (at least 20 characters and half the answer, as the editor measured it), the note says "Mostly pasted in, not typed" with the character count; that answer doesn't count as explained well, doesn't move the map, and is where the review starts unless a weaker one exists. It is a fact for the reviewer, not a verdict: someone may have typed their answer elsewhere first. It is saved privately in `.mentor/checks/`. **Copy the Note** puts it on the clipboard; **Post to Pull Request** posts it with `gh` after showing the whole text and asking.

**Honest limits:** an AI's read can be wrong, which is why the reviewer sees the answer itself. Nothing stops someone pasting a question into another AI. The note says Code Mentor's own chat was paused, and that it can't see other tools.

**How to check:** the smoke test answers one question, leaves one unanswered, and compares the saved note. Real app: `tools/check-check.json`. Screenshot: `docs/evidence/2026-11-30/understanding-check.png`.

**Where the code is:** `check` and `shareCheck` in `src/produce.ts`; `checkPrompt`, `checkStops` and `reviewerNote` in `src/diff.ts`.
