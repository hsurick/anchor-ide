## Findings

### 1. High — Forward jumps can skip every later question in their range

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:317), with jump controls in [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:79) and [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:94).

`goTo` finds the first unanswered question. If it is at the current step, it asks for that answer, then continues to the original target without checking for another unanswered question in between. This affects slider and timeline jumps, and can affect `over`, `out`, and “Jump to the Failure.”

**Scenario:** Replay `test_coupon_applies_to_one_item`. At a question in `cart_total`, drag the slider to the end. The current question is asked, but the replay can jump to the end past other questions. Read the revealed values, then move back to a skipped question and answer it; it can still be graded correct.

**Minimal fix:** After each answer, recheck the whole path to the target and stop at the next unanswered question. Do not advance past it.

### 2. High — “Record Again” reveals the pending run’s result without asking

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:425), [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:432), [trace.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/trace.ts:358).

`recordAgain` starts a replay with zero questions, then immediately displays a comparison based on function returns. It is available while a question is pending.

**Scenario:** In `test_three_pens_cost_thirty_cents`, stop on a pending question about `total` after line 16. Edit the code so the test returns a different total, then choose **Record Again**. The comparison can state both the new return and the old return, revealing the unanswered question’s actual value.

**Minimal fix:** Disable Record Again while any question is unanswered, or defer the comparison until the learner has answered those questions.

### 3. High — A previous record can supply the answer to a repeated question

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:366), [trace.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/trace.ts:204), [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:274), [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:665).

Attempts rotate question selection only when the candidate pool is larger than the configured question count. If the pool fits under the limit, the same questions recur. A previous “Show Record” exposes their actual answers.

**Scenario:** Set `mentor.questionsPerSession` to 20. Replay `test_running_total`, answer a question, stop, and choose **Show Record**. Replay the test again: because the candidate pool is smaller than 20, the questions repeat, and the prior record contains their actual values. Those answers can now be entered and scored correct.

**Minimal fix:** Exclude previously revealed question/value pairs from scored retries. If there are no unseen questions left, don’t present the replay as a fresh comprehension check.

### 4. Medium — An AI hint can give the answer and still allow a correct score

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:568), [prompts.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/prompts.ts:30), [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:131).

The hint prompt asks the model not to compute the answer, but the reply is displayed without checking it. The learner can submit the answer after reading the hint; the record notes AI help, but still marks the answer correct.

**Scenario:** In `test_coupon_applies_to_one_item`, request a hint on a question about `line` after `cart.py:13`. The prompt includes the current values for `price` and `quantity`; the model may calculate their product. Enter that result and it is graded normally.

**Minimal fix:** Don’t offer generated hints while a question is pending, or replace them with deterministic, answer-independent guidance.

### 5. Medium — The AI tour receives future recorded values

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:598), [prompts.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/prompts.ts:45), with narration displayed in [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:137).

The tour prompt includes future moments and their recorded locals, including return values. Its instruction not to mention future answers is not enforced. A tour sentence shown at an earlier step can therefore disclose a pending answer.

**Scenario:** Start `test_coupon_applies_to_one_item` and request **Tour** before reaching a question. The model receives later return moments as context; if it mentions one in narration for the current step, that text is visible before the question is answered.

**Minimal fix:** Generate tour text only from steps already reached, or keep future-dependent narration hidden until its related questions are answered.

### 6. Medium — Workspace AI settings can leave answer-giving AI available

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:48), [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:139).

The add-on changes global settings. A workspace setting can override them, as the code comment acknowledges. That leaves editor suggestions or chat available during a check; their answers are not tracked as Mentor AI help.

**Scenario:** In the sample workspace, set `editor.inlineSuggest.enabled` to `true` at workspace scope. Replay a question about `total` in `cart_total`, ask the editor’s AI for the result, then submit it.

**Minimal fix:** Check effective settings at workspace scope and block the check, or make the record clearly indicate that outside AI assistance remained available.

### 7. Low — The panel exposes full run length and the failure position in advance

**Path:** [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:88), [extension.ts](/Users/rickhsu/dev/ide/editor/extensions/mentor/src/extension.ts:114), [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:89), [panel.js](/Users/rickhsu/dev/ide/editor/extensions/mentor/media/panel.js:94).

Future timeline depth is hidden while questions remain, but the panel still shows the full step count, slider range, and failure mark. These can reveal how much code runs after a pending control-flow question and where a failing run ends.

**Scenario:** During `test_coupon_applies_to_one_item`, inspect the total step count and timeline’s failure mark before answering a branch question. They expose features of the recorded path ahead.

**Minimal fix:** Until questions are answered, show only the replayed prefix in the step count, slider range, and timeline marks.

I found no forward-value leak in the current inline decorations, value history, hover, loop table, or call labels: those derive from steps up to the current index. I did not run tests; this was a read-only code audit.