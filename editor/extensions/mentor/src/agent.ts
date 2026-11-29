/*---------------------------------------------------------------------------------------------
 *  After an AI agent edits code: notice it, and offer to replay a test that covers the change.
 *  Claude Code tells us through a hook (tracer/agent_edit_hook.py) that appends to .mentor/agent-edits.jsonl.
 *  File watching alone can't tell an agent's edit from a person's.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { testSelectors } from './trace';
import { ClaudeSettings, shellQuote, withMentorHook } from './hookSettings';

export const EXCLUDE = '**/{.venv,venv,node_modules,site-packages,.git,.mentor}/**';

/** Adds our hook to the project's .claude/settings.local.json (personal, not committed), keeping everyone else's hooks. */
export async function setupAgentHook(context: vscode.ExtensionContext): Promise<boolean> {
	const folder = vscode.workspace.workspaceFolders?.[0];
	if (!folder) {
		void vscode.window.showErrorMessage('Mentor: open a project folder first.');
		return false;
	}
	const file = path.join(folder.uri.fsPath, '.claude', 'settings.local.json');
	// A cloned project could make .claude a link to ~/.claude: never write through a link
	if (isLink(path.dirname(file)) || isLink(file)) {
		void vscode.window.showErrorMessage('Mentor: this project\'s .claude folder or settings file is a link to somewhere else, so the hook was not added. Add it by hand if you trust it.');
		return false;
	}
	const python = process.platform === 'win32' ? 'python' : 'python3';
	const command = `${python} ${shellQuote(context.asAbsolutePath(path.join('tracer', 'agent_edit_hook.py')))}`;
	let settings: ClaudeSettings = {};
	if (fs.existsSync(file)) {
		try {
			settings = JSON.parse(fs.readFileSync(file, 'utf8'));
		} catch {
			void vscode.window.showErrorMessage(`Mentor: ${file} is not valid JSON, so it was left untouched. Fix it and run this again.`);
			return false;
		}
	}
	const choice = await vscode.window.showInformationMessage('Let Claude Code tell Code Mentor when it edits a file in this project?', {
		modal: true,
		detail: `Adds a hook to ${path.relative(folder.uri.fsPath, file)} (your personal Claude Code settings for this project, not committed). After each edit Claude makes, it notes the file's name in .mentor/agent-edits.jsonl. Nothing leaves this machine.`,
	}, 'Add Hook');
	if (!choice) {
		return false;
	}
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(withMentorHook(settings, command), null, 2) + '\n');
	void vscode.window.showInformationMessage('Mentor: done. Claude Code sessions started in this folder from now on will tell the editor about their edits.');
	return true;
}

/** Calls `onEdits` with the Python files an agent edited, a couple of seconds after it stops editing. */
export function watchAgentEdits(onEdits: (files: string[]) => void): vscode.Disposable {
	const read = new Map<string, number>(); // log file -> bytes already read
	let pending = new Set<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const onChange = (log: vscode.Uri) => {
		let text = '';
		try {
			const size = fs.statSync(log.fsPath).size;
			const from = read.get(log.fsPath) ?? 0;
			const start = size < from ? 0 : from; // the log was cleared
			const fd = fs.openSync(log.fsPath, 'r');
			const buffer = Buffer.alloc(size - start);
			fs.readSync(fd, buffer, 0, buffer.length, start);
			fs.closeSync(fd);
			// Only whole lines: a line still being written is read again next time
			const whole = buffer.lastIndexOf(0x0a) + 1;
			read.set(log.fsPath, start + whole);
			text = buffer.subarray(0, whole).toString('utf8');
		} catch {
			return;
		}
		for (const line of text.split('\n').filter(Boolean)) {
			try {
				const file: unknown = JSON.parse(line).file;
				if (typeof file === 'string' && file.endsWith('.py')) {
					pending.add(file);
				}
			} catch {
				// a half-written line; the hook writes whole lines, so this is rare
			}
		}
		if (pending.size) {
			clearTimeout(timer);
			// An agent often edits several files in a row: offer once, after it pauses
			timer = setTimeout(() => {
				const files = [...pending];
				pending = new Set();
				onEdits(files);
			}, 2000);
		}
	};
	// Lines written before this window opened are old news
	for (const folder of vscode.workspace.workspaceFolders ?? []) {
		const log = path.join(folder.uri.fsPath, '.mentor', 'agent-edits.jsonl');
		if (fs.existsSync(log)) {
			read.set(log, fs.statSync(log).size);
		}
	}
	const watcher = vscode.workspace.createFileSystemWatcher('**/.mentor/agent-edits.jsonl');
	watcher.onDidChange(onChange);
	watcher.onDidCreate(onChange);
	return vscode.Disposable.from(watcher, { dispose: () => clearTimeout(timer) });
}

/** Tests worth recording for an edited file: the tests inside it, or tests in files that mention its module name. */
export async function testsFor(edited: string): Promise<(vscode.QuickPickItem & { uri: vscode.Uri; selector: string })[]> {
	const module = path.basename(edited, '.py');
	const isTestFile = /^test_|_test$|^tests$/.test(module);
	const files = isTestFile ? [vscode.Uri.file(edited)] : await vscode.workspace.findFiles('**/{test_*.py,*_test.py,tests.py}', EXCLUDE, 200);
	const mentions = new RegExp(`\\b${module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
	const found: (vscode.QuickPickItem & { uri: vscode.Uri; selector: string })[] = [];
	for (const uri of files) {
		let text: string;
		try {
			text = fs.readFileSync(uri.fsPath, 'utf8');
		} catch {
			continue;
		}
		if (isTestFile || mentions.test(text)) {
			for (const test of testSelectors(text)) {
				found.push({ label: test.selector, description: vscode.workspace.asRelativePath(uri), uri, selector: test.selector });
			}
		}
	}
	return found;
}

function isLink(file: string): boolean {
	try {
		return fs.lstatSync(file).isSymbolicLink();
	} catch {
		return false;
	}
}
