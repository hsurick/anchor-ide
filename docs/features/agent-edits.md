# After an agent edits code

**What the user sees:**
- Run **Mentor: Offer a Replay After Claude Code Edits** once per project. It asks first, then adds a hook to `.claude/settings.local.json` (personal, not committed).
- From then on, a couple of seconds after Claude Code stops editing Python files: "Claude Code edited calc.py. Replay a test to check you understand the change?" **Replay a Test** finds tests that use the file (the tests in it, or test files that mention its module name) and records one. It never interrupts a session in progress.
- **Mentor: Replay a Test That Uses This File** does the same by hand, from the editor or Explorer right-click menu.

**AI off during checks:** while a session has predictions, the editor's inline AI suggestions and AI chat are switched off (user settings), then switched back when the session stops. If the window closes mid-check, they're restored on the next start. The record says whether it worked (`aiSuggestionsOff`): a workspace setting that keeps AI on makes it false. Setting: `mentor.aiOffDuringChecks`.

**How to check:** checked by hand on 2026-11-30 with real Claude Code: in a temp project with the hook entry, `claude -p` made one edit with its Edit tool and the hook wrote the line to `.mentor/agent-edits.jsonl` and created `.mentor/.gitignore`. Automated: `extensions/mentor/test.sh`: the recorder tests run the hook on good and bad input; the smoke test runs the hook, waits for the add-on to notice, starts a session for the file, and checks the AI settings during and after predictions.

**Where the code is:** `editor/extensions/mentor/tracer/agent_edit_hook.py`, `src/agent.ts`, and AI-off in `src/extension.ts`.

**Safety:** a cloned project can't redirect the hook or the edit log elsewhere: a `.claude` folder, settings file or `.mentor` folder that is a link is refused, and the hook's path is shell-quoted.

**Known gaps:** only Claude Code (Codex has no edit hooks). AI-off changes user settings only: a workspace setting wins, and it can't stop an agent in a terminal. The hook setup's confirmation dialog isn't covered by the smoke test (test mode refuses dialogs).
