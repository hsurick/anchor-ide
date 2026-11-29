/*---------------------------------------------------------------------------------------------
 *  Code Mentor: the built-in add-on. Everything the product does lives here, except drawing
 *  between lines and over code, which needs the editor core (src/vs/workbench/contrib/mentor).
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as path from 'path';
import { recordTest, Recording } from './recorder';
import { Step, inlineValues, nextInFrame, stepOut, testSelectors } from './trace';

interface Session {
	recording: Recording;
	steps: Step[];
	index: number;
}

export function activate(context: vscode.ExtensionContext) {
	let session: Session | undefined;

	const lineDeco = vscode.window.createTextEditorDecorationType({
		backgroundColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground'),
		isWholeLine: true,
		overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.infoForeground'),
		overviewRulerLane: vscode.OverviewRulerLane.Full,
	});
	// Values beside the code: the current line's, and fainter, what earlier lines in this call produced
	const valueDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('editorInlayHint.foreground'), backgroundColor: new vscode.ThemeColor('editorInlayHint.background'), margin: '0 0 0 2em', fontStyle: 'italic' },
	});
	const trailDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), margin: '0 0 0 2em', fontStyle: 'italic' },
	});
	const status = vscode.window.createStatusBarItem('mentor.position', vscode.StatusBarAlignment.Left, 1000);
	status.name = 'Mentor Replay';
	status.command = 'mentor.next';
	status.tooltip = new vscode.MarkdownString('**Mentor replay**\n\nNext: `Alt+]` · Back: `Alt+[`\n\nSkip over calls: `Alt+\\` · Finish this call: `Alt+Shift+\\`\n\nStop: `Esc`');

	const clearDecorations = () => {
		for (const editor of vscode.window.visibleTextEditors) {
			editor.setDecorations(lineDeco, []);
			editor.setDecorations(valueDeco, []);
			editor.setDecorations(trailDeco, []);
		}
	};

	const show = async () => {
		const s = session;
		if (!s) {
			return;
		}
		const step = s.steps[s.index];
		const editor = await vscode.window.showTextDocument(vscode.Uri.file(step.file), { preview: true, viewColumn: vscode.ViewColumn.One, preserveFocus: false });
		if (session !== s) {
			return; // stopped while the file was opening
		}
		clearDecorations();
		const line = editor.document.lineAt(Math.min(Math.max(step.line, 1), editor.document.lineCount) - 1);
		editor.setDecorations(lineDeco, [line.range]);
		const values = inlineValues(s.steps, s.index).filter(v => v.line >= 1 && v.line <= editor.document.lineCount);
		const at = (v: { line: number; text: string }): vscode.DecorationOptions => {
			const end = editor.document.lineAt(v.line - 1).range.end;
			return { range: new vscode.Range(end, end), renderOptions: { after: { contentText: clip(v.text) } }, hoverMessage: new vscode.MarkdownString().appendCodeblock(v.text, 'text') };
		};
		editor.setDecorations(valueDeco, values.filter(v => v.current).map(at));
		editor.setDecorations(trailDeco, values.filter(v => !v.current).map(at));
		editor.selection = new vscode.Selection(line.range.start, line.range.start);
		editor.revealRange(line.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		status.text = `$(debug-step-over) ${s.index + 1}/${s.steps.length} · ${step.func}()${step.event === 'return' ? ' returning' : ''}`;
		status.show();
	};

	const stop = async () => {
		if (!session) {
			return;
		}
		session = undefined;
		clearDecorations();
		status.hide();
		await vscode.commands.executeCommand('setContext', 'mentor.replaying', false);
	};

	const goTo = async (index: number) => {
		const s = session;
		if (!s) {
			return;
		}
		if (index >= s.steps.length) {
			void vscode.window.showInformationMessage(`Mentor: end of the recording (${s.steps.length} steps). Press Esc to stop or Alt+[ to go back.`);
			return;
		}
		s.index = Math.max(0, index);
		await show();
	};

	const next = () => session && goTo(session.index + 1);
	const prev = () => session && goTo(session.index - 1);
	// Skip over the calls this line makes; at the end of a call, carry on in the caller
	const over = () => session && goTo(orNext(nextInFrame(session.steps, session.index), session));
	const out = () => session && goTo(orNext(stepOut(session.steps, session.index), session));

	const start = async (uri: vscode.Uri, selector: string) => {
		await stop();
		const recording = await recordTest(context, uri, selector);
		if (!recording) {
			return;
		}
		session = { recording, steps: recording.steps, index: 0 };
		await vscode.commands.executeCommand('setContext', 'mentor.replaying', true);
		await show();
	};

	const recordAtCursor = async (uri?: unknown, selector?: unknown) => {
		if (uri instanceof vscode.Uri && typeof selector === 'string') {
			return start(uri, selector); // from a code lens
		}
		const editor = vscode.window.activeTextEditor;
		const line = editor?.selection.active.line ?? 0;
		const test = editor && testSelectors(editor.document.getText()).filter(t => t.line <= line).pop()?.selector;
		if (!editor || !test) {
			void vscode.window.showErrorMessage('Mentor: put the cursor inside a pytest test function (def test_...), or click "Replay" above one.');
			return;
		}
		await start(editor.document.uri, test);
	};

	// "Replay" above every pytest test, so nobody has to find the command
	const lenses: vscode.CodeLensProvider = {
		provideCodeLenses: document => {
			if (!/(^|[\\/])(test_[^\\/]*|[^\\/]*_test)\.py$/.test(document.fileName)) {
				return [];
			}
			return testSelectors(document.getText()).map(t => new vscode.CodeLens(new vscode.Range(t.line, 0, t.line, 0), {
				title: '$(play-circle) Replay with Mentor',
				tooltip: `Run ${t.selector}, record every line, and step through it`,
				command: 'mentor.record',
				arguments: [document.uri, t.selector],
			}));
		},
	};

	context.subscriptions.push(
		lineDeco, valueDeco, trailDeco, status,
		vscode.languages.registerCodeLensProvider({ language: 'python', scheme: 'file' }, lenses),
		vscode.commands.registerCommand('mentor.record', recordAtCursor),
		vscode.commands.registerCommand('mentor.next', next),
		vscode.commands.registerCommand('mentor.prev', prev),
		vscode.commands.registerCommand('mentor.over', over),
		vscode.commands.registerCommand('mentor.out', out),
		vscode.commands.registerCommand('mentor.stop', stop),
	);

	// For tests: a read-only view of what the add-on is doing
	return {
		state: () => session && {
			index: session.index,
			steps: session.steps.length,
			file: path.basename(session.steps[session.index].file),
			line: session.steps[session.index].line,
			func: session.steps[session.index].func,
			event: session.steps[session.index].event,
			inline: inlineValues(session.steps, session.index).map(v => `${v.line}: ${v.text}`),
		},
	};
}

/** Keeps a long value from pushing the rest off screen; the hover shows it in full. */
function clip(text: string): string {
	return text.length > 100 ? text.slice(0, 99) + '…' : text;
}

/** A jump target, or the very next step when there is nowhere to jump to (the end of the run). */
function orNext(index: number, s: { index: number }): number {
	return index === -1 ? s.index + 1 : index;
}

export function deactivate() { }
