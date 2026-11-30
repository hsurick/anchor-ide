/*---------------------------------------------------------------------------------------------
 *  Getting started: a practice project to copy and open, and Python with pytest for a project.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, execFileSync } from 'child_process';
import { trusted } from './recorder';

/** Copies the bundled sample to ~/Code Mentor Practice (unless it is there already) and opens it. `open: false` only copies (for tests). */
export async function openSample(context: vscode.ExtensionContext, open = true): Promise<string> {
	// MENTOR_PRACTICE_DIR: for tests, so a real click on the walkthrough doesn't write into the home folder
	const target = process.env.MENTOR_PRACTICE_DIR ?? path.join(os.homedir(), 'Code Mentor Practice');
	const fresh = !fs.existsSync(target);
	if (fresh) {
		fs.cpSync(context.asAbsolutePath('sample'), target, {
			recursive: true,
			filter: source => !/(__pycache__|\.mentor|\.venv|\.pytest_cache)$/.test(source),
		});
	}
	practiceRepo(target, fresh);
	// A marker, so the window that opens on it knows to show the next step (also for a copy made by an earlier version)
	if (!fs.existsSync(path.join(target, '.mentor', 'practice'))) {
		fs.mkdirSync(path.join(target, '.mentor'), { recursive: true });
		fs.writeFileSync(path.join(target, '.mentor', 'practice'), 'Code Mentor practice project\n');
		if (!fs.existsSync(path.join(target, '.mentor', '.gitignore'))) {
			fs.writeFileSync(path.join(target, '.mentor', '.gitignore'), '*\n');
		}
	}
	if (open) {
		await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(target), { forceNewWindow: !!vscode.workspace.workspaceFolders?.length });
	}
	return target;
}

/**
 * The practice project as a git repository with one change not yet committed, so "Explain my last change" and the
 * understanding check have something to work on. Without git it stays a plain folder.
 */
function practiceRepo(target: string, fresh: boolean): void {
	if (fs.existsSync(path.join(target, '.git'))) {
		return;
	}
	const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Code Mentor', '-c', 'user.email=practice@code-mentor.invalid', ...args], { cwd: target, stdio: 'ignore', timeout: 10_000 });
	try {
		git('init', '-q');
		git('add', '-A');
		git('commit', '-q', '-m', 'The shopping cart, as an AI agent wrote it');
	} catch {
		return; // no git: the rest of Code Mentor still works
	}
	if (!fresh) {
		return;
	}
	// The change to practise on: free shipping from 50, with its test
	fs.appendFileSync(path.join(target, 'cart.py'), '\n\ndef shipping(total):\n    """Shipping is free from 50; below that it costs 4.99."""\n    if total >= 50:\n        return 0\n    return 4.99\n');
	fs.appendFileSync(path.join(target, 'test_cart.py'), '\n\ndef test_shipping_is_free_from_fifty():\n    from cart import shipping\n    assert shipping(50) == 0\n    assert shipping(49.99) == 4.99\n');
}

/** Makes .venv with pytest in the project, shows what happened in an output channel, and makes Mentor use it. */
export async function setupPython(output: vscode.OutputChannel): Promise<boolean> {
	const folder = vscode.workspace.workspaceFolders?.[0];
	if (!folder) {
		void vscode.window.showErrorMessage('Mentor: open a project folder first.');
		return false;
	}
	if (!await trusted('Setting up Python installs pytest into this project')) {
		return false;
	}
	const windows = process.platform === 'win32';
	const venvPython = path.join(folder.uri.fsPath, '.venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
	const run = (command: string, args: string[]) => new Promise<void>((resolve, reject) => {
		output.appendLine(`$ ${command} ${args.join(' ')}`);
		const child = execFile(command, args, { cwd: folder.uri.fsPath, timeout: 300_000 }, (err, stdout, stderr) => {
			output.append(stdout + stderr);
			if (err) {
				reject(new Error((stderr || err.message).split('\n').map(l => l.trim()).filter(Boolean).pop()));
			} else {
				resolve();
			}
		});
		child.stdin?.end();
	});
	try {
		await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Mentor: setting up Python with pytest…' }, async () => {
			if (!fs.existsSync(venvPython)) {
				await run(windows ? 'python' : 'python3', ['-m', 'venv', '.venv']);
			}
			await run(venvPython, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', 'pytest']);
		});
	} catch (err) {
		const choice = await vscode.window.showErrorMessage(`Mentor: Python setup failed. ${err instanceof Error ? err.message : err}`, 'Show Output');
		if (choice) {
			output.show();
		}
		return false;
	}
	// Recording prefers a configured interpreter, so point Mentor at the new one for this project
	// Relative to the project, so it still works when the folder moves or a teammate opens it
	const relative = ['${workspaceFolder}', '.venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python'].join(windows ? '\\' : '/');
	await vscode.workspace.getConfiguration('mentor', folder).update('pythonPath', relative, vscode.ConfigurationTarget.WorkspaceFolder);
	void vscode.window.showInformationMessage('Mentor: Python is ready. Click "Replay with Mentor" above a test.');
	return true;
}

/** In a window opened on the practice project, the first time: the test file to start from, and the walkthrough's next step beside it. */
export async function continuePractice(context: vscode.ExtensionContext): Promise<void> {
	const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!root || !fs.existsSync(path.join(root, '.mentor', 'practice')) || context.workspaceState.get('mentor.practiceShown')) {
		return;
	}
	await context.workspaceState.update('mentor.practiceShown', true);
	// The practice project opens on its code, with the next step: asking about it
	await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'cart.py')), { preview: false });
	const step = 'ask';
	await vscode.commands.executeCommand('workbench.action.openWalkthrough', { category: 'codementor.mentor#start', step }, true);
}
