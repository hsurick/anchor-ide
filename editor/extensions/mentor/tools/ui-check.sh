#!/usr/bin/env bash
# Usage: ui-check.sh [script.json]  (default ui-check.json; terminal-check.json clicks a test name in pytest output)
# Drives the real UI of a source build over CDP: Cmd+P to open test_calc.py, click "Replay with Mentor",
# Alt+] to a question, answer in the top box, click the panel's Next button, answer in the panel's box.
# Prints what the status bar said at each point and saves /tmp/cmui/ui-check.png. From editor/:
#   extensions/mentor/tools/ui-check.sh
# Panel clicks use coordinates, so they assume the default window size on a Retina screen.
set -u
ARG="${1:+$(cd "$(dirname "$1")" && pwd)/$(basename "$1")}"
cd "$(dirname "$0")/../../.."
eval "$(fnm env)"; fnm use 24.22.1 >/dev/null
E=$PWD/extensions/mentor; T=/tmp/cmui
pkill -9 -f "user-data-dir=$T"; sleep 1; rm -rf $T; mkdir -p $T/ud/User; cp -R "$E/sample" $T/sample
printf '{"mentor.pythonPath": "%s", "mentor.questionsPerSession": 3, "workbench.startupEditor": "none", "terminal.integrated.gpuAcceleration": "off"}' "${MENTOR_UI_PYTHON:-$E/.venv/bin/python}" > $T/ud/User/settings.json
SCRIPT="${ARG:-$E/tools/ui-check.json}"; sed "s#EXTENSION#$E#g" "$SCRIPT" > $T/script.json
# MENTOR_APP=<Code Mentor.app> drives the packaged app instead of the source build
if [ -n "${MENTOR_APP:-}" ]; then CODE=("$MENTOR_APP/Contents/MacOS/Code Mentor"); else CODE=(./scripts/code.sh); fi
"${CODE[@]}" --user-data-dir=$T/ud --extensions-dir=$T/ed --disable-workspace-trust --remote-debugging-port=9337 $T/sample > $T/log.txt 2>&1 &
sleep 3
node "$E/tools/cdp.mjs" 9337 $T/script.json 2>&1 | grep -v Warning
pkill -f "user-data-dir=$T"; sleep 2; pkill -9 -f "user-data-dir=$T"; true
