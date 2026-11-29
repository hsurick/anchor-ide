/*---------------------------------------------------------------------------------------------
 *  Asks an AI model through a command-line tool the person already has installed and logged in to.
 *  The tool owns login and billing (their Claude or ChatGPT subscription); this add-on holds no keys.
 *  AI explains; it never grades. Predictions are checked against the recording.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type Provider = 'claude' | 'codex';
const TIMEOUT_MS = 120_000;

export function ask(prompt: string, provider: Provider, model: string, token?: vscode.CancellationToken): Promise<string> {
	// An empty working folder: the tool gets the prompt and nothing else from the machine
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-ai-'));
	const answerFile = path.join(dir, 'answer.txt');
	const [command, args] = provider === 'claude'
		? ['claude', ['-p', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--output-format', 'text', '--model', model || 'sonnet']]
		: ['codex', ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-o', answerFile, ...(model ? ['-m', model] : []), '-']];

	return new Promise<string>((resolve, reject) => {
		const child = spawn(command, args, { cwd: dir, env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } });
		let stdout = '';
		let stderr = '';
		let cancelled = false;
		const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
		token?.onCancellationRequested(() => {
			cancelled = true;
			child.kill();
		});
		child.stdout.on('data', chunk => stdout += chunk);
		child.stderr.on('data', chunk => stderr += chunk);
		child.on('error', err => {
			clearTimeout(timer);
			fs.rmSync(dir, { recursive: true, force: true });
			reject(new Error(`Could not start "${command}". Is it installed and on your PATH? (${err.message})`));
		});
		child.on('close', code => {
			clearTimeout(timer);
			const answer = provider === 'codex' && fs.existsSync(answerFile) ? fs.readFileSync(answerFile, 'utf8') : stdout;
			fs.rmSync(dir, { recursive: true, force: true });
			if (cancelled) {
				reject(new vscode.CancellationError());
			} else if (code === 0 && answer.trim()) {
				resolve(answer.trim());
			} else {
				reject(new Error(`${command} failed: ${(stderr || stdout).trim().split('\n').slice(-2).join(' ') || `exit code ${code}`}`));
			}
		});
		child.stdin.end(prompt);
	});
}
