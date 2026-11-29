# Past sessions

**What the user sees:** between replays, the Mentor panel shows how it has gone in this folder ("3 sessions, 11 of 15 predictions right.") and the latest six sessions with their scores; clicking one replays that test again as a new attempt. Each attempt shifts which questions are picked, so a second try asks different ones when the run has enough. **All Sessions** (or **Mentor: Show Past Sessions**) opens a report: totals by person, then every session with its score, skips, whether editor AI was off, and the commit.

Records are private files in `.mentor/records`; totals per person only include teammates who chose to share their records.

**How to check:** `extensions/mentor/test.sh` checks the idle panel after the sample session.

**Where the code is:** `totals` and `historyMarkdown` in `editor/extensions/mentor/src/record.ts`; `showHistory`, `replayRecord` and the idle part of `updatePanel` in `src/extension.ts`.
