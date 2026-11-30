/*---------------------------------------------------------------------------------------------
 *  Bug hunt: practice debugging without running anything. Claude plants one realistic bug in a scratch copy of a
 *  function and says what goes wrong; the person finds the line and fixes it. The editor knows which line it changed,
 *  so it checks the pick and the fix itself, not AI. The real file is never touched.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as path from 'path';
import { logEvents } from './familiarity';
import { relativeTo } from './gitio';
import { MentorAi } from './mentorAi';
import { Plant, bugHuntPrompt, fixState, parsePlant, scratchNote, squash, wrapComment } from './bugPlant';
import { functionRange } from './walk';

interface Hunt {
	scratch: vscode.Uri;
	/** 0-based line of the bug in the scratch copy, and the header above the function. */
	at: number;
	header: string[];
	own: string[];
	plant: Plant;
	file: string;
	root: string;
	name: string;
	tries: number;
	hints: number;
	found: boolean;
	revealed: boolean;
}

/** Where the planted line is now: where it was put if it's still there, else the nearest line with its text. */
function bugLine(lines: string[], h: Hunt): number {
	if (squash(lines[h.at] ?? '') === squash(h.plant.buggy)) {
		return h.at;
	}
	let best = -1;
	lines.forEach((l, i) => {
		if (squash(l) === squash(h.plant.buggy) && Math.abs(i - h.at) <= 20 && (best < 0 || Math.abs(i - h.at) < Math.abs(best - h.at))) {
			best = i;
		}
	});
	return best;
}

export class BugHunt implements vscode.Disposable {
	private hunt?: Hunt;
	private readonly originals = new Map<string, string>();
	private readonly pickItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
	private readonly checkItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
	private readonly subscriptions: vscode.Disposable[] = [];

	constructor(private readonly ai: MentorAi, private readonly onDone: () => void = () => undefined) {
		this.pickItem.text = '$(bug) This Line Is the Bug';
		this.pickItem.command = 'mentor.bugHunt.pick';
		this.pickItem.tooltip = 'Mentor: put the cursor on the line you think is wrong, then click';
		this.checkItem.text = '$(check) Check My Fix';
		this.checkItem.command = 'mentor.bugHunt.check';
		this.checkItem.tooltip = 'Mentor: check your fix against the original line';
		this.subscriptions.push(
			this.pickItem, this.checkItem,
			vscode.workspace.registerTextDocumentContentProvider('mentor-hunt', { provideTextDocumentContent: uri => this.originals.get(uri.path) ?? '' }),
			vscode.commands.registerCommand('mentor.bugHunt', (file?: unknown, line?: unknown) => this.start(typeof file === 'string' ? file : undefined, typeof line === 'number' ? line : undefined)),
			vscode.commands.registerCommand('mentor.bugHunt.pick', () => this.pick()),
			vscode.commands.registerCommand('mentor.bugHunt.check', () => this.check()),
			vscode.workspace.onDidCloseTextDocument(doc => {
				if (doc.uri.toString() === this.hunt?.scratch.toString()) {
					this.end();
				}
			}),
		);
	}

	dispose(): void {
		this.subscriptions.forEach(d => d.dispose());
	}

	/** For tests. */
	state(): { at?: number; found?: boolean; tries?: number; hints?: number; revealed?: boolean; scratch?: string } {
		const h = this.hunt;
		return { at: h?.at, found: h?.found, tries: h?.tries, hints: h?.hints, revealed: h?.revealed, scratch: h?.scratch.toString() };
	}

