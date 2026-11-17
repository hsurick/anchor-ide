# Vision

**Code Mentor**: a code editor that makes sure you understand the code in front of you, especially code an AI agent just wrote, and lets you prove it to your team.

## Problem

Agents write much of the code engineers ship, and engineers often can't explain it. In one study, developers using AI scored about 50% on a comprehension quiz against 67% without it. Only 16% of senior engineers say juniors fully understand the AI code they submit.

## Who

- **User:** a junior engineer working with an AI agent such as Claude Code.
- **Buyer:** their manager or training team, who pay for proof of understanding.

## The core bet

People learn code best when they **predict what it will do, then see what really happened**, in their own code, on a real run:

1. Record a real test run.
2. Replay it in the code, step by step, with values beside each line.
3. Ask for a prediction before revealing.
4. Save what they got right. Grading comes from the recording, never from AI.

If this doesn't help juniors, nothing built on it matters. We test it with real people before building more.

## Shape

- A standalone editor built from VS Code's open-source code.
- Features live in one built-in add-on. We change VS Code itself only where an add-on can't reach.
- AI runs through the user's own Claude Code or Codex login. AI explains; it never grades.

## Not

A coding agent, a course, a skill score, or a monitoring tool. Python only at first.

## Rules

- Code and recordings stay on the machine. Ask before sending anything to AI.
- Managers see only what a person chooses to attach.
- Never more than 3 VS Code releases behind.
- Hide or exclude upstream code; don't delete it.

## Unknowns

Does predict-before-reveal beat plain reading? Do in-code visuals add anything? Will people switch editors? Will a buyer pay?
