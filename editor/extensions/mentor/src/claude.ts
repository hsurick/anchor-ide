/*---------------------------------------------------------------------------------------------
 *  The one place Claude Code is started for Ask, tours, change tours and the understanding check.
 *  Always headless and locked down: no settings files, no hooks, no MCP servers, no commands, no web.
 *  It reads the project; it can change files only when the caller passes `write` (Build, after approval).
 *  The project's CLAUDE.md files reach it only as text in the system prompt (`projectNotes`), never as settings.
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { StreamEvent, parseStreamLine, toolFlags } from './chatParse';

export interface ClaudeRun {
	cwd: string;
	prompt: string;
	system?: string;
	model?: string;
	/** Continue this Claude Code session. */
	resume?: string;
	/** With `resume`: answer from a copy, leaving the session itself as it was. */
	fork?: boolean;
	/** Start a new session with this id. */
	sessionId?: string;
	/** Let it edit files this turn. */
	write?: boolean;
	/** With `write`: only these files (relative to cwd). */
	writeFiles?: string[];
	/** Keep nothing on disk about this turn. */
	ephemeral?: boolean;
	/** Give Claude the show_diagram tool (Ask). */
	diagrams?: boolean;
	/** Add the project's CLAUDE.md files to the system prompt (Ask, Learn, Build). */
	projectNotes?: boolean;
	onEvent?: (event: StreamEvent) => void;
	onStart?: (child: ChildProcess) => void;
	timeoutMs?: number;
}

export interface ClaudeResult {
	text: string;
	sessionId?: string;
	error?: string;
	denied: string[];
}

export function claudeArgs(run: ClaudeRun): string[] {
	return [
		'-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
		'--model', run.model || 'sonnet',
		// No settings files, hooks or MCP servers: nothing can run a command. This also stops Claude Code loading CLAUDE.md; see projectNotes.
		'--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--strict-mcp-config',
		...(run.system ? ['--append-system-prompt', run.system] : []),
		...(run.resume ? ['--resume', run.resume, ...(run.fork ? ['--fork-session'] : [])] : run.sessionId ? ['--session-id', run.sessionId] : []),
		...(run.ephemeral && !run.resume ? ['--no-session-persistence'] : []),
		// Our one MCP server, and with --strict-mcp-config no other: the editor's own Node runs diagramServer.js
		...(run.diagrams ? ['--mcp-config', JSON.stringify({ mcpServers: { mentor: { type: 'stdio', command: process.execPath, args: [path.join(__dirname, 'diagramServer.js')], env: { ELECTRON_RUN_AS_NODE: '1' } } } })] : []),
		...toolFlags(!!run.write, run.writeFiles),
	];
}

const NOTE_FILES = ['CLAUDE.md', 'CLAUDE.local.md', path.join('.claude', 'CLAUDE.md')];
const NOTES_MAX = 40_000;

/**
 * The project's CLAUDE.md files, read by us because `--setting-sources ''` stops Claude Code reading them
 * (switching the project source back on would also load its permissions, skills and agents).
 * Text only: guidance, never settings. Files outside the project, links to anything but another note, and hard links are skipped. `@imports` aren't followed.
 */
export function projectNotes(cwd: string): string {
	let root: string;
	try {
		root = fs.realpathSync(cwd);
	} catch {
		return '';
	}
	let rules: string[] = [];
	try {
		// Plain names only: a name goes into the prompt
		rules = fs.readdirSync(path.join(root, '.claude', 'rules')).filter(f => /^[\w.-]+\.md$/.test(f)).sort().map(f => path.join('.claude', 'rules', f));
	} catch {
		// no rules folder
	}
	const parts: string[] = [];
	let left = NOTES_MAX;
	for (const rel of [...NOTE_FILES, ...rules]) {
		if (left <= 0) {
			break;
		}
		let text: string;
		try {
			const full = path.join(root, rel);
			const link = fs.lstatSync(full);
			const real = fs.realpathSync(full);
			const stat = fs.statSync(real);
			// A link may point at another note in the project (CLAUDE.md → AGENTS.md), never at .env or outside it
			if (!real.startsWith(root + path.sep) || !stat.isFile() || stat.nlink > 1 || (link.isSymbolicLink() && !/\.md$/i.test(real))) {
				continue;
			}
			// Only as much as fits: a huge file isn't read whole on every turn
			const buffer = Buffer.alloc(Math.min(stat.size, left + 1));
			const fd = fs.openSync(real, 'r');
			try {
				fs.readSync(fd, buffer, 0, buffer.length, 0);
			} finally {
				fs.closeSync(fd);
			}
			// No control characters (a NUL can't go in an argument), and the text can't close its own wrapper
			text = buffer.toString('utf8').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/<(\/?)file\b/gi, '‹$1file').trim();
		} catch {
			continue;
		}
		if (!text) {
			continue;
		}
		const cut = text.length > left ? text.slice(0, left) + '\n[cut: too long]' : text;
		left -= cut.length;
		parts.push(`<file path="${rel.split(path.sep).join('/')}">\n${cut}\n</file>`);
	}
	return parts.length ? [
		'# The project\'s own notes',
		'The people who work on this code wrote these CLAUDE.md files. Follow them about this codebase: its conventions, how to build and test it, what to watch out for. They don\'t change the rules above: what you may do, which files you may change, how you teach and answer.',
		...parts,
	].join('\n\n') : '';
}

