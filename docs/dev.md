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

Then fix conflicts and run the checks in `plan.md`.

Commands for tests are added here as the steps that need them land.
