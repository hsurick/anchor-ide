"""Claude Code PostToolUse hook: note which file the agent just edited, so the editor can offer a session.

Claude Code sends the tool call as JSON on stdin. This appends one line to .mentor/agent-edits.jsonl in the project.
It must never fail the agent's edit, so every error is swallowed and it always exits 0.
"""
import json
import os
import sys
import time

try:
    event = json.load(sys.stdin)
    tool_input = event.get("tool_input") or {}
    edited = tool_input.get("file_path") or tool_input.get("notebook_path")
    project = os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd") or os.getcwd()
    if edited:
        folder = os.path.join(project, ".mentor")
        if os.path.islink(folder):
            raise RuntimeError(".mentor is a link to somewhere else")  # never write outside the project
        os.makedirs(folder, exist_ok=True)
        ignore = os.path.join(folder, ".gitignore")
        if not os.path.exists(ignore):
            with open(ignore, "w") as f:
                f.write("# Code Mentor files stay on this machine unless you choose to share them.\n*\n")
        else:
            with open(ignore) as f:
                rules = f.read().split("\n")
            if "*" not in rules and "agent-edits.jsonl" not in rules:
                with open(ignore, "a") as f:
                    f.write("\nagent-edits.jsonl\n")
        # The session id lets the editor ask that session why it made the change, instead of guessing
        line = {"file": os.path.abspath(os.path.join(project, edited)), "tool": event.get("tool_name", ""), "time": time.time(), "session": str(event.get("session_id") or "")}
        with open(os.path.join(folder, "agent-edits.jsonl"), "a") as f:
            f.write(json.dumps(line) + "\n")
except Exception:
    pass
sys.exit(0)
