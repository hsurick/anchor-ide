// What a new user does first, run in the packaged app on the practice project with nothing preset:
// set up Python with the system python3, then replay a cart test, predict, and check the record.
// Run: see docs/dev.md ("First-run check"). Don't point HOME elsewhere: macOS then shows a keychain dialog that blocks the app.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('codementor.mentor')!;
	const api = await extension.activate();
	const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
	const result: Record<string, unknown> = {
		pythonPathBefore: vscode.workspace.getConfiguration('mentor').get('pythonPath'),
		walkthrough: (extension.packageJSON.contributes.walkthroughs as { id: string }[]).map(w => w.id),
	};
	console.log('mentor first-run: setting up Python');
	result.setupPython = await vscode.commands.executeCommand<boolean>('mentor.setupPython');
	console.log('mentor first-run: Python set up', result.setupPython);
	await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, 'test_cart.py')), 'test_coupon_applies_to_one_item');
	console.log('mentor first-run: recorded');
	const state = api.state();
	result.recorded = state ? { steps: state.steps, questions: state.questions } : undefined;
	for (let i = 0; i < 200 && api.state() && api.state().index < api.state().steps - 1; i++) {
		await vscode.commands.executeCommand('mentor.next', api.state().pending);
	}
	const recordFile: string | undefined = api.state()?.recordFile;
	await vscode.commands.executeCommand('mentor.stop');
	const record = recordFile && JSON.parse(fs.readFileSync(recordFile, 'utf8'));
	result.record = record && { answered: record.answered, correct: record.correct, attempt: record.attempt };
	console.log('mentor first-run result:', JSON.stringify(result));
	assert.deepStrictEqual(result, {
		pythonPathBefore: '',
		walkthrough: ['start'],
		setupPython: true,
		recorded: { steps: (result.recorded as { steps: number }).steps, questions: 5 },
		record: { answered: 5, correct: 5, attempt: 1 },
	});
	if (process.env.MENTOR_TEST_DONE) {
		fs.writeFileSync(process.env.MENTOR_TEST_DONE, 'passed');
	}
}
