I found six concrete portability problems:

1. **Windows paths in pytest terminal links** — [trace.ts](../../../editor/extensions/mentor/src/trace.ts:480)  
   The file-path pattern allows slashes and backslashes but not `:`. For output like `C:\work\tests\test_x.py::test_y`, the match drops `C:`, so the link handler can’t resolve the test file. **Fix:** allow a drive prefix, such as `(?:[A-Za-z]:)?`, and include its colon in the match.

2. **Path comparisons are case-sensitive on Windows** — [extension.ts](../../../editor/extensions/mentor/src/extension.ts:508), [trace.ts](../../../editor/extensions/mentor/src/trace.ts:444)  
   The edit watcher and replay matching compare absolute paths with `===`. Windows paths can refer to the same file with different casing, so an edit may not offer “Record Again,” and replay may fail to find the same step. **Fix:** compare `path.resolve`d paths with `toLowerCase()` on Windows, or use a shared platform-aware path key.

3. **Venv search uses a case-sensitive workspace-prefix check** — [recorder.ts](../../../editor/extensions/mentor/src/recorder.ts:94)  
   If the test path and workspace path differ only in drive-letter or directory casing, `dir.startsWith(...)` stops the search before finding `.venv\Scripts\python.exe`. **Fix:** walk upward until `path.relative(workspaceRoot, dir)` is `..` or starts with `..${path.sep}`, using Windows-aware case handling.

4. **Windows Claude hook command quoting is shell-dependent** — [hookSettings.ts](../../../editor/extensions/mentor/src/hookSettings.ts:26), [agent.ts](../../../editor/extensions/mentor/src/agent.ts:28)  
   Wrapping the hook path in double quotes is not safe for every Windows shell. For example, PowerShell expands `$` inside double quotes; a valid user path containing `$` can be altered before Python receives it. **Fix:** construct the command for the shell Claude actually uses on Windows, escaping that shell’s metacharacters, or use a shell-independent hook invocation.

5. **The default shortcuts are awkward or unavailable on many layouts** — [package.json](../../../editor/extensions/mentor/package.json:193)  
   `Alt+]` and `Alt+[` depend on bracket keys that may require extra modifiers or be unavailable on non-US layouts. The advertised primary “next” shortcut may not work as described. **Fix:** add a layout-friendlier default or make the shortcut configurable; keep the panel buttons as an alternative.

6. **The test helpers hard-code macOS/Linux Python and venv paths** — [questions.ts](../../../editor/extensions/mentor/src/test/questions.ts:16), [smoke.ts](../../../editor/extensions/mentor/src/test/smoke.ts:163), [smoke.ts](../../../editor/extensions/mentor/src/test/smoke.ts:203)  
   The question snapshot helper defaults to `.venv/bin/python`; the smoke test invokes `python3` and creates a `.venv/bin/python` shell wrapper. These fail on Windows, where the venv uses `Scripts\python.exe` and the wrapper is POSIX shell syntax. **Fix:** select the interpreter and venv path by platform, and use a Windows-compatible test wrapper or skip that wrapper-based scenario there.

The `.venv`/`venv` discovery and setup code already selects `Scripts\python.exe` and uses `python` on Windows. I didn’t find a CRLF-specific break in `testSelectors`, `unrunLines`, or `nextCodeLine`: their trimming and indentation logic tolerates the trailing `\r`. I also didn’t find a concrete cross-platform failure in the agent-edit watcher.