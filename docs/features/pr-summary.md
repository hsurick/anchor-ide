# Pull request summary

**What the user sees:** when a session with predictions stops, the message offers **Copy for Pull Request**. The commands **Anchor: Copy Replay Summary for Pull Request** and **Anchor: Post Replay Summary to Pull Request** (a replay's predictions; the understanding check's **Reviewer Note** is separate, see understanding-check.md) pick a saved session (newest first). Copy puts Markdown on the clipboard; Post shows the exact text and asks first (every value in it becomes public), then comments on the current branch's pull request with the GitHub CLI (`gh`), under the person's own account, and offers to open it.

The summary says which test, commit, date and person; "Predicted 4 of 5 correctly before seeing them, with editor AI suggestions switched off. Answers were checked against a recording of the test run, not by AI."; a note when it was a later attempt, the person had already watched the run, or used AI hints, explanations or a tour; a table of each question (line, value, prediction, actual, ✅/❌); and short fingerprints of the code checked.

**How to check:** `extensions/mentor/test.sh` copies the sample session's summary and checks the score line, a table row and the clipboard. Posting isn't covered: it would really post.

**Where the code is:** `recordMarkdown` in `editor/extensions/mentor/src/record.ts`; `src/share.ts`.
