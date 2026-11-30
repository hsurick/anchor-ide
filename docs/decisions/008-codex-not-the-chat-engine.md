# 008 Codex stays a helper, not the chat's engine

2026-12-01. Checked on codex-cli 0.163.0, for "Codex as the chat's engine" (the last open item in ask.md).

**What the chat promises today, with Claude Code:**

- Ask can read, never write.
- Build writes only after Approve and Write, and only to the files the approved plan names. Claude Code itself refuses any other file (`Edit(file)` allow rules).
- It never runs a command or uses the web: Bash and web tools are disallowed every turn. Tests run only when the person clicks Run, and the editor runs them, not Claude.
- No project settings, hooks or MCP servers load (`--setting-sources ''`, `--strict-mcp-config`).

**What Codex can do:**

- Sandboxes are `read-only`, `workspace-write` or full access. `workspace-write` opens the whole folder: there is no way to allow only the plan's files.
- Codex reads code by running shell commands. Commands can't be switched off, only sandboxed.
- `read-only` stops writes and network, but a command can still read outside the project, and what it reads goes to the model.

**Decision:** keep Claude Code as the only chat engine. Codex stays where it is: the one-shot helpers (hints, explanations, tours) in `ai.ts`, which run in an empty temp folder with no tools.

**Revisit** if Codex gets per-path write rules and a mode with no command tool. A port would also need: its `--json` event stream mapped to `chatParse.ts`, `codex exec resume` for sessions, and the show_diagram server passed through `-c mcp_servers`.
