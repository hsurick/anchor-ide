/*---------------------------------------------------------------------------------------------
 *  Ask: a chat on the right, like Cursor's, run by the person's own Claude Code.
 *  It knows the open file and selection, points at the real code instead of pasting it,
 *  and in Build mode works the VibeWise way: the person decides the design, Claude writes it after approval.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Checkpoint, Level, Mode, Pointer, checkpointOf, codePointers, contextNote, editedFile, parseStreamLine, systemPrompt, toolFlags, toolLabel } from './chatParse';

interface Message {
	role: 'user' | 'assistant';
	text: string;
	/** What Claude Code did while answering: "Reading cart.py". */
	steps?: string[];
	files?: string[];
	error?: string;
}

interface Saved { sessionId?: string; messages: Message[]; mode: Mode; /** The folder the session runs in. */ root?: string }

const SAVE_KEY = 'mentor.ask';
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

export class AskPanel implements vscode.WebviewViewProvider {
	static readonly viewId = 'mentor.ask';
	private view?: vscode.WebviewView;
	private saved: Saved;
	private child?: ChildProcess;
	/** A send waiting for consent: blocks a second send until it is resolved. */
	private starting = false;
	private stopped = false;
	private postTimer?: NodeJS.Timeout;
	private readonly pointDeco = vscode.window.createTextEditorDecorationType({
		backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
		isWholeLine: true,
		overviewRulerColor: new vscode.ThemeColor('editorWarning.foreground'),
		overviewRulerLane: vscode.OverviewRulerLane.Center,
	});
	private readonly labelDeco = vscode.window.createTextEditorDecorationType({
		after: { margin: '0 0 0 2em', color: new vscode.ThemeColor('editorWarning.foreground'), contentText: '◂ Ask is pointing here' },
	});
	private pointers: Pointer[] = [];

	constructor(
		private readonly context: vscode.ExtensionContext,
		/** True while a replay waits for predictions: a chat answer could give them away. */
		private readonly locked: () => boolean,
		/** Files Claude Code changed in Build mode, for the replay offer. */
		private readonly onEdited: (files: string[]) => void,
	) {
		this.saved = context.workspaceState.get<Saved>(SAVE_KEY) ?? { messages: [], mode: 'ask' };
		context.subscriptions.push(
			this.pointDeco, this.labelDeco,
			vscode.window.onDidChangeActiveTextEditor(() => this.schedulePost()),
			vscode.window.onDidChangeTextEditorSelection(e => e.textEditor === vscode.window.activeTextEditor ? this.schedulePost() : undefined),
			vscode.window.onDidChangeVisibleTextEditors(() => this.drawPointers()),
			vscode.workspace.onDidChangeConfiguration(e => e.affectsConfiguration('mentor.ask') ? this.schedulePost() : undefined),
			{ dispose: () => this.child?.kill() },
		);
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		const nonce = randomUUID().replace(/-/g, '');
		const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
		const js = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
		view.webview.html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
		view.webview.onDidReceiveMessage((m: { type: string; text?: string; file?: string; start?: number; end?: number; mode?: Mode; action?: string }) => {
			switch (m.type) {
				case 'ready': this.post(); break;
				case 'send': if (m.text?.trim()) { void this.send(m.text.trim()); } break;
				case 'stop': this.stop(); break;
				case 'new': this.newChat(); break;
				case 'mode': if (m.mode === 'ask' || m.mode === 'build') { this.saved.mode = m.mode; this.save(); } break;
				case 'askFirst': void this.config().update('askFirst', !this.askFirst(), vscode.ConfigurationTarget.Global); break;
				case 'level': void this.config().update('level', LEVELS[(LEVELS.indexOf(this.level()) + 1) % LEVELS.length], vscode.ConfigurationTarget.Global); break;
				case 'point': if (m.file && m.start) { void this.reveal({ file: m.file, start: m.start, end: m.end ?? m.start }); } break;
				case 'checkpoint': if (m.action) { void this.checkpointAction(m.action); } break;
			}
		});
		view.onDidDispose(() => this.view = undefined);
	}

