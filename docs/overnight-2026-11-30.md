# Overnight build, 30 Nov 2026

Rick asked for an unattended overnight build: as much done and polished as possible, with Codex as a critic. Everything is on the branch `overnight-1130`, one step per commit, nothing pushed or merged. Final as of the code freeze at 06:20; the last code commit is `218d7e0d`.

## In one minute

- **Done:** plan sections 1, 2 and 4, plus extras (section 5). Every step has its check; one commit each on `overnight-1130`.
- **Try it:** open the packaged app on a fresh profile (command below); the walkthrough takes you from a practice project to your first prediction.
- **Checked:** unit, recorder and in-editor smoke tests, the packaged app (`tools/release-check.sh`, all green on the final build), the real UI driven by keys and clicks, a clean checkout, Python 3.9 to 3.13 on the final recorder. Codex reviewed every commit and audited for answer leaks, security, accessibility, Windows, wording and doc accuracy.
- **Not checked by a person yet.** Next is the junior sessions: [junior-sessions.md](junior-sessions.md).

## Try it

1. Open the packaged app with a fresh profile, so you see what a new user sees (your profile from the first build skips the first-run steps):

   ```
   "VSCode-darwin-arm64/Code Mentor.app/Contents/MacOS/Code Mentor" --user-data-dir=/tmp/cm-try
   ```

2. The **Get Started with Code Mentor** walkthrough opens. Click **Open the Practice Project** (it copies the samples to `~/Code Mentor Practice`), then **Set Up Python** (makes a `.venv` there with pytest).
3. Open `test_cart.py` and click **Replay with Mentor** above a test. Step with `Alt+]`, predict when a line ends with ❓, and watch the Mentor panel (graduation cap).

From source instead: `cd editor && ./scripts/code.sh`, then the same steps. Avoid **Set Up Python** on the in-repo `extensions/mentor/sample` folder: it would write a `.venv` into the repo.

## Packaged app

`VSCode-darwin-arm64/Code Mentor.app` was built from commit `218d7e0d` (the last code change; later commits are docs only) and passed `editor/extensions/mentor/tools/release-check.sh`: packaged contents, the smoke test in the app, the first-run check, the real-UI check, and the first window on a fresh profile. Unsigned: it opens on this Mac only.

## What's built

Plan sections 1, 2 and 4 are done, each with its check passing; section 5 lists extras. One file per feature in `features/`.

