# Research

Evidence, competitors, and how we test demand. Checked 2026-11-10 unless noted.

## Evidence

- AI use can cut comprehension: Anthropic's trial (52 developers, one unfamiliar library) found about 50% vs 67% on a quiz, worst in debugging. Small sample, immediate quiz, chat assistant rather than an agent.
- Only 16% of seniors say juniors fully understand the AI code they submit, while 85% of juniors say AI improved their understanding (BairesDev, vendor survey). Learners may not feel the need.
- 77% of tech executives have seen people pass training and still fail the job; 90% worry skill measurement can be gamed (Pluralsight 2026, vendor survey). Budget exists; completion metrics aren't trusted.
- Counterpoint: in Anthropic's Claude Code data, domain expertise predicted success more than coding training.
- No long-term study of skill loss found.

## Competitors

- **CodeTrain:** closest. Real-repo lessons, graded steps, traces, team dashboards. $24/mo Pro, $32/learner/mo Team.
- **Python Tutor**, **JavaWiz:** real traces, toy programs or Java only.
- **pyttd**, **tracesnap:** Python record and replay with inline values.
- **Comprehension gates:** PR Guard and Claude quiz plugins ask LLM questions on PRs. Ours grades from real runs.
- **Tours:** CodeTour, Diffity, DeepWiki.
- **LearnHarness:** open-source (AGPL) general tutor with a knowledge graph; no code traces. Don't copy code.
- **Built-in modes:** Claude learning mode, Copilot or Cursor as a tutor. The risk is that labs absorb the feature.

## Validation plan

1. About 30 buyer interviews. Count only pilots, deposits or LOIs. Fewer than 3 paid commitments argues for stopping. Ask every one: would your team switch editors?
2. Predict-then-reveal by hand with a few juniors on about 5 small problems, against a plain AI explanation.
3. Use CodeTrain, pyttd and tracesnap for an hour each.
4. Later: a randomized study with three arms (text explanation, predict with drawn traces, predict with recorded traces). Measure unaided debugging 48 hours and one week later. Needs more than 30 people.

## Open questions

- Do real recordings teach better than drawn traces, or do they only make grading trustworthy?
- Who owns the budget: engineering, training, or security?
- Which Python language server replaces Pylance?

## Sources

- https://thenextweb.com/news/ai-never-skilling-critical-thinking-research
- https://www.anthropic.com/research/claude-code-expertise
- https://www.bairesdev.com/press/16-percent-of-juniors-fully-understand-ai-code/
- https://www.pluralsight.com/resource-center/reports/tech-skills-report-2026
- https://codetrain.ai/
- https://pythontutor.com/ · https://github.com/SSW-JKU/javawiz
- https://pypi.org/project/py-tt-debug/ · https://pypi.org/project/tracesnap/
- https://github.com/ym2132/pr_guard
- https://github.com/amosblomqvist/learnharness
- https://peps.python.org/pep-0669/
- https://blogs.eclipse.org/post/thomas-froment/why-cursor-windsurf-and-co-fork-vs-code-shouldnt
- https://forum.cursor.com/t/any-plans-to-keep-up-with-vscode/155147