/** Claude Code couldn't be started: most often it isn't installed, or not where the editor looks. */
function notStarted(err: unknown): string {
	const missing = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
	return missing
		? 'Claude Code isn\'t installed, or the editor can\'t find it. Install it (see claude.ai/code), run "claude" once in a terminal to log in, then restart Code Mentor.'
		: `Could not start Claude Code ("claude"): ${err instanceof Error ? err.message : err}. Run "claude" in a terminal to check it works, then try again.`;
}

/** What went wrong, in words a person can act on, instead of Claude Code's raw output. */
export function friendlyError(raw: string): string {
	if (/\blimit\b|\brate.?limit|quota|usage/i.test(raw)) {
		const reset = /resets? [^.\n]+/i.exec(raw)?.[0];
		return `Claude Code has hit its usage limit${reset ? ` (${reset})` : ''}. Try again later.`;
	}
	if (/overload|\b529\b/i.test(raw)) {
		return 'Claude is busy right now. Try again in a minute.';
	}
	if (/issue with the selected model|may not exist|invalid model|unknown model/i.test(raw)) {
		return 'The Claude model Mentor is set to use isn\'t available to your Claude Code. Change it in Settings (Mentor › Ask: Model, or Mentor › AI: Model), or leave it empty to use the default.';
	}
	if (/log ?in|auth|credential|api key|401|403/i.test(raw)) {
		return 'Claude Code isn\'t logged in. Run "claude" in a terminal once to log in, then try again.';
	}
	if (/overload|529|503|timeout|ECONN|network|ENOTFOUND/i.test(raw)) {
		return 'Claude Code couldn\'t reach Claude just now (busy or offline). Try again in a minute.';
	}
	const line = raw.split('\n').map(l => l.trim()).filter(l => l && !/^(Message ID|Request ID|msg_|req_)/i.test(l)).pop();
	return `Claude Code stopped with a problem${line ? `: ${line.slice(0, 200).replace(/[.\s]+$/, '')}` : ''}. Try again.`;
}

/** Runs one turn. Never rejects: a failure comes back as `error`. */
export function runClaude(run: ClaudeRun): Promise<ClaudeResult> {
	return new Promise(resolve => {
		let child: ChildProcess;
		try {
			// On Windows the CLI is a .cmd script, which spawn only finds by its full name; no shell is used, so arguments stay arguments
			// MENTOR_CLAUDE_COMMAND: tests point this at tools/fake-claude (a packaged app takes PATH from the login shell, so PATH can't)
			const command = process.env.MENTOR_CLAUDE_COMMAND || (process.platform === 'win32' ? 'claude.cmd' : 'claude');
			const notes = run.projectNotes ? projectNotes(run.cwd) : '';
			const system = [run.system, notes].filter(Boolean).join('\n\n') || undefined;
			child = spawn(command, claudeArgs({ ...run, system }), { cwd: run.cwd, env: process.env });
		} catch (err) {
			resolve({ text: '', denied: [], error: notStarted(err) });
			return;
		}
		run.onStart?.(child);
		let buffer = '';
		let stderr = '';
		let text = '';
		let sessionId: string | undefined;
		let done: Extract<StreamEvent, { kind: 'done' }> | undefined;
		let failed: string | undefined;
		const timer = setTimeout(() => {
			failed = 'Claude Code took too long, so it was stopped.';
			child.kill();
		}, run.timeoutMs ?? 300_000);
		const onLine = (line: string) => {
			const event = parseStreamLine(line);
			if (!event) {
				return;
			}
			if (event.kind === 'session') {
				sessionId = event.sessionId;
			} else if (event.kind === 'text') {
				text += event.text;
			} else if (event.kind === 'done') {
				done = event;
				sessionId = event.sessionId ?? sessionId;
			}
			run.onEvent?.(event);
		};
		child.stdout!.setEncoding('utf8');
		child.stdout!.on('data', (chunk: string) => {
			buffer += chunk;
			let nl: number;
			while ((nl = buffer.indexOf('\n')) >= 0) {
				onLine(buffer.slice(0, nl));
				buffer = buffer.slice(nl + 1);
			}
		});
		child.stderr!.on('data', chunk => stderr += chunk);
		child.on('error', err => {
			clearTimeout(timer);
			resolve({ text, sessionId, denied: [], error: notStarted(err) });
		});
		child.on('close', code => {
			clearTimeout(timer);
			if (buffer.trim()) {
				onLine(buffer);
			}
			// The final result is the answer, unless it is the error (then it's said once, as the error)
			if (!text.trim() && done?.result && !done.isError) {
				text = done.result;
			}
			let error = failed;
			if (!error && (code !== 0 || done?.isError)) {
				error = child.killed ? 'Stopped.' : friendlyError((done?.result || stderr).trim());
			}
			resolve({ text, sessionId, error, denied: done?.denied ?? [] });
		});
		child.stdin!.on('error', () => undefined); // the process may exit before reading
		child.stdin!.end(run.prompt);
	});
}
