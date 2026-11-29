# Evidence from the overnight build

- `codex-leak-audit.md`: Codex's audit of every way to see an answer before predicting it. All seven findings were fixed (commit "Close the leaks Codex's audit found…").
- `codex-question-fairness.md`: Codex judging the picked questions as a mentor. Three rules were applied; the rest are in the summary's "Open questions about questions".
- `demo.mp4`: a 38-second prediction session in the packaged app, driven over CDP (`tools/demo-video.sh`).
- `codex-security.md`: Codex's security review; all four findings fixed.
- `codex-visual-ux.md`: Codex looking at the screenshots and demo frames as a first-time junior.
- Screenshots, all taken over CDP of the editor window only, on throwaway profiles:
  - `first-launch.png`: the packaged app's first window on a fresh profile.
  - `replay-panel-predict.png`: a replay driven through the real UI (code lens click, Alt+], typed answers, panel buttons): a wrong prediction marked inline and in the panel.
  - `loop-table.png`, `call-arrow.png`: the in-code visuals.
  - `object-state.png`: a method changing `self.items`, shown beside the code.
  - `failing-test.png`: a failing test with pytest's reason and the jump to the failure.

The question picker's output on four agent-style projects is kept as a snapshot test: `editor/extensions/mentor/test-projects/questions.txt`.
