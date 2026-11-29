// Drives the editor into a state worth looking at, then waits, so a screenshot can be taken over CDP.
// MENTOR_DEMO is a list of commands, e.g. "record test_calc.py test_running_total; next 7".
// Run like the smoke test, with --extensionTestsPath=<this add-on>/out/test/demo.js and --remote-debugging-port.

import * as path from 'path';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('codementor.mentor')!;
	await extension.activate();
	const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
	await vscode.workspace.getConfiguration('mentor').update('pythonPath', path.join(extension.extensionPath, '.venv', 'bin', 'python'), vscode.ConfigurationTarget.Global);
	for (const part of (process.env.MENTOR_DEMO ?? '').split(';').map(p => p.trim()).filter(Boolean)) {
		const [verb, ...args] = part.split(/\s+/);
		if (verb === 'record') {
			await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, args[0])), args[1]);
		} else if (verb === 'set') {
			const [section, ...key] = args[0].split('.');
			await vscode.workspace.getConfiguration(section).update(key.join('.'), JSON.parse(args[1]), vscode.ConfigurationTarget.Global);
		} else if (verb === 'wait') {
			await new Promise(resolve => setTimeout(resolve, Number(args[0])));
		} else {
			const times = Number(args[0] ?? 1);
			for (let i = 0; i < times; i++) {
				await vscode.commands.executeCommand(verb.includes('.') ? verb : `mentor.${verb}`, ...args.slice(1));
			}
		}
	}
	await new Promise(resolve => setTimeout(resolve, Number(process.env.MENTOR_DEMO_HOLD ?? 600_000)));
}
