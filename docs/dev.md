# Dev

The repo root holds `docs/` and `editor/`. VS Code is in `editor/`, so run every command below from there.

## Tools

Node 24.22.1 (through `fnm`), pnpm 12.16.0, Python 3.12 (through `uv`). Never create a `node_modules` folder at the repo root or above it: the build picks up stray VS Code types and fails.

```
cd editor
eval "$(fnm env)" && fnm use 24.22.1
pnpm install
```

## Run

```
./scripts/code.sh
```

## Build after changes

| Changed | Run |
|---|---|
| The add-on | `pnpm exec gulp compile-extension:mentor` |
| Core code | `pnpm run build-fast --client-only`, then `pnpm run typecheck-client` |
| Mac app | `pnpm run gulp vscode-darwin-arm64` (about 3 min) |

## Updating VS Code

From the repo root:

```
git fetch upstream <new tag>
git merge -X subtree=editor <new tag>
```

Then fix conflicts and run `extensions/mentor/test.sh` and `extensions/mentor/tools/release-check.sh`.

## Test

```
extensions/mentor/test.sh
```

Runs the recorder's tests, compiles the add-on, then opens a throwaway editor window in the background (`tools/launch.sh`: `open -g` plus `CODE_MENTOR_NO_FOCUS=1`, so it never takes focus from what you're doing) that runs `extensions/mentor/src/test/smoke.ts` against a copy of `extensions/mentor/sample` and closes (about 15 seconds). It prints `smoke test passed` on success. `MENTOR_SMOKE_ONLINE=1` also asks Claude for a hint, an explanation and a tour (uses your subscription). `MENTOR_APP="$PWD/../VSCode-darwin-arm64/Anchor IDE.app"` runs the smoke test in the packaged app after a Mac build. The recorder tests need the add-on's own Python: `uv venv --python 3.12 extensions/mentor/.venv && uv pip install --python extensions/mentor/.venv/bin/python pytest`.

## First-run check

What a new user does first, in the packaged app with nothing preset: Set Up Python with the system `python3`, then replay a test on the practice project and answer every prediction. About a minute; needs the network for pip. From `editor/`, after a Mac build:

```
A="$PWD/../VSCode-darwin-arm64/Anchor IDE.app"; T=/tmp/cmfr; rm -rf $T; mkdir -p $T; cp -R extensions/mentor/sample $T/practice
"$A/Contents/MacOS/Anchor IDE" --extensionDevelopmentPath="$A/Contents/Resources/app/extensions/mentor" --extensionTestsPath="$PWD/extensions/mentor/out/test/firstrun.js" --user-data-dir=$T/ud --extensions-dir=$T/ed --disable-workspace-trust $T/practice; echo $?
```

Exit code 0 means it passed.

## Real-UI check

`extensions/mentor/tools/ui-check.sh` drives a source build through its real UI over CDP (keys, clicks, typing): opens `test_calc.py` with Cmd+P, clicks the code lens, presses Alt+], answers in the prediction box, clicks the panel's Next button and answers in the panel's own box. It prints the status bar at each point and saves `/tmp/cmui/ui-check.png`. With `extensions/mentor/tools/terminal-check.json` as its argument it instead runs pytest in the terminal and Cmd+clicks the failing test's name; `arrival-check.json` types an answer as soon as a question appears; `no-pytest-check.json` (with `MENTOR_UI_PYTHON` set to a Python without pytest) checks the Set Up Python offer. The panel clicks use coordinates, so they assume the default window size on a Retina screen. It's a check to read, not a pass/fail test.

## Demo clip

`extensions/mentor/tools/demo-video.sh` (with `MENTOR_APP=…` for the packaged app) drives a prediction session on the calculator sample and writes an MP4 with `ffmpeg` (pass the output path as its argument). For the README's per-feature videos, see `tools/record.mjs` and `tools/feature-video.sh`.
