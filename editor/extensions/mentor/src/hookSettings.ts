/*---------------------------------------------------------------------------------------------
 *  Adding Code Mentor's hook to Claude Code settings, keeping everyone else's. No editor imports, so it can be unit tested.
 *--------------------------------------------------------------------------------------------*/

export interface HookEntry {
	matcher?: string;
	hooks?: { type: string; command: string }[];
}

export interface ClaudeSettings {
	hooks?: { PostToolUse?: HookEntry[];[event: string]: HookEntry[] | undefined };
	[key: string]: unknown;
}

const HOOK_MATCHER = 'Edit|Write|MultiEdit|NotebookEdit';

/** The settings with our PostToolUse hook added once, replacing an earlier one of ours (the app may have moved). */
export function withMentorHook(settings: ClaudeSettings, command: string): ClaudeSettings {
	const hooks = { ...settings.hooks };
	const others = (hooks.PostToolUse ?? []).filter(entry => !entry.hooks?.some(h => h.command?.includes('agent_edit_hook.py')));
	hooks.PostToolUse = [...others, { matcher: HOOK_MATCHER, hooks: [{ type: 'command', command }] }];
	return { ...settings, hooks };
}

/**
 * Quotes a path for the shell Claude Code runs hooks in, so a quote or `$` in it can't run anything.
 * shortcut: assumes a POSIX shell everywhere (Claude Code runs hooks through Git Bash on Windows); check if that changes.
 */
export function shellQuote(file: string): string {
	return `'${file.split('\\').join('/').replace(/'/g, `'\\''`)}'`;
}
