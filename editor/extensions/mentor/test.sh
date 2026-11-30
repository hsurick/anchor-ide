#!/usr/bin/env bash
# Runs the add-on's tests: the recorder's (pytest) and the smoke test inside a real editor window.
# Usage, from editor/: extensions/mentor/test.sh   (MENTOR_SMOKE_ONLINE=1 also calls your AI tool; MENTOR_APP=... tests a packaged app)
set -euo pipefail
cd "$(dirname "$0")/../.."
E=$PWD/extensions/mentor
if [ -d "$E/tracer" ]; then "$E/.venv/bin/python" -m pytest -q "$E/tracer"; fi
out=$(pnpm exec gulp compile-extension:mentor 2>&1) || { echo "$out" | grep -E "error|Error" | head -20; echo "compile FAILED"; exit 1; }
node --test "$E/out/test/"*.test.js
node "$E/out/test/questions.js"  # the questions picked on test-projects/, against a snapshot
# Short paths: a long --user-data-dir fails with a socket error
T=$PWD/.build/mt; rm -rf "$T"
# MENTOR_APP=<path to Code Mentor.app> runs the smoke test in a packaged app instead of the source build
# (and tests the add-on inside the app, not this source folder: only the test scripts come from here)
ADDON=$E
if [ -n "${MENTOR_APP:-}" ]; then ADDON="$MENTOR_APP/Contents/Resources/app/extensions/mentor"; export MENTOR_SMOKE_PYTHON="$E/.venv/bin/python"; fi
export MENTOR_SMOKE_USER_DATA="$T/ud"
# Offline, Claude Code is a fake that gives canned answers (tools/fake-claude); MENTOR_SMOKE_ONLINE uses the real one
if [ -z "${MENTOR_SMOKE_ONLINE:-}" ]; then export MENTOR_CLAUDE_COMMAND="$E/tools/fake-claude/claude" MENTOR_FAKE_CLAUDE=1 FAKE_CLAUDE_LOG="$T/fake-claude.log"; fi
SAMPLE=$T/sample; mkdir -p "$T"; cp -R "$E/sample" "$SAMPLE" 2>/dev/null || mkdir -p "$SAMPLE"
# In the background: the window never takes focus from what you're doing (tools/launch.sh)
# A marker only this run writes (an editor left over from a stopped run can't pass it), and a 15-minute limit
pkill -f "user-data-dir=$T/ud" 2>/dev/null || true
export MENTOR_TEST_DONE="$T/passed-$$-$RANDOM"
( sleep 900; pkill -f "user-data-dir=$T/ud" ) & WATCHDOG=$!
"$E/tools/launch.sh" "$T/log.txt" --wait --extensionDevelopmentPath="$ADDON" --extensionTestsPath="$E/out/test/smoke.js" \
	--user-data-dir="$T/ud" --extensions-dir="$T/ed" --disable-workspace-trust "$SAMPLE" "$@"
kill $WATCHDOG 2>/dev/null || true
[ -f "$MENTOR_TEST_DONE" ] || { grep -h -A30 -E "AssertionError|Error:" "$T/log.txt" "$T/log.txt.err" | grep -v "^\[" | head -60; echo "smoke test FAILED, full log: $T/log.txt"; exit 1; }
echo "smoke test passed"
