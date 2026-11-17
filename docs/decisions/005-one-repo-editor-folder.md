# 005 One repo, VS Code in `editor/`

2026-11-17. Rick.

Docs and code live in one repo. The root holds only our things: `docs/` and `editor/`. VS Code sits in `editor/`: commit 1 is untouched upstream VS Code, commit 2 only moves it into `editor/`.

**Why:** the root shows what's ours at a glance; a step's code, feature doc and plan status land in one commit; one push backs up everything (the old code was never pushed).
**Cost:** VS Code updates need `git merge -X subtree=editor <tag>` instead of a plain merge, and VS Code commands run from inside `editor/`.
**Rejected:** VS Code at the root (easier updates, cluttered root); two repos (drift, and the code went unbacked).
