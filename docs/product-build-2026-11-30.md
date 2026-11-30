# The Product doc build, 30 Nov afternoon

The overnight build followed `plan.md`, which predates the [Product doc](https://claude.ai/artifact/YUE3DJLQcc6cnq9yYa2z1K) (decision 007). This afternoon built what the Product doc describes, on top of what was there. Plan section 6 has the row-by-row status.

## Try it

From `editor/`, on the TypeScript example project (or any project of your own):

```
./scripts/code.sh extensions/mentor/tools/fixtures/shop
```

1. Open a file and press **Cmd+L**: Ask opens on the right. Ask "walk me through how login works": the walkthrough runs in the code.
2. **Show me the map** in Ask: the codebase as areas, colored as you learn it.
3. Change a file, then **Explain my last change**: a change tour with reasoning cards.
4. **Check my change before a pull request**: 3 to 5 questions, then a reviewer note.
5. Switch Ask to **Build** and ask for a small feature: Claude asks how you'd do it, shows a plan, writes only after **Approve and Write** (and only the files the plan names), then offers a tour of what it wrote.

## What is built

| Product doc | Where |
|---|---|
| Chat: Ask panel | [features/ask.md](features/ask.md) |
| Building: VibeWise checkpoint cards | [features/ask.md](features/ask.md) |
| Walkthroughs: codebase tour, change tour, trace; step bar, spotlight, callout, trail, arrow, inline question, between-line panel, highlight, inline values (Python, via a replay) | [features/walkthroughs.md](features/walkthroughs.md) |
| Reasoning card on any changed lines | [features/walkthroughs.md](features/walkthroughs.md) |
| Hidden-code exercise | [features/walkthroughs.md](features/walkthroughs.md) |
| Familiarity map and colors | [features/map.md](features/map.md) |
| Proof of understanding: understanding check, reviewer note | [features/understanding-check.md](features/understanding-check.md) |

Everything from the overnight build stays: test replay with predict-before-reveal is the Python "inline values" part of a trace.

## How it was checked

- `extensions/mentor/test.sh`: pytest, 42 unit tests, the questions snapshot, and the in-editor smoke test. That test now drives tours, trace, change tour, the check and its note, chat walkthroughs, Build approval, the exercise and the map against a fake Claude Code (`tools/fake-claude`), offline and the same every run.
- Real app with real Claude (Opus via the user's login), driven over CDP, on the TypeScript fixture: a tour, a trace, a change tour, a check answered and finished, a chat walkthrough, a Build session that wrote code and then toured it, the exercise, the map. Bugs found this way were fixed in the same commits: macOS `/tmp` links hid changes, a resumed Ask session kept acting in Ask mode after switching to Build, Claude said it couldn't edit instead of writing the checkpoint, and question stops lost their card.
- Two reviews: Codex (security, races) found 7 issues; Fable (design, honesty, junior UX) found 15. All are fixed or answered in the commits named after them.

**Packaged app:** `VSCode-darwin-arm64/Code Mentor.app`, built from `9443e255`, passes `tools/release-check.sh`: build, contents, the smoke test (with the fake Claude), first run, the real-UI check, and the first window on a fresh profile.

## Honest limits

- Nobody but me has used it. The junior sessions (`junior-sessions.md`) are still the real test.
- AI reads of free-text answers are opinions (decision 007); the reviewer sees the words.
- Ask runs on Claude Code only, not Codex. Claude can't run commands, so Build never runs tests.
- Windows and Linux are untested; `claude.cmd` is used on Windows but never tried.
- Tour quality depends on the model; stops that don't match the code are dropped, never shown wrong.
