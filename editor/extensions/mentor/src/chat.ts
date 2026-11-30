/*---------------------------------------------------------------------------------------------
 *  Ask: a chat on the right, like Cursor's, run by the person's own Claude Code.
 *  It knows the open file, the selection and how well the person knows that area; it points at the
 *  real code instead of pasting it; it can start a walkthrough in the code; and when asked to build it
 *  works the VibeWise way: the person decides the design, Claude writes it after approval.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Checkpoint, Level, Pointer, checkpointOf, codePointers, commandWarning, contextNote, editedFile, planFiles, systemPrompt, testCommandOf, toolLabel, withPython, writtenText } from './chatParse';
import { pythonPath } from './recorder';
import { runClaude } from './claude';
import { LEVEL_LABEL, Level as Familiarity, chatNote } from './familiarity';
import { DIAGRAM_TOOL } from './chatParse';
import { Diagram, DiagramView, diagramFrom, hasDiagram, layoutDiagram, parseDiagram, snapDiagram, withoutDiagrams } from './diagram';
import { logWrites, outside, projectLines, relativeTo } from './gitio';
import { MentorAi } from './mentorAi';
import { RunResult, runCommand } from './runCommand';
import { Walkthrough, parseWalkthrough, snapCode, withoutWalkthrough } from './walk';

interface Message {
	role: 'user' | 'assistant';
	text: string;
	/** What Claude Code did while answering: "Reading cart.py". */
	steps?: string[];
	files?: string[];
	error?: string;
	/** Something to say that isn't an error, so it doesn't hide the answer's checkpoint. */
	notice?: string;
	/** A walkthrough this answer carries, to run in the code. */
	walk?: Walkthrough;
	/** Stepped diagrams this answer drew (show_diagram, or a ```diagram block), in the chat. */
	diagrams?: Diagram[];
	/** Claude is writing a show_diagram call right now. */
	drawing?: boolean;
	/** The test command this answer suggested, once the person ran it or said not now. */
	run?: { command: string; state: 'running' | 'done' | 'dismissed'; result?: RunResult };
}

/** One bad diagram mustn't take the chat down with it: it is left out instead. */
function safeLayout(diagram: Diagram): DiagramView | undefined {
	try {
		return layoutDiagram(diagram);
	} catch {
		return undefined;
	}
}

/** A reply as the chat shows it: the walkthrough and diagram data are for the editor, not for reading. */
function shown(text: string): string {
	return withoutDiagrams(withoutWalkthrough(text));
}

interface Saved { sessionId?: string; messages: Message[]; /** The folder the session runs in. */ root?: string; /** Before the chat had one mode: Ask or Build. */ lastMode?: string; mode?: string }

export interface AskHost {
	/** Why Ask can't be used right now: a replay waits for a prediction, or an understanding check is being answered. */
	locked(): 'predict' | 'check' | undefined;
	/** Files Claude Code changed after an approval. */
	onEdited(files: string[]): void;
	familiarityOf(root: string, file: string): { area: string; level: Familiarity } | undefined;
	/** Checks a walkthrough against the files and runs it in the editor; with `since`, only if nothing else started meanwhile. */
	startWalkthrough(root: string, walk: Walkthrough, since?: number): Promise<boolean>;
	/** Changes whenever a walkthrough starts or ends. */
	generation(): number;
	/** The title of the walkthrough on screen, if any. */
	walking(): string | undefined;
}

const SAVE_KEY = 'mentor.ask';
/** Earlier chats in this folder, newest first: each keeps its messages and its Claude Code session. */
const HISTORY_KEY = 'mentor.ask.history';
const HISTORY_MAX = 10;
const ASK_LABEL = '◂ Ask is pointing here';
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];
/** Commands the Ask page may run through its buttons. */
const PAGE_COMMANDS = ['mentor.walkthrough', 'mentor.changeTour', 'mentor.check', 'mentor.map', 'mentor.trace', 'mentor.bugHunt', 'mentor.quiz', 'mentor.ask.build', 'workbench.action.files.openFolder', 'mentor.chooseAi'];