- **Make it ours (1.1–1.4):** app named Code Mentor with its icon, Open VSX store, no Copilot packaged, built-in mentor add-on, built-in AI hidden. The Chat side bar no longer opens on a fresh profile's first window (one more upstream line, see `lessons.md`).
- **Core loop (2.1–2.5):** record a pytest test (now 2.5x pytest's own time, was 17x), replay with highlights and step forward, back, over and out, values beside the code, predict before reveal, private saved records.
- **Section 4:** loop tables and call arrows drawn into the code, an offer to replay after Claude Code edits, AI off during checks, the Mentor side panel, pull request summaries, AI hints, explanations and a tour that are checked so they don't give waiting answers away, record again after an edit and compare, value history, past sessions, terminal test links.
- **Extras (section 5):** failing tests (pytest's reason, red exception line, jump to the failure), "which line runs next?" questions, go back to where a value came from, dim lines a test never ran, a run timeline, answering in the panel, a getting-started walkthrough with a practice project and Python setup, **Explain the Failure**, a switch for the in-code visuals (`mentor.inCodeVisuals`, for testing whether they help), and a keyboard and screen-reader pass on the panel.

## How it was checked

- `editor/extensions/mentor/test.sh`: recorder tests (pytest), unit tests of the pure logic (`node --test`), and a smoke test that drives whole sessions in a real editor window and compares one big result object. About 20 seconds.
- `MENTOR_SMOKE_ONLINE=1` also calls Claude Haiku for a hint, a "why", a tour and a failure explanation, and sets up Python with pip. Passed.
- `MENTOR_APP=…` runs the same smoke test in the packaged app. Passed; it found a real bug (symlinked project paths), now fixed.
- Screenshots were taken over CDP of the editor window only.
- Codex reviewed every feature commit; its real findings were fixed in follow-up commits named "From Codex's review". A few it raised were checked and rejected, with the reason in the commit message.

## Screenshots

**[A 38-second clip of a prediction session](evidence/2026-11-30/demo.mp4)** in the packaged app: replay from the code lens, step with Alt+], answer each prediction as its box appears (the first one wrong on purpose), loop table, final score. Made with `editor/extensions/mentor/tools/demo-video.sh`.

![A replay driven through the real UI: a wrong prediction marked inline and in the panel](evidence/2026-11-30/replay-panel-predict.png)

More in [evidence/2026-11-30](evidence/2026-11-30/README.md): the first launch, loop table, call arrow, object state, a failing test.

## Checking phase (after the features)

From about 2:40 the work turned from features to checking, on the advisor's advice.

- **Answer leaks.** Codex audited the whole add-on for every way to see an answer before predicting it. All seven findings are fixed: jumps stop at every waiting question; Record Again, the tour, Dim Unrun Lines and a failing test's reason wait until predictions are made; the panel hides the run's length and timeline meanwhile; retries never re-ask an answer an earlier record showed; an AI hint that contains the answer is withheld.
- **Honest records.** Each record says which attempt it is, whether the person had already watched the run, how much AI help they used, and whether editor AI really was off (a workspace setting can keep it on). The pull request summary says the same in a "Note:" line.
- **Realistic code.** Four projects in agent style (a `src/` layout with `conftest` fixtures, `parametrize`, classes and inheritance, generators, recursion, `asyncio`, dataclasses, `try/except`, comprehensions, closures, `tmp_path` and `monkeypatch`, a broken `__repr__`, a run past the step limit) were recorded headless and their questions read. Fixed from that: objects' attributes (`self.items`) are recorded so changes show and get asked; memory addresses dropped; `yield` asked as "yield next"; the step limit is announced; questions come from the test before its fixtures; exceptions jumping to `except` make "which line runs next?" questions; no questions about functions, `with`/`def` bookkeeping, machine-specific paths, or a variable copied from another; `3.14` counts for `3.141592653589793` but floating-point noise stays strict.
- **First launch.** The packaged app's first window on a fresh profile showed a "Welcome to VS Code, sign in to use GitHub Copilot" modal. Fixed with one more upstream default (built-in AI hidden in the core); the first window is now the Welcome page, and the Code Mentor walkthrough opens by itself.
- **Speed.** At 20,000 steps (the recorder's limit), working out what to show for one step takes about 20 ms.
- **The real UI.** Driven over CDP with real clicks and keys: the code lens, Alt+], the prediction box, the panel's Next button and answer box, and Cmd+click on a failing test's name in pytest's terminal output (`editor/extensions/mentor/tools/`). This found bugs, all fixed: the status bar showed the run's length while predictions waited; answering in the panel while the top box was open could later be overwritten; and an answer typed when a question appeared went into the code (the box now opens on arrival).
- **First run, end to end.** In the packaged app: Set Up Python with macOS's own Python 3.9, then a full session on the practice project. Passed (`docs/dev.md`, "First-run check").
- **Question snapshot.** Four agent-style projects live in `editor/extensions/mentor/test-projects`; `test.sh` compares the questions picked for their 22 tests with a saved snapshot, so changes to the picker show up as a diff to read.
- **No flakiness.** `test.sh` passed 15, then 10, then 8 runs in a row after the changes that touched timing; 5 in a row in the packaged app.
- **Clean checkout.** A fresh worktree following `docs/dev.md` word for word (install, venv, `test.sh`) passed.
- **Python versions.** The recorder's tests pass on 3.9 (macOS's own), 3.10, 3.11, 3.12 and 3.13.
- **AI hints and explanations.** 12 Claude Haiku hints per run on three real questions: the answer-leak check withheld 1 of 12 after a fix for false alarms on quoted code. 2 of 12 "Why?" replies mentioned a later question's answer (the final total); explanations are now checked against waiting answers too, ignoring line numbers (details in `features/ai.md`).
- **Security.** Codex reviewed with a hostile-clone threat model. Fixed: a cloned project's `.claude` link to `~/.claude` could have redirected the hook setup into the user's global Claude settings; records and the edit log could be written through a linked `.mentor`; the hook path is now shell-quoted; posting to a pull request shows the exact text first. A Codex review of all user-facing text and one of every doc claim against the code were applied too.
- **Common pytest plugins.** A project with `addopts = "--cov"` recorded nothing on Python before 3.12 (coverage replaced the tracer), and one with `addopts = "-n auto"` recorded nothing anywhere (pytest-xdist workers). The recorder now adds `--no-cov` and `-n 0` when those plugins are installed (and retries without them if a project switches the plugin off). Async code: a coroutine pausing at `await` was recorded as returning `None` ("fetch() returns None" mid-run); pauses are now marked and shown as "pauses at await". unittest-style `TestCase` classes and Django-style `tests.py` files get code lenses.
- **Real Claude Code.** The edit hook was run with `claude -p` making a real edit: it works.
- **The walkthrough's first button, for real.** Clicking **Open the Practice Project** reopened the window on the new folder in Restricted Mode (not yet trusted), where Code Mentor was switched off entirely: no walkthrough entry, no panel, no next step. Now the add-on supports untrusted folders in a limited way (recording and Python setup ask for trust first), and the new window opens `test_cart.py` with the walkthrough at its next step.
- **No pytest yet.** Through the real UI: replaying with a Python that lacks pytest offers **Set Up Python**; clicking it and then the code lens again works. This found that Python's real error text wasn't recognised, so the button was never offered (fixed).
- **Bugs found by testing:** two checks in a row left inline AI suggestions switched off (settings read back stale values; fixed); project paths through a symlink broke records (fixed); `test.sh` ran stale code when the add-on didn't compile (fixed).

