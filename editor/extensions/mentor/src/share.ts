/*---------------------------------------------------------------------------------------------
 *  Sharing a record, only when the person asks: copy it as Markdown, or post it on the branch's
 *  pull request with the GitHub CLI, under their own account, after a confirmation.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import { loadRecords, recordMarkdown, SessionRecord } from './record';

/** Asks which saved record to use (the newest is first and preselected). `file` skips the question. */
async function pickRecord(file?: unknown): Promise<{ root: string; record: SessionRecord } | undefined> {
	// A record's own path says which project it belongs to: <root>/.mentor/records/<name>.json
	const root = typeof file === 'string' ? path.resolve(file, '..', '..', '..') : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!root) {
		void vscode.window.showErrorMessage('Mentor: open a project folder first.');
		return undefined;
	}
	const records = loadRecords(root).filter(r => r.record.answered > 0);
	if (records.length === 0) {
		void vscode.window.showInformationMessage('Mentor: no saved sessions yet. Replay a test and answer at least one prediction first.');
		return undefined;
	}
	const chosen = typeof file === 'string' ? records.find(r => r.file === file)
		: records.length === 1 ? records[0]
			: (await vscode.window.showQuickPick(records.map(r => ({
				label: r.record.test,
				description: `${r.record.correct} of ${r.record.questions} right`,
				detail: `${new Date(r.record.startedAt).toLocaleString()}${r.record.commit ? ` · ${r.record.commit}` : ''}`,
				r,
			})), { title: 'Which session?' }))?.r;
	return chosen && { root, record: chosen.record };
}

export async function copySummary(file?: unknown): Promise<string | undefined> {
	const picked = await pickRecord(file);
	if (!picked) {
		return undefined;
	}
	const markdown = recordMarkdown(picked.record);
	await vscode.env.clipboard.writeText(markdown);
	void vscode.window.showInformationMessage('Mentor: summary copied. Paste it into your pull request description.');
	return markdown;
}

export async function postSummary(file?: unknown): Promise<void> {
	const picked = await pickRecord(file);
	if (picked) {
		await postMarkdown(picked.root, recordMarkdown(picked.record), 'this session summary');
	}
}

/** Posts Markdown as a comment on the current branch's pull request, after showing exactly what will be posted. */
export async function postMarkdown(root: string, markdown: string, what: string): Promise<void> {
	// The whole text, beside the question: a dialog can only show the start of a long note
	const preview = await vscode.workspace.openTextDocument({ language: 'markdown', content: markdown });
	await vscode.window.showTextDocument(preview, { viewColumn: vscode.ViewColumn.Beside, preview: true, preserveFocus: true });
	const choice = await vscode.window.showWarningMessage(`Post ${what} as a comment on the pull request for the current branch?`, {
		modal: true,
		detail: `Exactly the text in the tab beside this is posted, on GitHub under your account, with the "gh" command-line tool. Everyone who can see the pull request can read it${/^> /m.test(markdown) ? ', including your answers word for word' : ''}.`,
	}, 'Post');
	if (!choice) {
		return;
	}
	await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Mentor: posting…' }, () => new Promise<void>(resolve => {
		const child = execFile('gh', ['pr', 'comment', '--body-file', '-'], { cwd: root, timeout: 60_000 }, (err, stdout, stderr) => {
			if (err) {
				const reason = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'The GitHub CLI ("gh") is not installed.' : (stderr || err.message).trim().split('\n').pop();
				void vscode.window.showErrorMessage(`Mentor: could not post. ${reason}`);
			} else {
				const url = stdout.trim();
				void vscode.window.showInformationMessage(`Mentor: posted.`, ...(url.startsWith('https://') ? ['Open'] : []))
					.then(open => open ? vscode.env.openExternal(vscode.Uri.parse(url)) : undefined);
			}
			resolve();
		});
		child.stdin?.end(markdown);
	}));
}