export class AskPanel implements vscode.WebviewViewProvider {
	static readonly viewId = 'mentor.ask';
	private view?: vscode.WebviewView;
	private saved: Saved;
	private child?: ChildProcess;
	/** A send waiting for consent, or starting: blocks a second send. */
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
		after: { margin: '0 0 0 2em', color: new vscode.ThemeColor('editorWarning.foreground') },
	});
	private pointers: Pointer[] = [];
	/** What the mark next to the highlighted lines says. */
	private pointLabel = ASK_LABEL;
	/** The bigger view of a diagram, in a tab beside the code. */
	private diagramPanel?: vscode.WebviewPanel;
	private diagramShown?: { diagram: Diagram; step: number; predict?: boolean; /** A recorded run's folder. */ root?: string };
	/** The folder highlighted lines are in, when it isn't the chat's (a recorded run). */
	private pointRoot?: string;
	/** Stops the test command that is running. */
	private stopRun?: () => void;
	/** The turn running now may write (it was approved): the Building chip stays on while it does. */
	private writing = false;
	private diagramTool?: string;

	constructor(private readonly context: vscode.ExtensionContext, private readonly ai: MentorAi, private readonly host: AskHost) {
		this.saved = context.workspaceState.get<Saved>(SAVE_KEY) ?? { messages: [] };
		// A chat from when there were Ask and Build modes: its Claude session acted in one of them, so the next turn
		// starts a new one, with the recent chat carried over (see send)
		if (this.saved.lastMode || this.saved.mode) {
			this.saved = { messages: this.saved.messages, root: this.saved.root };
		}
		// A run the editor was closed during ended with it
		for (const m of this.saved.messages) {
			if (m.run?.state === 'running') {
				m.run = { command: m.run.command, state: 'done', result: { code: null, output: '', ms: 0, stopped: true } };
			}
		}
		// Chats saved before an answer could hold several diagrams
		for (const m of this.saved.messages as (Message & { diagram?: Diagram })[]) {
			if (m.diagram) {
				m.diagrams = [m.diagram];
				delete m.diagram;
			}
		}
		context.subscriptions.push(
			this.pointDeco, this.labelDeco,
			vscode.window.onDidChangeActiveTextEditor(() => this.schedulePost()),
			vscode.window.onDidChangeTextEditorSelection(e => e.textEditor === vscode.window.activeTextEditor ? this.schedulePost() : undefined),
			vscode.window.onDidChangeVisibleTextEditors(() => this.drawPointers()),
			vscode.workspace.onDidChangeConfiguration(e => e.affectsConfiguration('mentor.ask') || e.affectsConfiguration('mentor.ai') ? this.schedulePost() : undefined),
			{ dispose: () => this.child?.kill() },
			{ dispose: () => this.stopRun?.() },
			{ dispose: () => this.diagramPanel?.dispose() },
			// A walkthrough stop's diagram opens in the same bigger view
			vscode.commands.registerCommand('mentor.diagram.open', (arg: Partial<Diagram> | undefined, how?: { predict?: boolean }) => {
				// Checked again: a command can be run with anything
				const diagram = diagramFrom(arg, typeof arg?.id === 'string' ? arg.id : randomUUID());
				return diagram ? this.openDiagram(diagram, 0, !!how?.predict) : undefined;
			}),
		);
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		const nonce = randomUUID().replace(/-/g, '');
		const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
		const js = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
		const diagramJs = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'diagram.js'));
		const diagramCss = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'diagram.css'));
		view.webview.html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}">