## Open questions about questions

Codex, asked to judge the picked questions as a mentor, raised things worth deciding with juniors rather than overnight:
- Questions can depend on state set up out of sight in a fixture (`conftest.py`). The replay does show fixture steps, but nothing points them out.
- Exact float reprs (`0.30000000000000004`) are fair only when floating point is the lesson.
- Some answers follow directly from a lookup or join; whether those teach anything is a judgement call.

Applied: at most two questions per line, none inside lambdas or comprehensions, and "the line that runs next (maybe not the next line in the file)" for control-flow questions.

## Next: the juniors

[junior-sessions.md](junior-sessions.md) is a guide for plan step 3.1, with ready quizzes and answer keys in [junior-quizzes.md](junior-quizzes.md), using the tool as it is now: two agent-style projects from `test-projects/`, one with predictions and one with a plain explanation, a five-question quiz after each, alternating the order between juniors.

## Open questions about the look

Codex, shown screenshots and the demo's frames as a first-time junior ([codex-visual-ux.md](evidence/2026-11-30/codex-visual-ux.md)), found three things now fixed (a shorter answer-box hint; a finished test says "test passed", not "returns None"; **Explain the Failure** on a failing test, which for the sample explains float precision and names `pytest.approx` without writing the fix), and some design calls left for you:
- Too much at once: arrows, call labels, values on several lines, the highlight and the panel all compete. `mentor.inCodeVisuals: false` now leaves only the current line in the code, so the junior sessions can test which helps.
- The walkthrough layout (VS Code's own) leaves the explanation far from the step.

## Not done, or not verified

- Nothing has been tried by a person, and section 3 (juniors) hasn't happened. Decision 006 records building past that gate.
- The hook-setup dialog and posting to a pull request were not exercised (dialogs can't be driven in test mode; posting would really post). Clicking a test name in the terminal was, over CDP.
- Windows and Linux were not run. A Codex read-through for Windows found and fixed drive letters in terminal links and case-insensitive path comparisons; still open: the hook command is quoted for a POSIX shell, assuming Claude Code runs hooks through Git Bash on Windows (unchecked), `Alt+]`/`Alt+[` on non-US keyboard layouts (the panel buttons work everywhere), and the test scripts assume a Unix venv layout.
- Finding a `.venv` next to the test in a monorepo (`repo/backend/.venv`) is covered by the smoke test, with a stand-in venv.

## Decisions made on the way

- Records live in `.mentor/records`, which ignores itself in git: private unless someone shares.
- The Claude Code hook goes in `.claude/settings.local.json` (personal), not the shared settings.
- Codex as the AI tool can still read local files in its read-only sandbox; the consent dialog says so. Claude runs with all tools off.
- Questions avoid answers written on the line (`total = 0`), values cut short, and memory addresses. About a third are about control flow when the run has any.
