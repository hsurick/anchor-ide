# 001 Own editor, built from VS Code

2026-11-16. Rick.

We ship a standalone app built from VS Code's open-source code, not an add-on.

**Why:** add-ons can't draw between lines or across code; we want our own product; we need control to switch AI off during checks.
**Cost:** users must switch editors, and we merge VS Code monthly.
**Way back:** features live in one add-on, so it can ship alone on Open VSX without the in-code visuals.