	/** Opens Ask with a question already typed, for "Ask About This" on a selection. */
	async askAbout(): Promise<void> {
		const ctx = this.editorContext(this.root());
		await vscode.commands.executeCommand(`${AskPanel.viewId}.focus`);
		const text = ctx.file && ctx.selection ? `Explain ${ctx.selection[0] === ctx.selection[1] ? `line ${ctx.selection[0]}` : `lines ${ctx.selection[0]} to ${ctx.selection[1]}`} of ${ctx.file}: ` : '';
		void this.view?.webview.postMessage({ type: 'focusInput', text });
	}

	/** Called when the replay's prediction state changes. */
	refresh(): void {
		this.schedulePost();
	}

	private config() {
		return vscode.workspace.getConfiguration('mentor.ask');
	}
	private level(): Level {
		const level = this.config().get<string>('level', 'beginner');
		return LEVELS.includes(level as Level) ? level as Level : 'beginner';
	}
	private askFirst(): boolean {
		return this.config().get<boolean>('askFirst', true);
	}

	/** The folder Claude Code works in: the open file's, else the first one. */
	private root(): string | undefined {
		const active = vscode.window.activeTextEditor?.document.uri;
		const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
		return folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined;
	}

	private editorContext(root: string | undefined): { file?: string; selection?: [number, number] } {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.uri.scheme !== 'file' || !root) {
			return {};
		}
		const rel = path.relative(root, editor.document.uri.fsPath);
		if (rel.startsWith('..') || path.isAbsolute(rel)) {
			return {};
		}
		const sel = editor.selection;
		return { file: rel.split(path.sep).join('/'), selection: sel.isEmpty ? undefined : [sel.start.line + 1, sel.end.line + (sel.end.character === 0 && sel.end.line > sel.start.line ? 0 : 1)] };
	}

	private lastCheckpoint(): Checkpoint | undefined {
		const last = this.saved.messages[this.saved.messages.length - 1];
		return !this.child && last?.role === 'assistant' && this.saved.mode === 'build' ? checkpointOf(last.text) : undefined;
	}

	private schedulePost(): void {
		if (!this.postTimer) {
			this.postTimer = setTimeout(() => {
				this.postTimer = undefined;
				this.post();
			}, 40);
		}
	}

	private post(): void {
		const root = this.root();
		void this.view?.webview.postMessage({
			type: 'state',
			messages: this.saved.messages,
			busy: !!this.child || this.starting,
			locked: this.locked(),
			mode: this.saved.mode,
			level: this.level(),
			askFirst: this.askFirst(),
			noFolder: !root,
			context: this.editorContext(root),
			checkpoint: this.lastCheckpoint(),
			off: vscode.workspace.getConfiguration('mentor.ai').get<string>('provider', 'claude') === 'off',
		});
	}

	private save(): void {
		// Keep the last 100 messages per folder; the full conversation stays in Claude Code's own session
		void this.context.workspaceState.update(SAVE_KEY, { ...this.saved, messages: this.saved.messages.slice(-100) });
		this.schedulePost();
	}

	private newChat(): void {
		this.stop();
		this.saved = { messages: [], mode: this.saved.mode };
		this.starting = false;
		this.pointers = [];
		this.drawPointers();
		this.save();
	}

	private stop(): void {
		if (this.child) {
			this.stopped = true;
			this.child.kill();
		}
	}

	private async allowed(): Promise<boolean> {
		if (this.context.workspaceState.get<boolean>('mentor.askAllowed') || !vscode.workspace.getConfiguration('mentor.ai').get<boolean>('confirmBeforeSending', true)) {
			return true;
		}
		const choice = await vscode.window.showWarningMessage('Start Ask with your Claude Code?', {
			modal: true,
			detail: 'Ask runs your own Claude Code login in this folder. To answer, it reads files here and sends them to Claude, which counts against your subscription. It can\'t run commands or hooks, or use the web, and it changes files only in Build mode after you click Approve and Write.',
		}, 'Start Ask');
		if (choice) {
			await this.context.workspaceState.update('mentor.askAllowed', true);
		}
		return !!choice;
	}

	private async checkpointAction(action: string): Promise<void> {
		switch (action) {
			case 'confirm': return this.send('This approach makes sense to me; move to the next piece.');
			case 'approve': return this.send('Approved. Write the code for this step.', true);
			case 'skip': return this.send('Skip the checkpoints and implement it.', true);
		}
	}

	private async send(text: string, write = false): Promise<void> {
		if (this.child || this.starting) {
			return;
		}
		if (this.locked()) {
			void vscode.window.showInformationMessage('Mentor: answer the waiting prediction first. Ask could give it away.');
			return;
		}
		const root = this.root();
		if (!root) {
			void vscode.window.showInformationMessage('Mentor: open a folder first, so Ask knows which code you mean.');
			return;
		}
		// Claude Code reads the project's files and CLAUDE.md, which an untrusted folder may have written to steer it
		if (!vscode.workspace.isTrusted) {
			void vscode.commands.executeCommand('workbench.trust.manage');
			void vscode.window.showInformationMessage('Mentor: trust this folder first. Ask lets Claude Code read the project\'s files.');
			return;
		}
		if (vscode.workspace.getConfiguration('mentor.ai').get<string>('provider', 'claude') === 'off') {
			void vscode.window.showInformationMessage('Mentor: AI is switched off (mentor.ai.provider).');
			return;
		}
		this.starting = true;
		this.schedulePost();
		const ok = await this.allowed();
		this.starting = false;
		// A replay may have started while the consent box was open
		if (!ok || this.child || this.locked()) {
			this.schedulePost();
			return;
		}
		// Edits only in Build mode, and only on a turn the person approved
		write = write && this.saved.mode === 'build';
		const ctx = this.editorContext(root);
		this.saved.messages.push({ role: 'user', text });
		const answer: Message = { role: 'assistant', text: '', steps: [] };
		this.saved.messages.push(answer);
		this.pointers = [];
		this.drawPointers();
		this.save();

		// A session belongs to one folder; switching folders starts a new one
		if (this.saved.root !== root) {
			this.saved.sessionId = undefined;
			this.saved.root = root;
		}
		const first = !this.saved.sessionId;
		const sessionId = this.saved.sessionId ?? randomUUID();
		const model = this.config().get<string>('model', '') || vscode.workspace.getConfiguration('mentor.ai').get<string>('model', '') || 'sonnet';
		const args = [
			'-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
			'--model', model,
			// No settings files, hooks or MCP servers: nothing can run a command. CLAUDE.md still guides it.
			'--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--strict-mcp-config',
			'--append-system-prompt', systemPrompt({ mode: this.saved.mode, level: this.level(), askFirst: this.askFirst() }),
			...(first ? ['--session-id', sessionId] : ['--resume', sessionId]),
			...toolFlags(write),
		];
		this.stopped = false;
		const edited = new Set<string>();
		let buffer = '';
		let stderr = '';
		let done: { isError: boolean; result: string; denied: string[] } | undefined;
		const child = spawn('claude', args, { cwd: root, env: process.env });
		this.child = child;
		const onLine = (line: string) => {
			const event = parseStreamLine(line);
			if (!event) {
				return;
			}
			if (event.kind === 'session') {
				// Saved only once Claude Code has started the session, so a failed first try starts fresh next time
				this.saved.sessionId = event.sessionId;
			} else if (event.kind === 'text') {
				answer.text += event.text;
			} else if (event.kind === 'tools') {
				for (const tool of event.tools) {
					answer.steps!.push(toolLabel(tool.name, tool.input, root));
					const file = editedFile(tool.name, tool.input);
					if (file) {
						edited.add(path.resolve(root, file));
					}
				}
			} else if (event.kind === 'done') {
				done = event;
				if (!answer.text.trim() && event.result) {
					answer.text = event.result;
				}
			}
			this.schedulePost();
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
		child.stdin!.end(contextNote(ctx) + text);
		await new Promise<void>(resolve => {
			child.on('error', err => {
				answer.error = `Could not start Claude Code ("claude"). Is it installed and logged in? (${err.message})`;
				resolve();
			});
			child.on('close', code => {
				if (buffer.trim()) {
					onLine(buffer);
				}
				if (this.stopped) {
					answer.error = 'Stopped.';
				} else if (!answer.error && (code !== 0 || done?.isError)) {
					const why = (done?.result || stderr).trim().split('\n').slice(-2).join(' ');
					answer.error = `Claude Code stopped with an error${why ? `: ${why}` : ''}.`;
				}
				if (done?.denied.length) {
					answer.steps!.push(`Not allowed here: ${[...new Set(done.denied)].join(', ')}`);
				}
				resolve();
			});
		});
		this.child = undefined;
		if (edited.size) {
			answer.files = [...edited].map(f => path.relative(root, f));
			// The approval covered the plan it was shown; say so when Claude touched a file the plan never named
			const plan = [...this.saved.messages].reverse().find(m => m.role === 'assistant' && m !== answer && checkpointOf(m.text) === 'implementation')?.text ?? '';
			const unplanned = answer.files.filter(f => !plan.includes(path.basename(f)));
			if (write && unplanned.length) {
				answer.steps!.push(`Not in the approved plan: ${unplanned.join(', ')}`);
				void vscode.window.showWarningMessage(`Mentor: Claude also changed ${unplanned.join(', ')}, which the approved plan didn't name. Check it in Source Control.`);
			}
			this.onEdited([...edited]);
		}
		this.pointers = codePointers(answer.text);
		this.drawPointers();
		this.save();
		if (this.pointers[0]) {
			void this.reveal(this.pointers[0], true);
		}
	}

	private resolvePointer(p: Pointer): vscode.Uri | undefined {
		const root = this.root();
		if (!root) {
			return undefined;
		}
		const file = path.resolve(root, p.file);
		const rel = path.relative(root, file);
		return !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(file) ? vscode.Uri.file(file) : undefined;
	}

	/** Opens the file an answer points at, with the lines in view. */
	private async reveal(p: Pointer, preserveFocus = false): Promise<void> {
		const uri = this.resolvePointer(p);
		if (!uri) {
			void vscode.window.showInformationMessage(`Mentor: ${p.file} isn't a file in this folder.`);
			return;
		}
		const doc = await vscode.workspace.openTextDocument(uri);
		const last = Math.min(p.end, doc.lineCount) - 1;
		const range = new vscode.Range(Math.min(p.start - 1, last), 0, last, 0);
		await vscode.window.showTextDocument(doc, { preserveFocus, preview: true, selection: preserveFocus ? undefined : new vscode.Range(range.start, range.start) });
		vscode.window.activeTextEditor?.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		this.drawPointers();
	}

	/** Highlights every place the last answer pointed at, in the editors on screen. */
	private drawPointers(): void {
		for (const editor of vscode.window.visibleTextEditors) {
			const mine = this.pointers.filter(p => this.resolvePointer(p)?.fsPath === editor.document.uri.fsPath);
			const ranges = mine.map(p => new vscode.Range(p.start - 1, 0, Math.max(p.start, p.end) - 1, 0)).filter(r => r.start.line < editor.document.lineCount);
			editor.setDecorations(this.pointDeco, ranges);
			editor.setDecorations(this.labelDeco, ranges.slice(0, 1).map(r => {
				const line = editor.document.lineAt(r.start.line);
				return new vscode.Range(line.range.end, line.range.end);
			}));
		}
	}
}
