#!/usr/bin/env bash
# Opens the editor for a check without taking focus from what you're doing (macOS: `open -g`, and
# CODE_MENTOR_NO_FOCUS=1 makes its windows show inactive). The source build, or MENTOR_APP=<Code Mentor.app>.
# Usage, from editor/: extensions/mentor/tools/launch.sh <log file> [--wait] <editor arguments...>
# --wait returns when the editor quits. Output goes to <log file>, errors to <log file>.err. `open` starts apps without this shell's environment, so MENTOR_*, FAKE_CLAUDE*
# and PATH are passed on explicitly.
set -u
LOG=$1; shift
WAIT=; if [ "${1:-}" = --wait ]; then WAIT=1; shift; fi
: > "$LOG"; : > "$LOG.err"
# A packaged app starts from its own binary: it shares a bundle id with the source build, and `open -a <path>` was seen
# starting the source build instead (its windows still never take focus: CODE_MENTOR_NO_FOCUS)
if [[ "$OSTYPE" != darwin* ]] || [ -n "${MENTOR_APP:-}" ]; then
	if [[ "$OSTYPE" == darwin* ]]; then CMD=("$MENTOR_APP/Contents/MacOS/$(basename "$MENTOR_APP" .app)"); elif [ -n "${MENTOR_APP:-}" ]; then CMD=("$MENTOR_APP"); else CMD=(./scripts/code.sh); fi
	if [ -n "$WAIT" ]; then CODE_MENTOR_NO_FOCUS=1 "${CMD[@]}" "$@" >> "$LOG" 2>&1; else CODE_MENTOR_NO_FOCUS=1 "${CMD[@]}" "$@" >> "$LOG" 2>&1 & fi
	exit 0
fi
ENVS=(--env CODE_MENTOR_NO_FOCUS=1 --env "PATH=$PATH" --env "HOME=$HOME")
# Ours, plus what Claude Code needs online (its login, proxies, certificates)
for v in $(compgen -e | grep -E '^(MENTOR_|FAKE_CLAUDE|ANTHROPIC_|CLAUDE_|HTTPS?_PROXY$|NO_PROXY$|https?_proxy$|no_proxy$|NODE_EXTRA_CA_CERTS$|SSL_CERT_FILE$)'); do ENVS+=(--env "$v=${!v}"); done
# The source build and the packaged app share a bundle id, and `open -a` starts whichever macOS prefers: register only the source build
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
DEV_APP="$PWD/.build/electron/$(node -p "require('./product.json').nameLong").app"; PACKAGED_APP="$PWD/../VSCode-darwin-arm64/$(node -p "require('./product.json').nameLong").app"
# As scripts/code.sh does
[ -n "${VSCODE_SKIP_PRELAUNCH:-}" ] || node build/lib/preLaunch.ts >> "$LOG" 2>&1
[ -d "$PACKAGED_APP" ] && "$LSREGISTER" -u "$PACKAGED_APP" 2>/dev/null; "$LSREGISTER" -f "$DEV_APP"
DISABLE="--disable-extension=vscode.vscode-api-tests"; [[ "$*" == *--extensionTestsPath* ]] && DISABLE=""
open -g -n ${WAIT:+-W} -a "$DEV_APP" "${ENVS[@]}" \
	--env NODE_ENV=development --env VSCODE_DEV=1 --env VSCODE_CLI=1 --env ELECTRON_ENABLE_STACK_DUMPING=1 --env ELECTRON_ENABLE_LOGGING=1 \
	--stdout "$LOG" --stderr "$LOG.err" --args "$PWD" $DISABLE --disable-extension=GitHub.copilot-chat "$@"
