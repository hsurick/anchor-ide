#!/usr/bin/env bash
# Builds the Mac app and checks it the way Rick will use it. From editor/: extensions/mentor/tools/release-check.sh
# About 10 minutes. Needs the network (pip in the first-run check). Prints one line per check, then a summary.
set -u
cd "$(dirname "$0")/../../.."
eval "$(fnm env)"; fnm use 24.22.1 >/dev/null
E=$PWD/extensions/mentor; APP="$PWD/../VSCode-darwin-arm64/Code Mentor.app"; OUT=/tmp/cm-release; rm -rf $OUT; mkdir -p $OUT
results=()
check() { if "$@"; then results+=("ok    $NAME"); else results+=("FAIL  $NAME"); fi; }

NAME="build ($(git -C .. log --oneline -1 | cut -c1-60))"
check bash -c "pnpm run gulp vscode-darwin-arm64 > $OUT/build.log 2>&1"

NAME="packaged add-on has no test projects or tools"
check bash -c "A='$APP/Contents/Resources/app/extensions/mentor'; test -d \"\$A/sample\" && test ! -e \"\$A/test-projects\" && test ! -e \"\$A/tools\" && test ! -e \"\$A/.venv\""

NAME="packaged add-on has Ask, walkthroughs, the map and diagrams"
check bash -c "A='$APP/Contents/Resources/app/extensions/mentor'; for f in out/chat.js out/walkthrough.js out/produce.js out/map.js out/diagram.js out/diagramServer.js out/runCommand.js media/chat.js media/map.js media/map.css media/diagram.js media/diagram.css; do test -f \"\$A/\$f\" || exit 1; done"

NAME="smoke test in the packaged app"
check bash -c "MENTOR_APP='$APP' '$E/test.sh' > $OUT/smoke.log 2>&1"

NAME="first-run check (Set Up Python with the system python3, a full session)"
check bash -c "T=/tmp/cmfr; rm -rf \$T; mkdir -p \$T; cp -R '$E/sample' \$T/practice; MENTOR_APP='$APP' MENTOR_TEST_DONE=\$T/passed '$E/tools/launch.sh' $OUT/firstrun.log --wait --extensionDevelopmentPath='$APP/Contents/Resources/app/extensions/mentor' --extensionTestsPath='$E/out/test/firstrun.js' --user-data-dir=\$T/ud --extensions-dir=\$T/ed --disable-workspace-trust \$T/practice; test -f \$T/passed; r=\$?; rm -rf \$T; exit \$r"

NAME="real-UI check in the packaged app"
check bash -c "MENTOR_APP='$APP' '$E/tools/ui-check.sh' '$E/tools/arrival-check.json' > $OUT/ui.log 2>&1; grep -q '1 of 1 right' $OUT/ui.log"

NAME="first window on a fresh profile (screenshot: $OUT/first-window.png)"
check bash -c "T=/tmp/cmfw; rm -rf \$T; mkdir -p \$T; MENTOR_APP='$APP' '$E/tools/launch.sh' \$T/log.txt --user-data-dir=\$T/ud --extensions-dir=\$T/ed --remote-debugging-port=9339; sleep 3; node '$E/tools/cdp.mjs' 9339 '$E/tools/first-window.json' > $OUT/first-window.log 2>&1; pkill -f \"user-data-dir=\$T\"; sleep 2; pkill -9 -f \"user-data-dir=\$T\"; rm -rf \$T; grep -q 'no sign-in modal true' $OUT/first-window.log"

printf '%s\n' "${results[@]}" | tee $OUT/summary.txt
! printf '%s\n' "${results[@]}" | grep -q '^FAIL'
