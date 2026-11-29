## Most important issues

1. **First launch — the next step and progress are unclear.** “Go Back” appears above a checklist that already has “Open a project to practise on” selected, while “Mark Done” is visible at the bottom. A junior may not know whether they’re in a tutorial, whether the project opened, or whether they can skip ahead.  
   **Fix:** Make the first action unmistakable: say what clicking “Open the Practice Project” will do, show the step count, and keep later steps visibly locked or inactive until they’re ready.

2. **Demo-0090 — the prediction prompt covers the code and mixes instructions.** The modal obscures the line being discussed. Its text says Enter confirms or Escape cancels, while the placeholder says Enter skips if left blank and Escape keeps looking. That’s a lot to parse mid-replay.  
   **Fix:** Keep the relevant code visible, shorten the prompt, and show clear buttons for **Check**, **Skip**, and **Cancel** with consistent keyboard hints.

3. **Demo-0060, demo-0110, demo-0140 — annotations compete with the code.** Arrows, call labels, inline values, return notes, the yellow current-line highlight, and the sidebar all draw attention at once. In demo-0110, inline values crowd the loop line.  
   **Fix:** Emphasize only the current line and the one value that changed. Put other values in the panel, and let learners turn call arrows or inline annotations on when they need them.

4. **Failing-test.png — the failure message may teach the wrong lesson.** A beginner may read `0.30000000000000004 == 0.3` as a bug in `cart_total`, or think they should change the test. The UI says “This test failed” and “Step through to see how it got there” without explaining why the numbers differ.  
   **Fix:** Add a brief explanation of floating-point precision and show the usual comparison approach, such as a tolerance. Label the assertion failure separately from a likely application-code bug.

5. **Mentor panels — important text is clipped or cramped.** In demo-0060 and demo-0110, long function and test names run into ellipses. In the failing-test image, the failure details wrap into a narrow block; in object-state.png, the inline object state is cut off at the right edge.  
   **Fix:** Allow the panel to widen or scroll, wrap long names, and provide a readable expanded view of long values and errors.

6. **Object-state.png — a mutation is hard to follow.** The inline notes show `self.items` and `self.history` changing, but the dictionary values are truncated. A junior may miss that `add()` modifies the object’s state and also returns a value.  
   **Fix:** Show the object’s state before and after in a compact expandable view, and distinguish **state changed** from **value returned**.

7. **Demo-0185 — `returns None` beside the assertion is ambiguous.** The highlighted line is an `assert`, but the panel shows the test function returning `None`. A learner could think the assertion produced `None` or that the test result is missing.  
   **Fix:** Label this as “test function returned `None`” and show the assertion outcome separately as **passed** or **failed**.

8. **Demo-0060 and failing-test.png — replay controls use terse terms.** “Next,” “Finish function,” “Stop,” and “Over / Out” are easy to confuse if a learner hasn’t used a debugger before.  
   **Fix:** Use labels like **Next line**, **Finish this function**, **Stop replay**, and **Step over / Step into**, with a short explanation on first use.

9. **First launch — the two-column layout leaves the workflow disconnected.** The selected task is on the left, while the project explanation is far to the right, with substantial empty space between them. A first-time user may not connect the explanation to the selected step.  
   **Fix:** Put the explanation directly under the selected step, or visually link the two columns with a shared heading and numbered sequence.