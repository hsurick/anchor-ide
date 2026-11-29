## Findings

1. **High — Hook setup can write to global Claude settings through a project symlink**  
   [agent.ts](../../../editor/extensions/mentor/src/agent.ts:22), [agent.ts](../../../editor/extensions/mentor/src/agent.ts:41)  
   A cloned repo can contain `.claude` as a symlink to the user’s `~/.claude` directory. If the junior accepts “Add Hook,” Mentor follows the symlink and modifies `settings.local.json` outside the project. The prompt describes this as project-local settings.  
   **Fix:** Resolve and verify the destination stays inside the workspace; reject symlinked `.claude` or settings paths before reading or writing.

2. **Medium — Hook command construction permits shell injection from a quoted extension path**  
   [agent.ts](../../../editor/extensions/mentor/src/agent.ts:24)  
   The hook command wraps the extension script path in double quotes without escaping it. If the editor is installed under a Unix path containing a quote and shell metacharacters, Claude’s hook shell can interpret the remainder as a command.  
   **Fix:** Shell-escape the path for the hook’s execution platform, or invoke a fixed wrapper that safely resolves the script path.

3. **Medium — Record writes follow a hostile `.mentor` symlink outside the project**  
   [record.ts](../../../editor/extensions/mentor/src/record.ts:47), [record.ts](../../../editor/extensions/mentor/src/record.ts:77)  
   A cloned repo can make `.mentor` a symlink to a directory elsewhere. After a replay prediction, Mentor creates `records`, writes `.gitignore`, and saves the record at that external location without checking the resolved path.  
   **Fix:** Reject symlinked `.mentor`/`records` directories and verify the resolved write destination remains under the workspace root.

4. **Medium — Recorded runtime values can carry secrets into shareable summaries**  
   [extension.ts](../../../editor/extensions/mentor/src/extension.ts:320), [record.ts](../../../editor/extensions/mentor/src/record.ts:129)  
   If a test puts a credential from the environment into a generically named variable and Mentor asks about it, the actual value is saved in the record. `recordMarkdown` includes predicted and actual values; posting requires confirmation, but the confirmation does not show the summary contents.  
   **Fix:** Show a preview of the exact summary before posting and let the user remove values; avoid persisting answers flagged as sensitive where detectable.

## Reviewed and skipped

The panel uses `textContent` for dynamic values and has a restrictive CSP with a nonce. The `spawn`/`execFile` calls pass argument arrays rather than shell command strings; the `gh` post sends its body on stdin. I did not find a concrete injection issue in those argument paths.