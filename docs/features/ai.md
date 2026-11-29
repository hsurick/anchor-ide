# AI explanations, hints and the tour

**What the user sees:** buttons in the Mentor panel during a replay:
- **Hint**, while a prediction is waiting: up to 3 sentences on what to look at, without the answer.
- **Explain**, otherwise: up to 5 sentences on what this line does right now and why the values are what they are.
- **Why?**, after a wrong prediction: addresses the misunderstanding ("you predicted 999; it was 0").
- **Tour**, once the predictions are made: one sentence for each key moment of the run (each call, each question, each return; at most 20), shown in the panel as you step through. A tour sentence on a line with a waiting prediction stays hidden until it's answered.

Commands: **Mentor: Explain This Step with AI**, **Mentor: Narrate This Run with AI**.

**Rules:** AI runs through the person's own `claude` or `codex` CLI (setting `mentor.ai.provider`; `off` never sends anything). Before the first send in a folder it asks, with "Send Once" or "Always in This Folder". Hint, Explain and Why? send the replayed file (a window around the line if it's long) and the values on screen; the tour sends the files and values of the moments it narrates, across the run (it only runs once predictions are made); variables named like passwords, keys, tokens, cookies or sessions are hidden. Every prompt tells the model never to say what later lines will produce, and a hint whose text contains the waiting answer (as written, not reworded) is withheld. AI never grades: predictions are checked against the recording.

**How to check:** unit tests cover redaction, the hint wording and reading tour replies. `MENTOR_SMOKE_ONLINE=1 extensions/mentor/test.sh` also asks Claude Haiku for a hint, a "why" after a wrong answer, and a tour, and checks the hint and the "why" don't give later values away (about 30 seconds; uses your subscription). `MENTOR_SMOKE_AI=codex MENTOR_SMOKE_MODEL=` tries Codex.

**Where the code is:** `editor/extensions/mentor/src/ai.ts` (runs the CLI), `src/prompts.ts` (what is sent), `explain` and `tour` in `src/extension.ts`.

**Measured 2026-11-30:** 12 hints from Claude Haiku on three real questions: none stated the answer outright on the first two; the check withheld 2 of 4 on a `tries += 1` question because the hint quoted the code `+= 1`. Quoted code from the line itself no longer counts; a second run withheld 1 of 12.

**Why? and Explain** are checked the same way against the answers to value questions still waiting (not "which line runs next?" ones: line numbers aren't checked), counting only values the run hasn't shown yet: in 12 Claude Haiku replies, 2 mentioned the test's final total (a later question). Line numbers ("line 6") and code quoted from the line don't count as values. A held-back reply says so.

**Known gaps:** the "don't reveal" rule is an instruction to the model, not a guarantee. Claude runs with every tool off; Codex has no such switch, so it runs in its read-only sandbox, which can still read files on the machine. The consent dialog says so when Codex is chosen.
