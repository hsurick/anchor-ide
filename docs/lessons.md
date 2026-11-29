# Lessons from the first build

The first attempt (Nov 10–16, 2026) built 17 features on VS Code 1.146.0 in a few large commits. We restarted the history to build in small steps. This file keeps what that attempt taught us. The old code stays at `~/dev/ide-old/editor` (branch `code-mentor`) for reference.

## Process

- **Too wide, too early.** 17 features "built", none tried by a person. The core bet (predict before reveal) was never tested with a junior. Test the core loop before adding anything.
- **Big commits hide what changed.** The first commit was 1,400 lines across 19 files. One step per commit, each with a check.
- **Status in three docs drifted.** Feature tables, milestone IDs and capability IDs overlapped. Status lives only in `plan.md` now.
- **Two repos was a mistake.** Docs and code were versioned separately and the code was never pushed. One repo now.

## VS Code fork

Paths below are inside `editor/`.

- **Touch upstream as little as possible.** Every changed upstream line is a possible conflict in each monthly merge. Exclude or hide; don't delete.
- **Everything we changed upstream** (all we need to redo):
  - `product.json`: names, `applicationName`, data folders, `darwinBundleIdentifier`, `urlProtocol`, and `extensionsGallery` pointing to Open VSX (`https://open-vsx.org/vscode/gallery`, item and resource URL templates).
  - `resources/darwin/code.icns`: icon.
  - `build/gulpfile.extensions.ts`: one line to compile `extensions/mentor/tsconfig.json`.
  - `build/gulpfile.vscode.ts`: drop `compileCopilotExtensionBuildTask` and `prepareCopilotRipgrepShimTask` so Copilot isn't packaged.
  - `scripts/code.sh`: `--disable-extension=GitHub.copilot-chat` when running from source.
  - `src/vs/workbench/workbench.common.main.ts`: one import for `contrib/mentor`. The contrib itself is `src/vs/workbench/contrib/mentor/browser/` (one TS file, one CSS file).
  - In the add-on, the default setting `"chat.disableAIFeatures": true` hides built-in AI.
  - `src/vs/workbench/browser/workbench.contribution.ts`: `workbench.secondarySideBar.defaultVisibility` defaults to `hidden` (added 2026-11-30).
  - `src/vs/workbench/contrib/chat/browser/chat.shared.contribution.ts`: `chat.disableAIFeatures` defaults to `true` (added 2026-11-30). Without it, a fresh profile's first window opens with a "Sign in to use GitHub Copilot" onboarding modal, decided before the add-on's default arrives. The add-on's `chat.disableAIFeatures` default arrives after a fresh profile's first window has already opened the Chat side bar.
- **What needs the core:** blocks between lines (view zones) and arrows over code. The add-on can't do either. We exposed two internal commands, `_mentor.setVisuals` and `_mentor.clearVisuals`; in plain VS Code they don't exist and the add-on carries on without visuals. That keeps the add-on-only fallback alive.
- **Microsoft's store and Pylance are not allowed** in forks. Use Open VSX; offer the open-source Python add-on and basedpyright.

## Build and tooling

- Node **24.22.1** exactly (through `fnm`), pnpm 12.16.0, Python 3.12 through `uv`. VS Code refuses other Node majors.
- **No `node_modules` above the VS Code folder** (now: not at our repo root either). The build finds stray VS Code types and fails with hundreds of errors.
- Fast loop: `pnpm exec gulp compile-extension:mentor` for the add-on; `pnpm run build-fast --client-only` (about 4 s) and `pnpm run typecheck-client` for core code.
- Mac app: `pnpm run gulp vscode-darwin-arm64`, about 3 minutes, 1.2 GB. Unsigned apps open only on the Mac that built them.
- Smoke test: run with `--extensionTestsPath`, a fresh `--user-data-dir` and `--extensions-dir`, and `--disable-workspace-trust`. **Keep `--user-data-dir` short**; long paths fail with a socket error.

## Recorder (Python)

- `sys.settrace` works on every Python but is slow. `sys.monitoring` (3.12+) is the fallback if speed fails the 10x target. Speed was never measured.
- Record project code only. Skip libraries and the recorder itself. Skip module and class bodies (code objects without the `CO_OPTIMIZED` flag), or importing a class shows up as steps.
- Values on a `line` step are the values **before** the line runs, like a debugger.
- Guard `repr()`: user objects can have broken `__repr__`. Cap repr length (120 chars) and total steps (20,000).
- Run in the **user's** Python, not ours. Find `.venv` or `venv` in the project, else use the `mentor.pythonPath` setting.

## AI

- Call the user's own `claude` or `codex` CLI so login and billing are theirs and we hold no keys. Run it in an empty temp folder with tools, MCP, settings and CLAUDE.md all switched off, so it sees only our prompt. Time out after 2 minutes.
  - Claude: `claude -p --tools '' --no-session-persistence --strict-mcp-config --setting-sources '' --output-format text --model sonnet`
  - Codex: `codex exec --skip-git-repo-check --ephemeral -s read-only -o answer.txt -`. Its default model failed with a ChatGPT login; set a model explicitly.
- AI explains; it never grades. Predictions are checked against the recording.

## Agent-edit trigger

- File watching can't tell an agent edit from a human one. A Claude Code `PostToolUse` hook that appends the edited path to `.mentor/agent-edits.jsonl` works. The hook must swallow every error so it never fails the agent's edit.

## Testing (learned 2026-11-30)

- **Settings and `globalState` read back old values for a moment after a write** in the extension host. Code that writes then reads (AI off, then on, then off again) must keep its own copy in memory. Tests that check a setting right after a command should wait briefly.
- **Don't point `HOME` elsewhere for the packaged app.** macOS then shows a keychain dialog that blocks the whole app, and CDP stops answering. Test file copies into a fake home inside the extension host instead (`process.env.HOME`).
- **`build-fast --client-only` can skip changed files** after a `git checkout` of a file; add `--force`. The Mac build (`gulp vscode-darwin-arm64`) bundles from source and doesn't need it.
- **`gulp compile-extension:mentor` prints errors on stderr** and still emits JavaScript, so a test can pass on code that doesn't compile. `test.sh` checks the exit code.
- **Driving the real UI:** launch with `--remote-debugging-port`, then send `Input.dispatchKeyEvent` / `Input.dispatchMouseEvent` / `Input.insertText` over CDP. Coordinates are CSS pixels (half the screenshot's on a Retina screen). Elements in the workbench can be found with `Runtime.evaluate`; the Mentor panel is a webview, so click it by coordinates.
- **One profile, one window:** two launches with the same `--user-data-dir` join one app; kill leftovers (`pkill -f "user-data-dir=…"`) before the next run.
- **The fixed upstream lines need the core default,** not an add-on `configurationDefaults`: those arrive after the first window has laid out.

## Known gaps we left

- "AI off during a check" changes user settings and restores them; a project setting can override it, and it can't stop an agent in the terminal.
- The saved record is a plain file and can be edited by hand.
- Secret hiding is by variable name only.
- Never tested by a person: the offer click after an agent edit, the Python add-on install, PR posting, clicking a terminal test link.
