#!/usr/bin/env bash
# Usage: app.sh <project-folder> <script.json> [port]
# Opens a source build (or MENTOR_APP=<Code Mentor.app>) on a copy of the folder, as a git repo, and drives it with cdp.mjs.
# MENTOR_UI_CHANGE=<folder> copies that folder over the project after the first commit, as uncommitted changes.
# MENTOR_UI_DIR=<folder> instead of /tmp/cmui (to run beside ui-check.sh). MENTOR_UI_CONSENT=1 leaves the consent box on. From editor/. Captures only the editor window (over CDP).
set -u
cd "$(dirname "$0")/../../.."
eval "$(fnm env)"; fnm use 24.22.1 >/dev/null
E=$PWD/extensions/mentor; T=${MENTOR_UI_DIR:-/tmp/cmui}; PORT=${3:-9337}
SRC=$(cd "$1" && pwd); SCRIPT=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
pkill -9 -f "user-data-dir=$T/ud" 2>/dev/null; sleep 1
rm -rf $T/ud $T/ed; mkdir -p $T/ud/User $T/shots
NAME=${MENTOR_UI_NAME:-$(basename "$SRC")}
P=$T/$NAME; rm -rf "$P"; cp -R "$SRC" "$P"
rm -rf "$P/.mentor" "$P/.git"
( cd "$P" && git init -q && git add -A && git -c user.name=Sam -c user.email=sam@example.com commit -q -m "Start" )
if [ -n "${MENTOR_UI_CHANGE:-}" ]; then cp -R "$MENTOR_UI_CHANGE"/. "$P"/; fi
printf '{"mentor.pythonPath": "%s", "mentor.ai.confirmBeforeSending": %s, "workbench.startupEditor": "none", "window.dialogStyle": "custom", "terminal.integrated.gpuAcceleration": "off", "window.newWindowDimensions": "default"}' "$E/.venv/bin/python" "${MENTOR_UI_CONSENT:+true}${MENTOR_UI_CONSENT:-false}" > $T/ud/User/settings.json
# In the background: the window never takes focus from what you're doing
"$E/tools/launch.sh" $T/log.txt --user-data-dir=$T/ud --extensions-dir=$T/ed --disable-workspace-trust --remote-debugging-port=$PORT "$P"
sleep 3
node "$E/tools/cdp.mjs" $PORT "$SCRIPT" 2>&1 | grep -v Warning
if [ -z "${MENTOR_UI_KEEP:-}" ]; then pkill -f "user-data-dir=$T/ud"; sleep 2; pkill -9 -f "user-data-dir=$T/ud" 2>/dev/null; fi
true