<link rel="stylesheet" href="${diagramCss}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${diagramJs}"></script><script nonce="${nonce}" src="${js}"></script></body></html>`;
		view.webview.onDidReceiveMessage((m: { type: string; predict?: boolean; text?: string; file?: string; start?: number; end?: number; action?: string; command?: string; index?: number; args?: unknown[]; step?: number; id?: string }) => {
			switch (m.type) {
				case 'ready': this.post(); break;
				case 'send': if (m.text?.trim()) { void this.send(m.text.trim()); } break;
				case 'stop': this.stop(); break;
				case 'new': this.newChat(); break;
				case 'history': void this.openHistory(); break;
				case 'askFirst': void this.config().update('askFirst', !this.askFirst(), vscode.ConfigurationTarget.Global); break;
				case 'level': void this.config().update('level', LEVELS[(LEVELS.indexOf(this.level()) + 1) % LEVELS.length], vscode.ConfigurationTarget.Global); break;
				case 'point': if (m.file && m.start) { void this.reveal({ file: m.file, start: m.start, end: m.end ?? m.start }); } break;
				case 'checkpoint': if (m.action) { void this.checkpointAction(m.action); } break;
				case 'runTests': if (typeof m.index === 'number' && typeof m.text === 'string') { void this.runTests(m.index, m.text); } break;
				case 'runDismiss': {
					const message = typeof m.index === 'number' ? this.saved.messages[m.index] : undefined;
					const command = message && this.suggestedCommand(m.index!);
					if (message && command) {
						message.run = { command, state: 'dismissed' };
						this.save();
					}
					break;
				}
				case 'runAsk': if (typeof m.index === 'number') { void this.askAboutRun(m.index); } break;
				case 'command': if (m.command && PAGE_COMMANDS.includes(m.command)) { void vscode.commands.executeCommand(m.command, ...(Array.isArray(m.args) ? m.args : [])); } break;
				case 'walk': {
					const walk = typeof m.index === 'number' ? this.saved.messages[m.index]?.walk : undefined;
					const root = this.saved.root;
					if (walk && root) {
						void this.host.startWalkthrough(root, walk);
					}
					break;
				}
				case 'diagramStep': {
					const diagram = this.diagramById(m.id);
					if (diagram && typeof m.step === 'number') {
						this.showStep(diagram, m.step);
						// The bigger view of the same diagram follows
						if (this.diagramPanel && this.diagramShown?.diagram.id === diagram.id) {
							void this.diagramPanel.webview.postMessage({ type: 'step', step: m.step });
						}
					}
					break;
				}
				case 'diagramWhy': {
					const diagram = this.diagramById(m.id);
					if (diagram && typeof m.step === 'number') {
						void this.askWhy(diagram, m.step);
					}
					break;
				}
				case 'diagramOpen': {
					const diagram = this.diagramById(m.id);
					if (diagram) {
						// The bigger view guesses if the card was guessing
						this.openDiagram(diagram, typeof m.step === 'number' ? m.step : 0, m.predict === true);
					}
					break;
				}
				case 'tourOfChange': {
					const message = typeof m.index === 'number' ? this.saved.messages[m.index] : undefined;
					const root = this.saved.root;
					if (message?.files?.length && root) {
						void vscode.commands.executeCommand('mentor.changeTour', { scope: 'working', files: message.files.map(f => path.resolve(root, f)), session: this.saved.sessionId });
					}
					break;
				}
			}
		});
		view.onDidDispose(() => this.view = undefined);
	}

	/** Opens Ask with a question about the selection already started. */
	async askAbout(): Promise<void> {
		const ctx = this.editorContext(this.ai.root());
		await vscode.commands.executeCommand(`${AskPanel.viewId}.focus`);
		const text = ctx.file && ctx.selection ? `Explain ${ctx.selection[0] === ctx.selection[1] ? `line ${ctx.selection[0]}` : `lines ${ctx.selection[0]} to ${ctx.selection[1]}`} of ${ctx.file}: ` : '';
		void this.view?.webview.postMessage({ type: 'focusInput', text });
	}

	/** Opens Ask with "I want to build" typed in, for the person to finish: nothing is sent yet. */
	async startBuild(): Promise<void> {
		await vscode.commands.executeCommand(`${AskPanel.viewId}.focus`);
		void this.view?.webview.postMessage({ type: 'focusInput', text: 'I want to build ' });
	}

	/** Called when something Ask shows has changed: the replay's predictions, a check, the map's colors. */
	refresh(): void {
		this.schedulePost();
	}


	/** Takes the "Ask is pointing here" marks away, when a walkthrough takes the code over. */
	clearPointers(): void {
		this.pointers = [];
		this.drawPointers();
	}

	/** For tests: what the page is showing. */
	state() {
		return this.pageState();
	}

	private config() {
		return vscode.workspace.getConfiguration('mentor.ask');
	}
	private level(): Level {
		return this.ai.level() as Level;
	}
	private askFirst(): boolean {
		return this.config().get<boolean>('askFirst', true);
	}

	private editorContext(root: string | undefined): { file?: string; selection?: [number, number] } {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.uri.scheme !== 'file' || !root) {
			return {};
		}
		const rel = path.relative(root, editor.document.uri.fsPath);
		if (outside(rel)) {
			return {};
		}
		const sel = editor.selection;
		return { file: rel.split(path.sep).join('/'), selection: sel.isEmpty ? undefined : [sel.start.line + 1, sel.end.line + (sel.end.character === 0 && sel.end.line > sel.start.line ? 0 : 1)] };
	}

	private lastCheckpoint(): Checkpoint | undefined {
		const last = this.saved.messages[this.saved.messages.length - 1];
		// Read from what the person sees: a heading inside a diagram's data never makes an Approve button
		return !this.child && !this.starting && last?.role === 'assistant' && !last.error ? checkpointOf(shown(last.text)) : undefined;
	}

	private schedulePost(): void {
		if (!this.postTimer) {
			this.postTimer = setTimeout(() => {
				this.postTimer = undefined;
				this.post();
			}, 40);
		}
	}

	private pageState() {
		const root = this.ai.root();
		const context = this.editorContext(root);
		const fam = root && context.file ? this.host.familiarityOf(root, context.file) : undefined;
		const busy = !!this.child || this.starting || !!this.stopRun;
		const lastIndex = this.saved.messages.length - 1;
		const suggested = busy ? undefined : this.suggestedCommand(lastIndex);
		return {
			type: 'state',
			diagramOpen: this.diagramPanel ? this.diagramShown?.diagram.title : undefined,
			diagramTool: this.diagramTool,
			messages: this.saved.messages.map((m, i) => ({
				role: m.role, steps: m.steps, files: m.files, error: m.error, notice: m.notice,
				// A walkthrough's JSON is for the editor, not for reading
				text: m.role === 'assistant' ? shown(m.text) : m.text,
				preparing: busy && i === this.saved.messages.length - 1 && /```walkthrough/.test(m.text),
				drawing: busy && i === this.saved.messages.length - 1 && (hasDiagram(m.text) || !!m.drawing),
				diagrams: (m.diagrams ?? []).map(safeLayout).filter(Boolean),
				walk: m.walk ? { title: m.walk.title, stops: m.walk.stops.length, files: new Set(m.walk.stops.map(s => s.file)).size, running: this.host.walking() === m.walk.title } : undefined,
				canTour: m.role === 'assistant' && !!m.files?.length,
				run: m.run && m.run.state !== 'dismissed' ? { command: m.run.command, running: m.run.state === 'running', ...m.run.result, failed: !!m.run.result && m.run.result.code !== 0 } : undefined,
				suggest: i === lastIndex && suggested ? { command: suggested, warning: commandWarning(suggested) } : undefined,
			})),
			busy,
			locked: this.host.locked(),
			building: !!this.lastCheckpoint() || (busy && this.writing),
			level: this.level(),
			askFirst: this.askFirst(),
			noFolder: !root,
			context,
			familiarity: fam ? { area: fam.area, level: fam.level, label: LEVEL_LABEL[fam.level].toLowerCase() } : undefined,
			checkpoint: this.lastCheckpoint(),
			off: this.ai.off(),
		};
	}

	private post(): void {
		void this.view?.webview.postMessage(this.pageState());
	}

	private save(): void {
		// Keep the last 100 messages per folder; the full conversation stays in Claude Code's own session
		void this.context.workspaceState.update(SAVE_KEY, { ...this.saved, messages: this.saved.messages.slice(-100) });
		this.schedulePost();
	}

	newChat(): void {
		this.stop();
		this.keepInHistory();
		this.switchTo({ messages: [] });
	}

	/** The chat on screen goes into Recent Chats (if it has anything in it), so + New doesn't lose it. */
	private keepInHistory(): void {
		if (!this.saved.messages.some(m => m.role === 'user')) {
			return;
		}
		const history = this.context.workspaceState.get<Saved[]>(HISTORY_KEY) ?? [];
		const kept = history.filter(h => !(h.sessionId && h.sessionId === this.saved.sessionId));
		void this.context.workspaceState.update(HISTORY_KEY, [{ ...this.saved, messages: this.saved.messages.slice(-100) }, ...kept].slice(0, HISTORY_MAX));
	}

	private switchTo(chat: Saved): void {
		// The old chat's diagram doesn't stay open, pointing at code (a walkthrough stop's diagram does)
		if (this.diagramById(this.diagramShown?.diagram.id)) {
			this.diagramPanel?.dispose();
			this.diagramShown = undefined;
		}
		this.saved = chat;
		this.pointers = [];
		this.drawPointers();
		this.save();
	}

	/** For tests: how many earlier chats are kept. */
	historyCount(): number {
		return (this.context.workspaceState.get<Saved[]>(HISTORY_KEY) ?? []).length;
	}

	/** Recent Chats: pick an earlier chat to go back to; it carries on in its own Claude Code session. */
	async openHistory(): Promise<void> {
		if (this.child || this.starting || this.stopRun) {
			void vscode.window.showInformationMessage('Mentor: wait for the answer to finish (or stop it) first.');
			return;
		}
		const history = this.context.workspaceState.get<Saved[]>(HISTORY_KEY) ?? [];
		if (!history.length) {
			void vscode.window.showInformationMessage('Mentor: no earlier chats in this folder yet. "+ New" keeps the current one here.');
			return;
		}
		const picked = await vscode.window.showQuickPick(history.map((h, i) => {
			const first = h.messages.find(m => m.role === 'user')?.text.replace(/\s+/g, ' ') ?? 'Chat';
			return { label: first.length > 70 ? `${first.slice(0, 69)}…` : first, description: `${h.messages.length} message${h.messages.length === 1 ? '' : 's'}`, index: i };
		}), { title: 'Recent Chats', placeHolder: 'Go back to an earlier chat in this folder' });
		if (!picked) {
			return;
		}
		const chosen = history[picked.index];
		this.stop();
		this.keepInHistory();
		// The chosen one leaves the list while it is on screen
		const rest = (this.context.workspaceState.get<Saved[]>(HISTORY_KEY) ?? []).filter(h => h !== chosen && !(h.sessionId && h.sessionId === chosen.sessionId && h.messages.length === chosen.messages.length));
		await this.context.workspaceState.update(HISTORY_KEY, rest);
		this.switchTo(chosen);
	}

	/** Stops a reply or a test run in progress (also when an understanding check opens). */
	stop(): void {
		this.stopRun?.();
		if (this.child) {
			this.stopped = true;
			this.child.kill();
		}
	}

	/** A checkpoint button: only for the checkpoint the last answer really ends on. */
	async checkpointAction(action: string): Promise<void> {
		const waiting = this.lastCheckpoint();
		switch (action) {
			case 'confirm': return waiting === 'design' ? this.send('This approach makes sense to me; move to the next piece.') : undefined;
			case 'approve': return waiting === 'implementation' ? this.send('Approved. Write the code for this step.', true, await this.testFilesNote()) : undefined;
			// Skipping the checkpoints still writes only the files this plan names
			case 'skip': return waiting === 'implementation' ? this.send('Approved. Write the code for this step, and skip the checkpoints for the rest of this task (I still approve each write).', true, await this.testFilesNote()) : undefined;
		}
	}

	/** The project's test files, found by the editor, so the report can suggest a run instead of saying there are none. */
	private async testFilesNote(): Promise<string> {
		const files = await vscode.workspace.findFiles('**/{test_*.py,*_test.py,*_test.go,*.test.ts,*.test.tsx,*.test.js,*.test.jsx,*.test.mjs,*.spec.ts,*.spec.tsx,*.spec.js,*.spec.jsx,*Test.java,*_spec.rb}', '**/{node_modules,.venv,venv,dist,build,out,.git}/**', 12).then(found => found, () => []);
		const root = this.ai.root();
		return files.length && root ? `(The editor found these test files in the project: ${files.map(f => relativeTo(root, f.fsPath)).join(', ')}.)` : '';
	}

	/** The test command the answer at `index` suggests, while it can still be run: the latest answer, in Build, not run yet. */
	private suggestedCommand(index: number): string | undefined {
		const m = this.saved.messages[index];
		// Only an answer that wrote code suggests a run: a reply that quotes a file or test output doesn't
		if (!m || index !== this.saved.messages.length - 1 || m.role !== 'assistant' || m.error || m.run || !m.files?.length) {
			return undefined;
		}
		const command = testCommandOf(shown(m.text));
		// Shown as it will run: a Python test command uses the project's Python, as replays do
		const folder = command && this.saved.root ? vscode.workspace.getWorkspaceFolder(vscode.Uri.file(this.saved.root)) : undefined;
		return command && folder ? withPython(command, pythonPath(folder)) : command;
	}

	/** Runs the suggested test command once, because the person clicked Run It Once on it. Claude doesn't run it. */
	async runTests(index: number, shownCommand: string): Promise<void> {
		const command = this.suggestedCommand(index);
		const root = this.saved.root;
		// Exactly what the card showed, in the chat's own folder, still trusted
		if (!command || command !== shownCommand || !root || root !== this.ai.root() || !vscode.workspace.isTrusted || this.ai.off() || this.child || this.starting || this.stopRun) {
			return;
		}
		if (this.host.locked()) {
			void vscode.window.showInformationMessage('Mentor: finish the understanding check or the waiting prediction first.');
			return;
		}
		const message = this.saved.messages[index];
		message.run = { command, state: 'running' };
		this.save();
		const result = await runCommand(command, root, { onStart: stop => this.stopRun = stop });
		this.stopRun = undefined;
		message.run = { command, state: 'done', result };
		this.save();
	}

	/** Sends a failed run's output to Claude, when the person asks: they read it first. */
	private async askAboutRun(index: number): Promise<void> {
		const run = this.saved.messages[index]?.run;
		if (!run?.result || run.result.code === 0) {
			return;
		}
		const r = run.result;
		const how = r.timedOut ? 'it was stopped after 5 minutes' : r.stopped ? 'I stopped it' : `it exited with code ${r.code}`;
		await this.send(`I ran \`${run.command}\` and it failed. What does the output tell us?`, false,
			`(The editor ran the command in the project folder for the person; ${how}. The end of its output:\n\`\`\`\n${r.output.slice(-6000)}\n\`\`\`\nExplain what failed and why, pointing at the lines. If code needs to change, that is a new Implementation checkpoint.)`);
	}

	/** Sends a message. `write` lets Claude edit files this turn: only from an approval button. `context` goes to Claude but isn't shown. */
	async send(text: string, write = false, context = ''): Promise<void> {
		if (this.child || this.starting || this.stopRun) {
			return;
		}
		const locked = this.host.locked();
		if (locked) {
			void vscode.window.showInformationMessage(locked === 'check' ? 'Mentor: finish or close the understanding check first. Its answers have to be your own.' : 'Mentor: answer the waiting prediction first. Ask could give it away.');
			return;
		}
		this.starting = true;
		this.schedulePost();
		const ok = await this.ai.allowed();
		const root = this.ai.root();
		this.starting = false;
		// A replay or a check may have started while the consent box was open
		if (!ok || !root || this.child || this.host.locked()) {
			this.schedulePost();
			return;
		}
		// Edits only on a turn the person approved (write comes only from Approve and Write, or Skip checkpoints)
		const ctx = this.editorContext(root);
		const fam = ctx.file ? this.host.familiarityOf(root, ctx.file) : undefined;
		this.saved.messages.push({ role: 'user', text });
		const answer: Message = { role: 'assistant', text: '', steps: [] };
		this.saved.messages.push(answer);
		this.pointers = [];
		this.drawPointers();
		// An approval is for the folder its plan was made in: approving from a file in another folder writes nothing
		if (write && this.saved.root && this.saved.root !== root) {
			this.saved.messages.splice(-2);
			void vscode.window.showWarningMessage(`Mentor: this plan was made for ${path.basename(this.saved.root)}. Open a file in that folder, then approve it.`);
			this.save();
			return;
		}
		// A session belongs to one folder; switching folders starts a new one, without the other folder's chat
		const otherFolder = !!this.saved.root && this.saved.root !== root;
		if (this.saved.root !== root) {
			this.saved.sessionId = undefined;
			this.saved.root = root;
		}
		this.save();

		// An approval (Approve and Write, or Skip checkpoints) covers the files its plan named, and Claude Code refuses
		// edits anywhere else.
		// The plan is the answer the approval was given on: the one just before it, never an older one
		const before = this.saved.messages[this.saved.messages.length - 3];
		const plan = write && before?.role === 'assistant' && !before.error && checkpointOf(shown(before.text)) === 'implementation' ? before.text : undefined;
		// A diagram's file names are for highlighting, not for permission to change them
		const writeFiles = plan ? planFiles(shown(plan), f => fs.existsSync(path.join(root, f))) : undefined;
		// An approval is for the files the plan names: a plan that names none approves nothing (checked before anything about the session changes)
		if (write && !writeFiles?.length) {
			answer.error = 'The plan didn\'t name the files it would change, so nothing was sent to Claude or written. Ask Claude for an Implementation checkpoint that lists each file.';
			this.save();
			return;
		}

		// No Claude session for a chat that has earlier messages (saved from when there were two modes, or its first turn
		// failed): the new session gets the recent chat, and on an approval the whole plan it approves
		let switched = '';
		if (!this.saved.sessionId && !otherFolder && this.saved.messages.length > 2) {
			const recent = this.saved.messages.slice(0, -2).slice(-6).map(m => `${m.role === 'user' ? 'Them' : 'You'}: ${m === before && plan ? shown(m.text).slice(0, 12_000) : shown(m.text).replace(/\s+/g, ' ').slice(0, 600)}`).join('\n');
			switched = `(Earlier in this chat:\n${recent})\n\n`;
		}
		const resume = this.saved.sessionId;
		// A new session hears where the tests are, so a plan doesn't say there are none (Claude often doesn't look)
		const tests = resume || context ? '' : await this.testFilesNote();
		this.stopped = false;
		this.starting = true; // until the process exists
		const edited = new Map<string, string>(); // absolute file -> the text written
		let afterTool = false;
		const since = this.host.generation();
		this.writing = write;
		const result = await runClaude({
			cwd: root,
			prompt: switched + contextNote(ctx) + text + (context || tests ? `\n\n${context || tests}` : ''),
			system: systemPrompt({ level: this.level(), askFirst: this.askFirst(), familiarity: chatNote(fam?.area, fam?.level) }),
			model: this.ai.model(),
			resume, sessionId: resume ? undefined : randomUUID(),
			write, writeFiles,
			timeoutMs: 600_000,
			diagrams: true,
			projectNotes: true,
			onStart: child => {
				this.child = child;
				this.starting = false;
			},
			onEvent: event => {
				if (event.kind === 'session') {
					// Saved only once Claude Code has started the session, so a failed first try starts fresh next time
					this.saved.sessionId = event.sessionId;
					// Kept for checks: "connected" when the show_diagram tool is there; otherwise the ```diagram block is the way
					this.diagramTool = event.diagramTool;
				} else if (event.kind === 'text') {
					// Text that resumes after Claude used a tool starts a new paragraph
					if (afterTool && answer.text.trim() && !/\n\s*$/.test(answer.text)) {
						answer.text += '\n\n';
					}
					afterTool = false;
					answer.text += event.text;
				} else if (event.kind === 'toolStart') {
					answer.drawing = event.name === DIAGRAM_TOOL || answer.drawing;
				} else if (event.kind === 'tools') {
					afterTool = true;
					for (const tool of event.tools) {
						answer.steps!.push(toolLabel(tool.name, tool.input, root));
						// A diagram shows as soon as Claude has drawn it, mid-answer
						if (tool.name === DIAGRAM_TOOL) {
							const diagram = diagramFrom(tool.input, randomUUID());
							answer.drawing = undefined;
							// A few per answer: more is noise (or something in the project asking for it)
							if (diagram && (answer.diagrams?.length ?? 0) < 4) {
								answer.diagrams = [...answer.diagrams ?? [], snapDiagram(diagram, snapCode(projectLines(root)))];
							}
						}
						const file = editedFile(tool.name, tool.input);
						if (file) {
							const full = path.join(root, relativeTo(root, file));
							edited.set(full, `${edited.get(full) ?? ''}${writtenText(tool.input)}\n`);
						}
					}
				}
				this.schedulePost();
			},
		});
		this.child = undefined;
		this.starting = false;
		this.writing = false;
		if (!answer.text.trim() && result.text) {
			answer.text = result.text;
		}
		if (this.stopped) {
			answer.error = 'Stopped.';
		} else if (result.error) {
			answer.error = result.error;
		}
		if (result.denied.length) {
			const blocked = [...new Set(result.denied)].map(d => d.replace(/ (\/\S+)$/, (_m, f: string) => ` ${relativeTo(root, f)}`));
			answer.steps!.push(`Blocked: ${blocked.join(', ')}`);
			const edits = blocked.filter(b => /^(Edit|Write|MultiEdit) /.test(b)).map(b => b.replace(/^\w+ /, ''));
			if (writeFiles && edits.length) {
				void vscode.window.showWarningMessage(`Mentor: Claude tried to change ${edits.join(', ')}, which the approved plan didn't name, and it was blocked. If it's needed, ask Claude to add it to a new checkpoint.`);
			}
		}
		if (edited.size) {
			answer.files = [...edited.keys()].map(f => relativeTo(root, f));
			// Remembered so a reasoning card on these lines can ask this session why, instead of guessing
			if (this.saved.sessionId) {
				logWrites(root, [...edited.entries()].map(([file, written]) => ({ file: relativeTo(root, file), session: this.saved.sessionId!, time: Date.now(), text: written })));
			}
			// Notes that steer every later answer: worth knowing they changed
			const notes = answer.files.filter(f => /^(CLAUDE(\.local)?\.md|\.claude\/.*\.md)$/.test(f.split(path.sep).join('/')));
			if (notes.length) {
				answer.steps!.push(`Changed project notes: ${notes.join(', ')}`);
				void vscode.window.showWarningMessage(`Mentor: Claude changed ${notes.join(', ')}. These notes guide every later answer here; check them in Source Control.`);
			}
			this.host.onEdited([...edited.keys()]);
		}
		// A walkthrough in the answer runs in the code; a diagram is drawn in the chat, and its steps point at the code
		answer.walk = /```walkthrough/.test(answer.text) && !answer.error ? parseWalkthrough(withoutDiagrams(answer.text), 'tour') : undefined;
		// A ```diagram block is the fallback when the tool isn't there
		const block = hasDiagram(answer.text) && !answer.error ? parseDiagram(answer.text, randomUUID()) : undefined;
		if (block) {
			answer.diagrams = [...answer.diagrams ?? [], snapDiagram(block, snapCode(projectLines(root)))];
		} else if (hasDiagram(answer.text) && !answer.error) {
			answer.notice = 'Claude\'s diagram couldn\'t be read, so it isn\'t shown. Ask again for it.';
		}
		answer.drawing = undefined;
		this.pointers = answer.walk ? [] : codePointers(shown(answer.text));
		this.pointLabel = ASK_LABEL;
		this.pointRoot = undefined;
		this.drawPointers();
		this.save();
		if (answer.diagrams?.length) {
			// A diagram wins over a walkthrough sent with it: the tour waits on its Start button
			this.showStep(answer.diagrams[0], 0);
		} else if (answer.walk) {
			await this.host.startWalkthrough(root, answer.walk, since);
		} else if (this.pointers[0]) {
			void this.reveal(this.pointers[0], true);
		}
	}

	private resolvePointer(p: Pointer): vscode.Uri | undefined {
		// A recorded run's lines are in the recording's folder, which may not be the chat's
		const root = this.pointRoot ?? this.saved.root ?? this.ai.root();
		if (!root) {
			return undefined;
		}
		const file = path.resolve(root, p.file);
		// Checked after following links, so a link in the project can't lead a citation outside it
		return fs.existsSync(file) && !outside(relativeTo(root, file)) ? vscode.Uri.file(file) : undefined;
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
		const editor = await vscode.window.showTextDocument(doc, { preserveFocus, preview: true, viewColumn: this.codeColumn(), selection: preserveFocus ? undefined : new vscode.Range(range.start, range.start) });
		editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		this.drawPointers();
	}

	/** Where code opens: never over the bigger diagram view, so the diagram and its lines are side by side. */
	private codeColumn(): vscode.ViewColumn | undefined {
		const diagram = this.diagramPanel?.viewColumn;
		if (!diagram) {
			return undefined;
		}
		return vscode.window.visibleTextEditors.find(e => e.viewColumn && e.viewColumn !== diagram)?.viewColumn ?? (diagram === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
	}

	private diagramById(id: string | undefined): Diagram | undefined {
		return id ? this.saved.messages.flatMap(m => m.diagrams ?? []).find(d => d.id === id) : undefined;
	}

	/** "Why?" on a step: asks about it in the chat, with the step's words and lines. */
	private async askWhy(diagram: Diagram, step: number): Promise<void> {
		const s = diagram.steps[step];
		if (!s) {
			return;
		}
		await vscode.commands.executeCommand(`${AskPanel.viewId}.focus`);
		const where = s.code ? ` [[${s.code.file}:${s.code.start}${s.code.end > s.code.start ? `-${s.code.end}` : ''}]]` : '';
		// Claude's own words come back quoted and short; this turn never writes files
		const said = s.text.replace(/\s+/g, ' ').slice(0, 300);
		await this.send(`Why does step ${step + 1} of the diagram "${diagram.title.slice(0, 60)}" happen this way? The step says: "${said}"${where}`);
	}

	/** Highlights the lines a diagram's step is about. Not while a walkthrough has the code. */
	private showStep(diagram: Diagram, step: number): void {
		const code = diagram.steps[step]?.code;
		if (this.diagramShown?.diagram.id === diagram.id) {
			this.diagramShown.step = step;
		}
		if (!code || this.host.walking()) {
			return;
		}
		this.pointers = [code];
		this.pointRoot = this.diagramShown?.diagram.id === diagram.id ? this.diagramShown.root : undefined;
		this.pointLabel = `◂ ${diagram.title}: step ${step + 1} of ${diagram.steps.length}`;
		void this.reveal(code, true);
	}

	/** A diagram the editor built from a recorded run (not from Claude), shown in the bigger view. */
	openRecorded(diagram: Diagram, root: string): void {
		this.openDiagram(diagram, 0, false, root);
	}

	/** Closes the bigger diagram view: a prediction or a check is starting, and a diagram could give answers away. */
	closeDiagram(): void {
		this.diagramPanel?.dispose();
		this.diagramShown = undefined;
	}

	/** Shows a diagram bigger, in a tab beside the code, at the step the chat card is on. */
	private openDiagram(diagram: Diagram, step: number, predict = false, root?: string): void {
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		this.diagramShown = { diagram, step, predict, root };
		const show = () => void this.diagramPanel?.webview.postMessage({ type: 'show', view: this.diagramShown && safeLayout(this.diagramShown.diagram), step: this.diagramShown?.step ?? 0, predict: this.diagramShown?.predict, canAsk: !this.host.locked() });
		if (this.diagramPanel) {
			this.diagramPanel.title = `Diagram: ${diagram.title}`;
			this.diagramPanel.reveal(undefined, true);
			show();
			return;
		}
		// Opened beside the code without taking the keyboard from it, so a walkthrough's keys keep working
		const panel = this.diagramPanel = vscode.window.createWebviewPanel('mentor.diagram', `Diagram: ${diagram.title}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, localResourceRoots: [media] });
		const nonce = randomUUID().replace(/-/g, '');
		const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file));
		panel.webview.html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${uri('chat.css')}">
<link rel="stylesheet" href="${uri('diagram.css')}">
</head><body data-page="diagram"><div id="root"></div><script nonce="${nonce}" src="${uri('diagram.js')}"></script></body></html>`;
		panel.webview.onDidReceiveMessage((m: { type: string; id?: string; step?: number; file?: string; start?: number; end?: number; outcome?: string }) => {
			const shown = this.diagramShown;
			if (m.type === 'ready') {
				show();
			} else if (m.type === 'step' && shown && m.id === shown.diagram.id && typeof m.step === 'number') {
				this.showStep(shown.diagram, m.step);
				// The chat's card follows the bigger view
				void this.view?.webview.postMessage({ type: 'diagramStep', id: shown.diagram.id, step: m.step });
			} else if (m.type === 'move' && shown && m.id === shown.diagram.id) {
				// A check's walkthrough keeps the score for the reviewer note
				void vscode.commands.executeCommand('mentor.walk.diagramMove', m.id, m.step, m.outcome);
			} else if (m.type === 'why' && shown && m.id === shown.diagram.id && typeof m.step === 'number') {
				void this.askWhy(shown.diagram, m.step);
			} else if (m.type === 'point' && m.file && m.start) {
				this.pointRoot = shown?.root;
				void this.reveal({ file: m.file, start: m.start, end: m.end ?? m.start }, true);
			}
		});
		panel.onDidDispose(() => this.diagramPanel = undefined);
	}

	/** Highlights every place the last answer pointed at, in the editors on screen. */
	private drawPointers(): void {
		for (const editor of vscode.window.visibleTextEditors) {
			const mine = this.pointers.filter(p => this.resolvePointer(p)?.fsPath === editor.document.uri.fsPath);
			const ranges = mine.map(p => new vscode.Range(p.start - 1, 0, Math.max(p.start, p.end) - 1, 0)).filter(r => r.start.line < editor.document.lineCount);
			editor.setDecorations(this.pointDeco, ranges);
			editor.setDecorations(this.labelDeco, ranges.slice(0, 1).map(r => {
				const line = editor.document.lineAt(r.start.line);
				return { range: new vscode.Range(line.range.end, line.range.end), renderOptions: { after: { contentText: this.pointLabel } } };
			}));
		}
	}
}
