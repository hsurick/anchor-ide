# Getting started

**What the user sees:** **Get Started with Code Mentor** on the Welcome page (also **Help > Welcome**): six steps with buttons.

1. **Open the Practice Project** copies the bundled sample (the calculator and an agent-style shopping cart, one failing test) to `~/Code Mentor Practice` and opens it. An existing copy is opened as it is.
2. **Set Up Python** makes `.venv` in the project, installs pytest into it (the commands and their output are in the "Code Mentor" output channel), and sets `mentor.pythonPath` for the project to it. The same button appears when a recording finds no Python or no pytest.
3. Replay a test and predict. 4. The Mentor panel. 5. The Claude Code hook. 6. Copy a summary.

**How to check:** screenshot with `demo.ts` and `workbench.action.openWalkthrough codementor.mentor#start`. The smoke test copies the practice project into a temporary home folder and checks no caches come along (opening it in a window is not covered). Python setup is covered by the online smoke test, since it needs the network. The walkthrough opens by itself on the very first launch with no folder open.

**Where the code is:** `walkthroughs` in `editor/extensions/mentor/package.json`, `media/walkthrough/*.md`, `src/setup.ts`.
