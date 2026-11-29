#!/usr/bin/env bash
# Makes docs/evidence/demo.mp4: a prediction session on the calculator sample, in the packaged app if MENTOR_APP is set.
set -u
cd "$(dirname "$0")/../../.."
eval "$(fnm env)"; fnm use 24.22.1 >/dev/null
E=$PWD/extensions/mentor; T=/tmp/cmdemo; pkill -9 -f "user-data-dir=$T"; rm -rf $T; mkdir -p $T/ud/User; cp -R "$E/sample" $T/sample
printf '{"mentor.pythonPath": "%s", "mentor.questionsPerSession": 5, "workbench.startupEditor": "none", "window.zoomLevel": 1}' "$E/.venv/bin/python" > $T/ud/User/settings.json
if [ -n "${MENTOR_APP:-}" ]; then CODE=("$MENTOR_APP/Contents/MacOS/Code Mentor"); else CODE=(./scripts/code.sh); fi
"${CODE[@]}" --user-data-dir=$T/ud --extensions-dir=$T/ed --disable-workspace-trust --remote-debugging-port=9340 $T/sample > $T/log.txt 2>&1 &
sleep 3
node "$E/tools/demo-video.mjs" 9340 $T/frames
pkill -f "user-data-dir=$T"; sleep 2; pkill -9 -f "user-data-dir=$T"
OUT=${1:-$PWD/../docs/evidence/2026-11-30/demo.mp4}
ffmpeg -y -loglevel error -framerate 5 -i $T/frames/frame%04d.jpg -vf "scale=1440:-2,format=yuv420p" -c:v libx264 -crf 28 "$OUT" && ls -la "$OUT"
