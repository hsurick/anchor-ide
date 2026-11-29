# Pull request summary

**What the user sees:** when a session with predictions stops, the message offers **Copy for Pull Request**. The commands **Mentor: Copy Session Summary for Pull Request** and **Mentor: Post Session Summary to Pull Request** pick a saved session (newest first). Copy puts Markdown on the clipboard; Post asks first, then comments on the current branch's pull request with the GitHub CLI (`gh`), under the person's own account, and offers to open it.

The summary says which test, commit, date and person; "Predicted 4 of 5 values correctly before seeing them, with editor AI switched off. Answers were checked against a recording of the test run, not by AI."; a table of each question (line, value, prediction, actual, ✅/❌); and short fingerprints of the code checked.

**How to check:** `extensions/mentor/test.sh` copies the sample session's summary and checks the score line, a table row and the clipboard. Posting isn't covered: it would really post.

**Where the code is:** `recordMarkdown` in `editor/extensions/mentor/src/record.ts`; `src/share.ts`.
