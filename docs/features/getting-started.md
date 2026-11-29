# Getting started

**What the user sees:** **Get Started with Code Mentor** on the Welcome page (also **Help > Welcome**): six steps with buttons.

1. **Open the Practice Project** copies the bundled sample (the calculator and an agent-style shopping cart, one failing test) to `~/Code Mentor Practice` and opens it. An existing copy is opened as it is.
2. **Set Up Python** makes `.venv` in the project, installs pytest into it (the commands and their output are in the "Code Mentor" output channel), and sets `mentor.pythonPath` for the project to it. The same button appears when a recording finds no Python or no pytest.
After the practice project opens, the window shows `test_cart.py` with the walkthrough beside it at its next step (**Set up Python**, or **Replay a test** if a `.venv` is already there).

**Untrusted folders (Restricted Mode):** a folder opened for the first time is often untrusted. The add-on still loads there (walkthrough, panel, code lenses), but recording a test and Set Up Python run the project's code, so they first say why and offer **Trust Folder**, then carry on by themselves once the folder is trusted (checked over CDP: Set Up Python → Trust Folder → Trust made the `.venv` with no further click).

3. Replay a test and predict. 4. The Mentor panel. 5. The Claude Code hook. 6. Copy a summary.

**Checked through the real UI (2026-11-30):** clicking **Open the Practice Project** in the walkthrough (with `MENTOR_PRACTICE_DIR` pointing at a temp folder) copied the project and reopened the window on it, which showed `test_cart.py` and the walkthrough at Set up Python. Before the fix that window opened in Restricted Mode with Code Mentor switched off entirely. Also: with a Python that has no pytest, clicking **Replay with Mentor** shows "nothing was recorded … has no pytest" with **Set Up Python**; clicking it set up `.venv`, and the next click on the code lens replayed the test (`tools/ui-check.sh tools/no-pytest-check.json`, with `MENTOR_UI_PYTHON` set to a bare venv). This found that Python's real message, `No module named 'pytest'` with quotes, wasn't recognised, so the button was never offered; fixed.

**How to check:** screenshot with `demo.ts` and `workbench.action.openWalkthrough codementor.mentor#start`. The smoke test copies the practice project into a temporary home folder and checks no caches come along (opening it in a window is not covered). Python setup is covered by the online smoke test, since it needs the network. The walkthrough opens by itself on the very first launch with no folder open.

**Where the code is:** `walkthroughs` in `editor/extensions/mentor/package.json`, `media/walkthrough/*.md`, `src/setup.ts`.