	async start(file?: string, line?: number): Promise<void> {
		const doc = file ? await vscode.workspace.openTextDocument(vscode.Uri.file(file)) : vscode.window.activeTextEditor?.document;
		if (!doc || doc.uri.scheme !== 'file') {
			void vscode.window.showInformationMessage('Mentor: open a file and put the cursor inside a function first.');
			return;
		}
		line ??= (vscode.window.activeTextEditor?.document === doc ? vscode.window.activeTextEditor.selection.active.line : 0) + 1;
		const lines = doc.getText().split('\n');
		const range = functionRange(lines, line, doc.languageId === 'python');
		if (!range || range[1] - range[0] < 2) {
			void vscode.window.showInformationMessage('Mentor: put the cursor inside a function of a few lines first.');
			return;
		}
		const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath;
		if (!root || !await this.ai.allowed()) {
			return;
		}
		const body = lines.slice(range[0] - 1, range[1]).map(l => l.replace(/\r$/, ''));
		const rel = relativeTo(root, doc.uri.fsPath).split(path.sep).join('/');
		const reply = await this.ai.ask('Mentor: planting a bug for you to find…', bugHuntPrompt(rel, range[0], body, this.ai.level()), { root });
		const plant = reply ? parsePlant(reply, body) : undefined;
		if (!plant) {
			if (reply) {
				void vscode.window.showWarningMessage('Mentor: Claude\'s bug didn\'t fit the function. Try again, or pick another function.', 'Try Again')
					.then(choice => choice ? this.start(doc.uri.fsPath, line) : undefined);
			}
			return;
		}
		const indent = Math.min(...body.filter(l => l.trim()).map(l => l.length - l.trimStart().length));
		const own = body.map(l => l.slice(Math.min(indent, l.length - l.trimStart().length)));
		const name = /(?:def|function|func|fn)\s+(?<n>[\w$]+)|(?<m>[\w$]+)\s*(?:=|\()/.exec(own[0])?.groups;
		const fn = name?.n ?? name?.m ?? 'this function';
		const note = doc.languageId === 'python' ? '#' : '//';
		const header = [
			...scratchNote(doc.languageId),
			...wrapComment(note, `Bug hunt: one line of this copy of ${fn} has a bug. Your real file is untouched.`),
			...wrapComment(note, `What goes wrong: ${plant.symptom.replace(/\s+/g, ' ')}`),
			...wrapComment(note, 'Read it, trace it by hand, then put the cursor on the wrong line and click "This Line Is the Bug" in the status bar.'),
			'',
		];
		const broken = own.map((l, i) => i === plant.line - 1 ? plant.buggy.slice(indent > 0 ? Math.min(indent, plant.buggy.length - plant.buggy.trimStart().length) : 0) : l);
		const scratch = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'untitled', path: `${fn} (bug hunt)${path.extname(doc.uri.fsPath)}` }));
		const fill = new vscode.WorkspaceEdit();
		fill.replace(scratch.uri, new vscode.Range(0, 0, scratch.lineCount, 0), [...header, ...broken, ''].join('\n'));
		await vscode.workspace.applyEdit(fill);
		await vscode.window.showTextDocument(scratch, { preview: false });
		this.hunt = { scratch: scratch.uri, at: header.length + plant.line - 1, header, own, plant: { ...plant, buggy: broken[plant.line - 1] }, file: rel, root, name: fn, tries: 0, hints: 0, found: false, revealed: false };
		this.pickItem.show();
		this.checkItem.hide();
		void vscode.commands.executeCommand('setContext', 'mentor.bugHunting', true);
	}

	/** The person says the cursor's line is the bug. The editor knows which line it changed. */
	pick(): void {
		const h = this.hunt;
		const editor = vscode.window.activeTextEditor;
		if (!h || h.found) {
			return;
		}
		if (editor?.document.uri.toString() !== h.scratch.toString()) {
			void vscode.window.showInformationMessage('Mentor: click in the bug hunt copy first, on the line you think is wrong.');
			return;
		}
		const at = editor.selection.active.line;
		// Lines may have moved if they edited above the bug: find the planted line by its text near where it was
		const now = editor.document.getText().split('\n');
		const bug = bugLine(now, h);
		h.tries++;
		if (at === (bug >= 0 ? bug : h.at)) {
			h.found = true;
			this.pickItem.hide();
			this.checkItem.show();
			void vscode.window.showInformationMessage(`Found it${h.tries === 1 && !h.hints ? ' on the first try' : ` in ${h.tries} tries`}. Now fix that line in the copy, then click "Check My Fix".`, 'Why Is It Wrong?')
				.then(choice => choice ? vscode.window.showInformationMessage(h.plant.why || 'Compare it with what the function is meant to do.') : undefined);
			return;
		}
		const hint = h.plant.hints[h.hints];
		if (hint) {
			h.hints++;
			void vscode.window.showInformationMessage(`Not line ${at + 1}. Hint: ${hint}`);
			return;
		}
		void vscode.window.showInformationMessage(`Not line ${at + 1}. Keep tracing, or see the line.`, 'Show Me the Line')
			.then(choice => choice && this.hunt === h ? this.reveal() : undefined);
	}

	/** Gives up the hunt's line: it still counts as a try at debugging, with no credit for finding it. */
	reveal(): void {
		const h = this.hunt;
		const editor = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === h?.scratch.toString());
		if (!h || h.found || !editor) {
			return;
		}
		h.found = true;
		h.revealed = true;
		const now = editor.document.getText().split('\n');
		const bug = bugLine(now, h);
		const line = bug >= 0 ? bug : h.at;
		editor.selection = new vscode.Selection(line, 0, line, now[line]?.length ?? 0);
		editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenter);
		this.pickItem.hide();
		this.checkItem.show();
		void vscode.window.showInformationMessage(`This line.${h.plant.why ? ` ${h.plant.why}` : ''} Fix it, then click "Check My Fix".`);
	}

	/** Compares the copy with the original: put back exactly, still broken, or changed some other way. */
	async check(): Promise<void> {
		const h = this.hunt;
		// A fix counts once the line is found (or shown): checking first would give the answer away
		if (!h || !h.found) {
			if (h) {
				void vscode.window.showInformationMessage('Find the line first: put the cursor on it and click "This Line Is the Bug".');
			}
			return;
		}
		const doc = await vscode.workspace.openTextDocument(h.scratch);
		// From the function's first line, wherever it is now (the header may have been edited)
		const lines = doc.getText().split('\n');
		const top = lines.findIndex(l => squash(l) === squash(h.own[0]));
		const body = lines.slice(top >= 0 ? top : h.header.length).join('\n');
		const state = fixState(body, h.own.join('\n'), h.own.map((l, i) => i === h.plant.line - 1 ? h.plant.buggy : l).join('\n'));
		if (state === 'unchanged') {
			void vscode.window.showInformationMessage('The bug is still there: change the line you found, then check again.');
			return;
		}
		// Found by reading counts most; with hints, some; shown the line, a little
		// First try with no hints counts most; more tries or hints, some; shown the line, a little
		logEvents(h.root, [{ file: h.file, kind: 'hunt', ok: h.revealed ? 0 : h.hints || h.tries > 1 ? 0.5 : 1 }]);
		this.onDone();
		if (state === 'fixed') {
			void vscode.window.showInformationMessage(`Fixed: your line matches the original ${h.name}.${h.plant.why ? ` ${h.plant.why}` : ''}`);
		} else {
			const key = `/${Date.now()}/${h.name}${path.extname(h.file)}`;
			this.originals.set(key, h.own.join('\n') + '\n');
			await vscode.commands.executeCommand('vscode.diff', vscode.Uri.from({ scheme: 'mentor-hunt', path: key }), h.scratch, `${h.name}: the original ↔ your fix`, { preview: true });
			void vscode.window.showInformationMessage('Your fix isn\'t the original line. It may still work: compare them side by side. Nothing ran, so check it by tracing an input through both.');
		}
		this.end();
	}

	private end(): void {
		void vscode.commands.executeCommand('setContext', 'mentor.bugHunting', false);
		this.hunt = undefined;
		this.pickItem.hide();
		this.checkItem.hide();
	}
}
