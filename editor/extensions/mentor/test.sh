#!/usr/bin/env bash
# Runs the add-on's tests: the recorder's (pytest) and the smoke test inside a real editor window.
# Usage, from editor/: extensions/mentor/test.sh   (MENTOR_SMOKE_ONLINE=1 also calls your AI tool)
set -euo pipefail
cd "$(dirname "$0")/../.."
E=$PWD/extensions/mentor
if [ -d "$E/tracer" ]; then "$E/.venv/bin/python" -m pytest -q "$E/tracer"; fi
out=$(pnpm exec gulp compile-extension:mentor 2>&1) || { echo "$out" | grep -E "error|Error" | head -20; echo "compile FAILED"; exit 1; }
node --test "$E/out/test/"*.test.js
# Short paths: a long --user-data-dir fails with a socket error
T=$PWD/.build/mt; rm -rf "$T"
SAMPLE=$T/sample; mkdir -p "$T"; cp -R "$E/sample" "$SAMPLE" 2>/dev/null || mkdir -p "$SAMPLE"
./scripts/code.sh --extensionDevelopmentPath="$E" --extensionTestsPath="$E/out/test/smoke.js" \
	--user-data-dir="$T/ud" --extensions-dir="$T/ed" --disable-workspace-trust "$SAMPLE" "$@" > "$T/log.txt" 2>&1 || { grep -A30 -E "AssertionError|Error:" "$T/log.txt" | grep -v "^\[" | head -60; echo "smoke test FAILED, full log: $T/log.txt"; exit 1; }
echo "smoke test passed"
