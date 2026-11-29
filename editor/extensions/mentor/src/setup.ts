/*---------------------------------------------------------------------------------------------
 *  Getting started: a practice project to copy and open, and Python with pytest for a project.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Copies the bundled sample to ~/Code Mentor Practice (unless it is there already) and opens it. */
export async function openSample(context: vscode.ExtensionContext): Promise<void> {
	const target = path.join(os.homedir(), 'Code Mentor Practice');
	if (!fs.existsSync(target)) {
		fs.cpSync(context.asAbsolutePath('sample'), target, {
			recursive: true,
			filter: source => !/(__pycache__|\.mentor|\.venv|\.pytest_cache)$/.test(source),
		});
	}
	await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(target), { forceNewWindow: !!vscode.workspace.workspaceFolders?.length });
}

/** Makes .venv with pytest in the project, in a terminal the person can watch. */
export async function setupPython(): Promise<void> {
	const folder = vscode.workspace.workspaceFolders?.[0];
	if (!folder) {
		void vscode.window.showErrorMessage('Mentor: open a project folder first.');
		return;
	}
	const windows = process.platform === 'win32';
	const venvPython = windows ? '.venv\\Scripts\\python.exe' : '.venv/bin/python';
	const terminal = vscode.window.createTerminal({ name: 'Mentor: Python setup', cwd: folder.uri });
	terminal.show();
	const create = fs.existsSync(path.join(folder.uri.fsPath, venvPython)) ? '' : `${windows ? 'python' : 'python3'} -m venv .venv && `;
	terminal.sendText(`${create}${venvPython} -m pip install --quiet pytest && echo "Python is ready for Code Mentor."`);
}
