# Running the junior sessions (plan step 3.1)

The question to answer: **does predicting before seeing help juniors understand code an agent wrote, more than reading an AI explanation of it?** This guide is a starting point; change it after the first session.

## Who and how many

3 to 5 juniors (under two years of professional work, used to an AI assistant). One at a time, about 50 minutes each, screen shared or in person. Tell them it tests the tool, not them, and ask before keeping any notes, records or recordings.

## Material

Two small projects of similar size, both written the way an agent writes code, both in `editor/extensions/mentor/test-projects/`:

- **Orders** (`orders/`): parsing lines into orders, `try/except`, a `while` retry loop.
- **Shapes** (`shapes/`): classes and inheritance, a recursive tree, a closure.

The shopping cart in the practice project (`editor/extensions/mentor/sample/`) is the warm-up.

## Setup (10 minutes, before they arrive)

1. Open the packaged app on a fresh profile: `"VSCode-darwin-arm64/Code Mentor.app/Contents/MacOS/Code Mentor" --user-data-dir=/tmp/cm-junior-1`.
2. Copy both projects to a folder of their own and set up Python in each (**Mentor: Set Up Python for This Project**).
3. Write the quiz for each project (below) on paper or in a separate doc they can't see yet.

## The session

| Time | What | Notes |
|---|---|---|
| 5 min | Warm-up on the practice project: replay `test_cart.py::test_coupon_applies_to_one_item`, answer its predictions | Shows them the keys; don't count it |
| 15 min | **Project 1, condition A or B** | Alternate which project and which condition comes first between juniors |
| 5 min | Quiz on project 1, no tools | |
| 15 min | **Project 2, the other condition** | |
| 5 min | Quiz on project 2, no tools | |
| 5 min | Debrief questions | |

- **Condition A, explanation:** they read the code and its tests, and may ask Claude (or Mentor's **Explain** with predictions off: set `mentor.questionsPerSession` to 0) as much as they like.
- **Condition B, Mentor:** they replay the project's tests with predictions on (default 5 a test), and may use Hint and Why?.

Ask them to think aloud. Don't help, except with the tool's keys.

**Do in-code visuals help?** The vision asks this too. Once the main comparison has run, a variant: condition B with `mentor.inCodeVisuals` off for half the juniors (only the current line's values in the code; the panel unchanged).

## The quiz (one per project)

Ready-made quizzes with answer keys, checked by running the code: [junior-quizzes.md](junior-quizzes.md). Their shape:

Five questions, no tools, answered on paper:

1. What does `<function>(<new input not in the tests>)` return?
2. Which line runs after line N when `<condition>`?
3. A one-line change that breaks one test: which test, and what does it now return?
4. Why does `<test>` pass? One sentence.
5. Spot the bug in a slightly changed copy of one function.

Score each 0, 1 (partly) or 2 (fully): 10 per project.

## What to write down

For each junior: the order (which project and condition first), the two quiz scores, the time each part took, what they said while thinking aloud that surprised you, and where they got stuck with the tool. Keep their `.mentor/records/*.json` from condition B if they agree: it shows which predictions they got wrong and how much AI help they used.

## Debrief questions

- Which half felt more useful for understanding the code? Why?
- Did a prediction ever surprise you? Which one?
- Was anything about the tool confusing or annoying?
- Would you use this after an agent changes your code at work? When?
- Would you be comfortable sharing the summary with your team lead?

## Afterwards (plan step 3.2)

Compare quiz scores per junior between the two conditions (each junior is their own control), and read the think-aloud notes for why. With 3 to 5 people this is a signal, not proof. Write the decision (keep, change or drop predict-before-reveal, and what to build next) as a file in `decisions/`.
