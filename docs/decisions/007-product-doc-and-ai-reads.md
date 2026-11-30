# 007 The Product doc is the spec; AI may give a labelled read of free-text answers

2026-11-30. Rick: "we have claude code built into the app like cursor... basically claude code but with vibe wise built in", then "build out everything".

**The spec.** `vision.md` and `plan.md` were written on 17 Nov. The Product doc of 18 Nov replaced them: Chat (with walkthroughs and building inside it), Familiarity map, Proof of understanding, for any language, never needing the code to run. The overnight build of 30 Nov followed the old plan and missed it. Plan section 6 now lists every feature the Product doc names. What was built before stays: the test replay is the "inline values" part of a trace.

**Grading.** Decision 003 said AI never grades. That still holds wherever a recording has the answer: predictions are checked against the run. But the Product doc's inline questions, understanding check and reviewer note ask for answers in the person's own words, and nothing but a reader can judge those. So:

- The person's answer is always saved and shown word for word.
- Claude may add a short **AI's read** of it (explained well, partly, or missed, with one sentence why). It is always labelled as an AI's read, never as a score, and a reviewer sees the answer itself next to it.
- Familiarity colors use the AI's read for free-text answers and the recording for predictions.

**Cost:** an AI's read can be wrong, and a person can paste a question into another AI. The reviewer note says how each answer was produced (first try, after a tour) so a reviewer can judge.
