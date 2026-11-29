# Saved records

**What the user sees:** after each prediction, the session is saved to `.mentor/records/<time>-<test>.json` in the project. Stopping a session says how many were right and offers "Show Record".

A record holds the attempt number (the first session on this test by this person is 1), whether the person had already watched this run without questions (a replay with questions off, or record-again), how many AI hints, explanations and tours they used, the test's name, the time, the git commit and `user.name`, how many steps were recorded, whether the test failed, a sha256 of every recorded file (so a record can be matched to the code it was about), and every answer: the line, the value asked about, the prediction, the real value, right, wrong or skipped. Answers are checked against the recording, never by AI.

**Private by default:** the first record writes `.mentor/records/.gitignore` containing `*`, so records aren't committed by accident. Someone who wants to share them deletes that file or attaches a record.

**How to check:** `extensions/mentor/test.sh` answers a whole session and compares the saved file with the session.

**Where the code is:** `editor/extensions/mentor/src/record.ts`; saved from `ask()` in `src/extension.ts`.

**Safety:** if `.mentor` or `.mentor/records` is a link to somewhere else (a hostile clone could do that), records are not saved and the error says why.

**Known gap:** the record is a plain file and can be edited by hand. Code fingerprints are taken right after the run, so an edit made during a long run is fingerprinted as edited.
