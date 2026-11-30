/*---------------------------------------------------------------------------------------------
 *  The one place Claude Code is started for Ask, tours, change tours and the understanding check.
 *  Always headless and locked down: no settings files, no hooks, no MCP servers, no commands, no web.
 *  It reads the project; it can change files only when the caller passes `write` (Build, after approval).
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, spawn } from 'child_process';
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
		// No settings files, hooks or MCP servers: nothing can run a command. CLAUDE.md still guides it.
		'--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--strict-mcp-config',
		...(run.system ? ['--append-system-prompt', run.system] : []),
		...(run.resume ? ['--resume', run.resume, ...(run.fork ? ['--fork-session'] : [])] : run.sessionId ? ['--session-id', run.sessionId] : []),
		...(run.ephemeral && !run.resume ? ['--no-session-persistence'] : []),
		...toolFlags(!!run.write, run.writeFiles),
	];
}

/** Runs one turn. Never rejects: a failure comes back as `error`. */
export function runClaude(run: ClaudeRun): Promise<ClaudeResult> {
	return new Promise(resolve => {
		let child: ChildProcess;
		try {
			child = spawn('claude', claudeArgs(run), { cwd: run.cwd, env: process.env });
		} catch (err) {
			resolve({ text: '', denied: [], error: `Could not start Claude Code ("claude"). Is it installed and logged in? (${err instanceof Error ? err.message : err})` });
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
			resolve({ text, sessionId, denied: [], error: `Could not start Claude Code ("claude"). Is it installed and logged in? (${err.message})` });
		});
		child.on('close', code => {
			clearTimeout(timer);
			if (buffer.trim()) {
				onLine(buffer);
			}
			if (!text.trim() && done?.result) {
				text = done.result;
			}
			let error = failed;
			if (!error && (code !== 0 || done?.isError)) {
				const why = (done?.result || stderr).trim().split('\n').slice(-2).join(' ');
				error = child.killed ? 'Stopped.' : `Claude Code stopped with an error${why ? `: ${why}` : ''}.`;
			}
			resolve({ text, sessionId, error, denied: done?.denied ?? [] });
		});
		child.stdin!.on('error', () => undefined); // the process may exit before reading
		child.stdin!.end(run.prompt);
	});
}
