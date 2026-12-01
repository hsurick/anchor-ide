/*---------------------------------------------------------------------------------------------
 *  What starts a walkthrough: a codebase tour, a trace, a change tour, a reasoning card for one
 *  changed place, the understanding check before a pull request, and the write-it-yourself exercise.
 *  Each asks Claude Code for stops, checks them against the real files, and hands them to the Walker.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { CheckRecord, Hunk, changeTour, checkPrompt, checkStops, groupPrompt, hunksForPrompt, parseDiff, reviewerNote, whyPrompt, whyStop, writerOf } from './diff';
import { LEVEL_WORD, areaScore, loadEvents, logEvents, privateFolder, writePrivate } from './familiarity';
import { Scope, changes, git, loadWrites, outside, projectLines, relativeTo } from './gitio';
import { MentorAi } from './mentorAi';
import { postMarkdown } from './share';
import { snapDiagram } from './diagram';
import { scratchNote } from './bugPlant';
import { Stop, Walkthrough, familiarityNote, functionRange, parseWalkthrough, quizPrompt, snapCode, snapStops, tourPrompt, tracePrompt } from './walk';
import { WalkHandlers, WalkState, Walker } from './walkthrough';

const rel = relativeTo;

export class Producers implements vscode.Disposable {
	private readonly subscriptions: vscode.Disposable[] = [];
	private exerciseState?: { scratch: vscode.Uri; original: string; file: string; root: string; name: string; given: number; /** Characters that arrived in one go (a paste, a snippet), not typed; and how many the copy started with. */ bulk: number; start: number };
	private readonly originals = new Map<string, string>();
	private readonly compareItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
	private lastCheck?: { root: string; markdown: string; record: CheckRecord };
	/** For tests: where the last reviewer note was saved. */
	lastNoteFile?: string;
	/** Lines changed since the last commit, per file, for the "why was this changed?" hover. */
	private readonly changedCache = new Map<string, { version: number; at: number; hunks: Hunk[] }>();

	constructor(private readonly ai: MentorAi, private readonly walker: Walker, /** A test replay is running or recording. */ private readonly busy: () => boolean = () => false, /** Stops an Ask turn in progress. */ private readonly stopAsk: () => void = () => undefined) {
		this.compareItem.text = '$(diff) Compare with the Original';
		this.compareItem.command = 'mentor.exercise.compare';
		this.compareItem.tooltip = 'Anchor: show your version next to the original function';
		this.subscriptions.push(
			this.compareItem,
			vscode.workspace.registerTextDocumentContentProvider('mentor-original', { provideTextDocumentContent: uri => this.originals.get(uri.path) ?? '' }),
			vscode.commands.registerCommand('mentor.walkthrough', (ask?: unknown) => this.tour(typeof ask === 'string' ? ask : undefined)),
			vscode.commands.registerCommand('mentor.trace', () => this.trace()),
			vscode.commands.registerCommand('mentor.quiz', (file?: unknown) => this.quiz(typeof file === 'string' ? file : undefined)),
			vscode.commands.registerCommand('mentor.changeTour', (opts?: unknown) => this.changeTour(opts && typeof opts === 'object' ? opts as { scope?: Scope; files?: string[]; session?: string } : {})),
			vscode.commands.registerCommand('mentor.whyChange', (file?: unknown, line?: unknown) => this.whyChange(typeof file === 'string' ? file : undefined, typeof line === 'number' ? line : undefined)),
			vscode.commands.registerCommand('mentor.check', () => this.check()),
			vscode.commands.registerCommand('mentor.check.copy', () => this.shareCheck(false)),
			vscode.commands.registerCommand('mentor.check.post', () => this.shareCheck(true)),
			vscode.commands.registerCommand('mentor.exercise', (file?: unknown, line?: unknown) => this.exercise(typeof file === 'string' ? file : undefined, typeof line === 'number' ? line : undefined)),
			vscode.commands.registerCommand('mentor.exercise.compare', () => this.compare()),
			vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: (doc, pos) => this.hover(doc, pos) }),
			vscode.workspace.onDidCloseTextDocument(doc => {
				if (doc.uri.toString() === this.exerciseState?.scratch.toString()) {
					this.exerciseState = undefined;
					this.compareItem.hide();
					void vscode.commands.executeCommand('setContext', 'mentor.exercising', false);
				}
			}),
			// Code that arrives 30 or more characters at a time was pasted (or inserted by a tool), not written.
			// Undo and redo don't count, and deleting takes it back down
			vscode.workspace.onDidChangeTextDocument(e => {
				const ex = this.exerciseState;
				if (!ex || e.document.uri.toString() !== ex.scratch.toString() || e.reason === vscode.TextDocumentChangeReason.Undo || e.reason === vscode.TextDocumentChangeReason.Redo) {
					return;
				}
				for (const c of e.contentChanges) {
					const added = c.text.replace(/\s/g, '').length;
					ex.bulk = Math.max(0, ex.bulk - Math.max(0, c.rangeLength - c.text.length)) + (added >= 30 ? added : 0);
				}
			}),
		);
	}

	dispose(): void {
		this.subscriptions.forEach(d => d.dispose());
	}

	/** Checks a model's walkthrough against the files and starts it. Says so when nothing in it matched the code. */
	/**
	 * `since` is the walker's generation when the request was made: if something else has started or ended
	 * since (a slow reply can take minutes), the walkthrough is offered instead of taking the screen over.
	 */
	async startChecked(root: string, walk: Walkthrough | undefined, handlers: WalkHandlers = {}, since?: number, retry?: () => unknown): Promise<boolean> {
		// With `retry`, a failure offers to ask again with the same request
		const failed = (text: string) => void vscode.window.showWarningMessage(`${text} ${retry ? '' : 'Try asking again.'}`.trim(), ...(retry ? ['Try Again'] : []))
			.then(choice => choice ? retry?.() : undefined);
		if (!walk) {
			failed('Anchor: Claude\'s reply wasn\'t a walkthrough the editor could read.');
			return false;
		}
		const read = projectLines(root);
		const snapped = snapStops(walk.stops, read);
		const dropped = snapped.dropped;
		const stops = snapped.stops.map(s => s.diagram ? { ...s, diagram: snapDiagram(s.diagram, snapCode(read)) } : s);
		if (!stops.length) {
			failed(`Anchor: the walkthrough pointed at lines that aren't in the code (${dropped} stop${dropped === 1 ? '' : 's'}), so it wasn't started.`);
			return false;
		}
		const exercise = walk.exercise && fs.existsSync(path.join(root, walk.exercise.file)) && !outside(rel(root, path.join(root, walk.exercise.file))) ? walk.exercise : undefined;
		const ready = { ...walk, stops, exercise };
		if (since !== undefined && (this.walker.generation !== since || this.walker.checking() || this.busy())) {
			void vscode.window.showInformationMessage(`Anchor: the walkthrough "${walk.title}" is ready.`, 'Start It').then(choice => choice ? this.walker.start(root, ready, handlers) : undefined);
			return false;
		}
		if (!await this.walker.start(root, ready, handlers)) {
			return false;
		}
		if (dropped) {
			void vscode.window.showInformationMessage(`Anchor: ${dropped} stop${dropped === 1 ? '' : 's'} pointed at lines that aren't in the code and ${dropped === 1 ? 'was' : 'were'} left out.`);
		}
		return true;
	}

	/** What the person already knows here, for "explain the new, ask about the known". */
	private familiarity(root: string, file?: string): string {
		const known = this.knownFiles(root);
		return familiarityNote(known, file ? this.isNew(root, file) : known.length === 0);
	}

	/** Files the person has shown they know: answered well, or toured. */
	private knownFiles(root: string): string[] {
		return [...new Set(loadEvents(root).filter(e => (e.ok ?? 0) >= 1 || e.kind === 'tour').map(e => e.file))];
	}

	/** New to them: nothing earned on the file, and nothing known in its folder. */
	private isNew(root: string, file: string): boolean {
		return areaScore([file], loadEvents(root), Date.now()).level === 0 && !this.knownFiles(root).some(k => path.dirname(k) === path.dirname(file));
	}

	async tour(ask?: string): Promise<void> {
		const root = this.ai.root();
		const active = vscode.window.activeTextEditor?.document;
		const file = root && active?.uri.scheme === 'file' && !outside(rel(root, active.uri.fsPath)) ? rel(root, active.uri.fsPath) : undefined;
		if (!ask) {
			ask = await vscode.window.showInputBox({ title: 'Walk Me Through…', prompt: 'What should the walkthrough cover?', placeHolder: 'How login works', value: file ? `How ${file} works` : '' });
		}
		if (!ask?.trim() || !await this.ai.allowed() || !root) {
			return;
		}
		const since = this.walker.generation;
		const reply = await this.ai.ask('Anchor: reading the code and planning a walkthrough…', tourPrompt(ask.trim().slice(0, 300), this.ai.level(), this.familiarity(root, file)), { root });
		if (reply) {
			await this.startChecked(root, parseWalkthrough(reply, 'tour'), {}, since, () => this.tour(ask));
		}
	}

	/** A quiz on a file: 3 to 5 questions in the code itself; the answers count on the map, unlike a quiz in the chat. */
	async quiz(file?: string): Promise<void> {
		const root = this.ai.root();
		const active = vscode.window.activeTextEditor?.document;
		const target = file ?? (active?.uri.scheme === 'file' ? active.uri.fsPath : undefined);
		if (!root || !target || outside(rel(root, target)) || !fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
			void vscode.window.showInformationMessage('Anchor: open a file in this folder first, to be quizzed on it.');
			return;
		}
		if (!await this.ai.allowed()) {
			return;
		}
		const since = this.walker.generation;
		const quizzed = rel(root, target);
		const reply = await this.ai.ask(`Anchor: writing questions on ${path.basename(target)}…`, quizPrompt(quizzed, this.ai.level()), { root });
		const walk = reply ? parseWalkthrough(reply, 'tour') : undefined;
		// A quiz is questions on this file: a stop without one, or in another file, is left out
		const stops = walk?.stops.filter(stop => stop.question && stop.file === quizzed) ?? [];
		if (reply) {
			await this.startChecked(root, walk && stops.length ? { ...walk, stops } : undefined, {}, since, () => this.quiz(target));
		}
	}

	/** Offers to pick up the tour that was open when the window closed (in this folder, within two weeks). */
	async offerResume(): Promise<void> {
		const saved = this.walker.saved();
		const root = this.ai.root();
		if (!saved || !root || saved.root !== root || this.walker.current()) {
			return;
		}
		if (Date.now() - saved.savedAt > 14 * 86_400_000 || saved.walk.stops.length < 2) {
			this.walker.forget();
			return;
		}
		// The code may have changed since: stops are found again, and one whose first line isn't what it was is left out
		const read = projectLines(root);
		const snapped = snapStops(saved.walk.stops, read);
		snapped.stops = snapped.stops.filter(stop => read(stop.file)?.[stop.start - 1]?.trim() === stop.anchor?.trim() || !stop.anchor);
		if (!snapped.stops.length) {
			this.walker.forget();
			return;
		}
		const same = snapped.stops.length === saved.walk.stops.length;
		const at = same ? saved.index : 0;
		const choice = await vscode.window.showInformationMessage(`Pick up the walkthrough "${saved.walk.title}" where you left it (stop ${at + 1} of ${snapped.stops.length})?`, 'Continue', 'Not Now');
		if (choice !== 'Continue') {
			this.walker.forget();
			return;
		}
		// A replay or another walkthrough may have started while the offer waited: it stays saved for next time
		if (this.busy() || this.walker.current()) {
			return;
		}
		await this.walker.resume({ ...saved, walk: { ...saved.walk, stops: snapped.stops }, index: at, states: same ? saved.states : snapped.stops.map(() => ({ visited: false, revealed: false })) });
	}

	async trace(): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		const root = this.ai.root();
		const range = editor?.document.getWordRangeAtPosition(editor.selection.active, /[A-Za-z_$][\w$]*/);
		if (!editor || !root || !range || editor.document.uri.scheme !== 'file') {
			void vscode.window.showInformationMessage('Anchor: put the cursor on a variable or function name first.');
			return;
		}
		const name = editor.document.getText(range);
		const file = rel(root, editor.document.uri.fsPath);
		if (!await this.ai.allowed()) {
			return;
		}
		const since = this.walker.generation;
		const reply = await this.ai.ask(`Anchor: tracing ${name}…`, tracePrompt(name, file, range.start.line + 1, this.ai.level()), { root });
		const python = editor.document.languageId === 'python';
		if (reply) {
			await this.startChecked(root, parseWalkthrough(reply, 'trace'), {
				// Real values need a run: for Python, a test replay shows them
				finished: async (s: WalkState) => {
					void vscode.window.showInformationMessage(`Trace finished: ${s.walk.title}.`, ...(python ? ['See Real Values in a Test Replay'] : []), 'Open the Map').then(choice => {
						if (choice === 'Open the Map') {
							void vscode.commands.executeCommand('mentor.map');
						} else if (choice) {
							void vscode.commands.executeCommand('mentor.sessionForFile', editor.document.uri.fsPath);
						}
					});
				},
			}, since, async () => {
				await vscode.window.showTextDocument(editor.document.uri, { selection: editor.selection }); // by its path: the tab may have been closed since
				return this.trace();
			});
		}
	}

	/** The changes, with files relative to the project folder. Changes outside it are left out. */
	private async changesIn(root: string, scope?: Scope): Promise<{ hunks: Hunk[]; what: string; outside: number } | undefined> {
		const found = await changes(root, scope);
		if ('error' in found) {
			void vscode.window.showInformationMessage(`Anchor: ${found.error}`);
			return undefined;
		}
		const all = found.hunks.map(h => ({ ...h, file: rel(root, path.join(found.top, h.file)) }));
		const hunks = all.filter(h => !outside(h.file));
		return { hunks, what: found.what, outside: all.length - hunks.length };
	}

	/**
	 * The agent session that wrote most of these changes, if we know of one. The edit hook knows only the file,
	 * so its notes count only for edits made since the last commit; an approved write's notes know the exact text.
	 */
	private async trustedWrites(root: string) {
		const committed = Number((await git(root, 'log', '-1', '--format=%ct'))?.trim()) * 1000 || 0;
		return loadWrites(root).filter(w => w.text !== undefined || w.time > committed);
	}

	private async writer(root: string, hunks: Hunk[], preferred?: string): Promise<string | undefined> {
		const writes = await this.trustedWrites(root);
		const counts = new Map<string, number>();
		for (const h of hunks) {
			const session = writerOf(h, writes, f => path.resolve(root, f));
			if (session) {
				counts.set(session, (counts.get(session) ?? 0) + 1);
			}
		}
		if (preferred && counts.has(preferred)) {
			return preferred;
		}
		return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
	}

	/** Asks for an explanation from the session that wrote the change; if it can't be resumed, asks afresh and calls it a guess. */
	private async askAboutChange(root: string, title: string, session: string | undefined, prompt: (fromAgent: boolean) => string): Promise<{ reply: string; source: 'agent' | 'guess' } | undefined> {
		if (session) {
			// The writing session may be briefly busy or gone: try twice, then fall back to a labelled guess
			for (let attempt = 0; attempt < 2; attempt++) {
				const reply = await this.ai.ask(title, prompt(true), { root, resume: session, noErrorToast: true });
				if (reply) {
					return { reply, source: 'agent' };
				}
			}
		}
		const reply = await this.ai.ask(title, prompt(false), { root });
		return reply ? { reply, source: 'guess' } : undefined;
	}

	async changeTour(opts: { scope?: Scope; files?: string[]; session?: string } = {}): Promise<void> {
		const root = this.ai.root();
		if (!root || !await this.ai.allowed()) {
			return;
		}
		// The editor and the disk must agree: the change tour reads git, which reads the disk
		await vscode.workspace.saveAll(false);
		const since = this.walker.generation;
		const found = await this.changesIn(root, opts.scope);
		if (!found) {
			return;
		}
		const only = opts.files?.map(f => rel(root, f));
		const hunks = (only ? found.hunks.filter(h => only.includes(h.file)) : found.hunks).map((h, i) => ({ ...h, id: i + 1 }));
		if (!hunks.length) {
			void vscode.window.showInformationMessage('Anchor: there are no changes to walk through (nothing uncommitted, and no last commit with code in it).');
			return;
		}
		const { text, sent } = hunksForPrompt(hunks);
		const level = this.ai.level();
		const session = await this.writer(root, hunks, opts.session);
		// New to them when none of the changed files' areas has been earned yet
		// New to them when most changed files are new (by the same rule tours use: the file and its folder unknown)
		const changed = [...new Set(hunks.map(h => h.file))];
		const fresh = changed.filter(f => this.isNew(root, f)).length * 2 > changed.length;
		const answer = await this.askAboutChange(root, `Anchor: sorting ${found.what} by intent…`, session, fromAgent => groupPrompt(text, level, fromAgent, hunks.length, sent, fresh));
		if (answer) {
			const tour = changeTour(answer.reply, hunks.slice(0, sent), answer.source);
			// In code new to them, explain before asking: no question on the first group, and one at most
			if (tour && fresh) {
				let asked = false;
				for (const stop of tour.stops) {
					if (stop.question && (!stop.group || asked)) {
						stop.question = undefined;
					} else if (stop.question) {
						asked = true;
					}
				}
			}
			// "From the agent's reasoning" only on the places that session wrote; the rest are its reading of them
			if (tour && answer.source === 'agent') {
				const writes = await this.trustedWrites(root);
				for (const stop of tour.stops) {
					const hunk = hunks.find(h => h.file === stop.file && h.start === stop.start);
					if (stop.reasoning && (!hunk || writerOf(hunk, writes.filter(w => w.session === session), f => path.resolve(root, f)) !== session)) {
						stop.source = 'guess';
					}
				}
				tour.source = tour.stops.some(s => s.source === 'agent') ? 'agent' : 'guess';
			}
			if (await this.startChecked(root, tour, {}, since, () => this.changeTour(opts)) && sent < hunks.length) {
				void vscode.window.showInformationMessage(`Anchor: this tour shows ${sent} of ${hunks.length} changed places; the change is too big for one tour. Commit part of it and tour the rest.`);
			}
		}
	}

	private async hunksOf(doc: vscode.TextDocument): Promise<Hunk[]> {
		const key = doc.uri.fsPath;
		const cached = this.changedCache.get(key);
		if (cached && cached.version === doc.version && Date.now() - cached.at < 10_000) {
			return cached.hunks;
		}
		const dir = path.dirname(key);
		// Uncommitted changes only: falling back to the last commit made every line of a new project "recently changed"
		const tracked = doc.isDirty ? '' : await git(dir, 'ls-files', '--error-unmatch', '--', key);
		const hunks = doc.isDirty || tracked === undefined ? [] : parseDiff(await git(dir, '-c', 'core.quotepath=false', 'diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', '--', key) ?? '');
		this.changedCache.set(key, { version: doc.version, at: Date.now(), hunks });
		return hunks;
	}

	private async hover(doc: vscode.TextDocument, pos: vscode.Position): Promise<vscode.Hover | undefined> {
		if (!vscode.workspace.getConfiguration('mentor').get<boolean>('whyHover', true) || !vscode.workspace.getWorkspaceFolder(doc.uri)) {
			return undefined;
		}
		const line = pos.line + 1;
		const hunk = (await this.hunksOf(doc)).find(h => h.added.some(([a, b]) => line >= a && line <= b));
		if (!hunk) {
			return undefined;
		}
		const md = new vscode.MarkdownString(`$(git-commit) These lines changed recently. [Why was this changed?](command:mentor.whyChange?${encodeURIComponent(JSON.stringify([doc.uri.fsPath, line]))} "Anchor: a reasoning card for this change")`, true);
		md.isTrusted = { enabledCommands: ['mentor.whyChange'] };
		return new vscode.Hover(md);
	}

	/** A reasoning card for the changed lines at the cursor: why, what else was considered, and whether it was needed. */
	async whyChange(file?: string, line?: number): Promise<void> {
		const doc = file ? await vscode.workspace.openTextDocument(vscode.Uri.file(file)) : vscode.window.activeTextEditor?.document;
		const root = doc && vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath;
		if (!doc || !root || doc.uri.scheme !== 'file') {
			void vscode.window.showInformationMessage('Anchor: open a file in your project first.');
			return;
		}
		line ??= vscode.window.activeTextEditor!.selection.active.line + 1;
		if (doc.isDirty) {
			await doc.save();
		}
		const hunks = await this.hunksOf(doc);
		const found = hunks.find(h => h.added.some(([a, b]) => line! >= a && line! <= b)) ?? hunks.find(h => line! >= h.start - 3 && line! <= h.end + 3);
		if (!found) {
			void vscode.window.showInformationMessage('Anchor: this line isn\'t part of your uncommitted changes, so there is no change to explain here. (A change tour can cover the last commit: "Anchor: Tour My Changes".)');
			return;
		}
		if (!await this.ai.allowed()) {
			return;
		}
		const hunk = { ...found, file: rel(root, doc.uri.fsPath) };
		const text = hunksForPrompt([hunk]).text;
		const explained = await this.explain(root, hunk, text);
		if (explained) {
			await this.startChecked(root, { kind: 'change', title: explained.stop.title, stops: [explained.stop], source: explained.source });
		}
	}

	private async explain(root: string, hunk: Hunk, text: string): Promise<{ stop: Stop; source: 'agent' | 'guess' } | undefined> {
		const session = await this.writer(root, [hunk]);
		let answer = await this.askAboutChange(root, 'Anchor: finding out why this was changed…', session, fromAgent => whyPrompt(text, fromAgent));
		let stop = answer && whyStop(answer.reply, hunk);
		// The writing session said it isn't its change: ask afresh, and call the answer a guess
		if (answer?.source === 'agent' && !stop) {
			const reply = await this.ai.ask('Anchor: finding out why this was changed…', whyPrompt(text, false), { root });
			answer = reply ? { reply, source: 'guess' } : undefined;
			stop = answer && whyStop(answer.reply, hunk);
		}
		return answer && stop ? { stop: { ...stop, source: answer.source }, source: answer.source } : undefined;
	}

	/** Before a pull request: 3 to 5 questions about your own change, answered in your own words, and a note for the reviewer. */
	async check(): Promise<void> {
		const root = this.ai.root();
		if (!root || !await this.ai.allowed()) {
			return;
		}
		const found = await this.changesIn(root, 'branch');
		if (!found) {
			return;
		}
		if (!found.hunks.length) {
			void vscode.window.showInformationMessage('Anchor: there is no change to check yet (nothing on this branch beyond the main branch, and nothing uncommitted).');
			return;
		}
		const { text, sent } = hunksForPrompt(found.hunks);
		const since = this.walker.generation;
		const reply = await this.ai.ask(`Anchor: writing questions about ${found.what}…`, checkPrompt(text, this.ai.level(), found.hunks.length, sent), { root });
		const walk = reply ? checkStops(reply, found.hunks) : undefined;
		if (reply && !walk) {
			void vscode.window.showWarningMessage('Anchor: Claude\'s reply had no questions the editor could read. Try again.');
			return;
		}
		if (!walk) {
			return;
		}
		const startedAt = new Date().toISOString();
		const name = startedAt.replace(/[:.]/g, '-');
		const [author, branch, commit] = await Promise.all([git(root, 'config', 'user.name'), git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), git(root, 'rev-parse', '--short', 'HEAD')]);
		// Tours of these files earlier today: the note says so, since they help answer
		const files = [...new Set(found.hunks.map(h => h.file))];
		const today = Date.now() - 12 * 3600_000;
		const toured = loadEvents(root).some(e => e.t > today && files.includes(e.file) && (e.kind === 'tour' || e.kind === 'trace'));
		const recordOf = (s: WalkState, early?: boolean): CheckRecord => ({
			kind: 'check', title: s.walk.title, startedAt,
			author: author?.trim() || undefined, branch: branch?.trim() || undefined, commit: commit?.trim() || undefined,
			files, aiPaused: true, endedEarly: early || undefined, touredBefore: toured || undefined,
			answers: s.walk.stops.map((stop, i) => ({
				question: stop.question!.text, file: stop.file, line: stop.start,
				answer: s.states[i].answer ?? '', read: s.states[i].read,
				neededTour: s.states[i].neededTour || undefined,
				pasted: s.states[i].pasted,
				skipped: s.states[i].answer === undefined || undefined,
				guesses: (d => d && {
					right: Object.values(d.moves).filter(m => m === 'right').length,
					tried: Object.values(d.moves).filter(m => m !== 'seen').length,
					seen: Object.values(d.moves).filter(m => m === 'seen').length,
					beforeAnswer: d.beforeAnswer,
				})(s.states[i].diagram),
			})),
		});
		// Saved after every answer, so closing the window loses nothing
		const save = (record: CheckRecord): string | undefined => {
			try {
				const folder = privateFolder(root, 'checks');
				writePrivate(path.join(folder, `${name}.json`), JSON.stringify(record, null, 2) + '\n');
				const noteFile = path.join(folder, `${name}.md`);
				writePrivate(noteFile, reviewerNote(record) + '\n');
				return noteFile;
			} catch (err) {
				void vscode.window.showWarningMessage(`Anchor: the check wasn't saved (${err instanceof Error ? err.message : err}). You can still copy the note.`);
				return undefined;
			}
		};
		const finish = async (s: WalkState, early: boolean) => {
			if (!s.states.some(st => st.answer !== undefined)) {
				return; // nothing answered: nothing to keep
			}
			await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Anchor: waiting for the AI\'s read of your last answers…' }, () => this.walker.settled());
			const record = recordOf(s, early);
			const markdown = reviewerNote(record);
			this.lastCheck = { root, markdown, record };
			const noteFile = save(record);
			if (noteFile) {
				await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(noteFile)).then(undefined, () => vscode.window.showTextDocument(vscode.Uri.file(noteFile!)));
			}
			this.lastNoteFile = noteFile;
			void vscode.window.showInformationMessage(`Understanding check ${early ? 'stopped early' : 'done'}: the reviewer note is ready. It stays on this machine until you share it.`, 'Copy the Note', 'Post to Pull Request')
				.then(choice => choice ? this.shareCheck(choice === 'Post to Pull Request') : undefined);
		};
		// The answers must be the person's own: an Ask reply still streaming is stopped
		this.stopAsk();
		await this.startChecked(root, walk, {
			answered: (s: WalkState) => void save(recordOf(s)),
			explain: async (stop: Stop) => {
				const hunk = found.hunks.find(h => h.file === stop.file && stop.start >= h.start && stop.start <= h.end) ?? found.hunks.find(h => h.file === stop.file);
				return hunk ? this.explain(root, hunk, hunksForPrompt([hunk]).text) : undefined;
			},
			finished: (s: WalkState) => finish(s, false),
			stopped: (s: WalkState) => void finish(s, true),
		}, since);
	}

	private async shareCheck(post: boolean): Promise<void> {
		let check = this.lastCheck;
		const root = this.ai.root();
		if (!check && root) {
			// The newest saved check in this project
			try {
				const folder = path.join(root, '.mentor', 'checks');
				const newest = fs.readdirSync(folder).filter(f => f.endsWith('.json')).sort().pop();
				if (newest) {
					const record = JSON.parse(fs.readFileSync(path.join(folder, newest), 'utf8')) as CheckRecord;
					check = { root, record, markdown: reviewerNote(record) };
				}
			} catch {
				// none saved
			}
		}
		if (!check) {
			void vscode.window.showInformationMessage('Anchor: no understanding check yet. Run "Anchor: Check My Understanding Before a Pull Request" first.');
			return;
		}
		if (post) {
			await postMarkdown(check.root, check.markdown, 'this reviewer note');
		} else {
			await vscode.env.clipboard.writeText(check.markdown);
			void vscode.window.showInformationMessage('Anchor: reviewer note copied. Paste it into your pull request.');
		}
	}

	/** Hidden-code exercise: a real function with its body blanked out, to write yourself and then compare. The real file is never changed. */
	async exercise(file?: string, line?: number): Promise<void> {
		const doc = file ? await vscode.workspace.openTextDocument(vscode.Uri.file(file)) : vscode.window.activeTextEditor?.document;
		if (!doc || doc.uri.scheme !== 'file') {
			void vscode.window.showInformationMessage('Anchor: open a file and put the cursor inside a function first.');
			return;
		}
		line ??= vscode.window.activeTextEditor!.selection.active.line + 1;
		const lines = doc.getText().split('\n');
		const python = doc.languageId === 'python';
		const range = functionRange(lines, line, python);
		if (!range) {
			void vscode.window.showInformationMessage('Anchor: put the cursor inside a function first.');
			return;
		}
		const body = lines.slice(range[0] - 1, range[1]);
		const indent = body[0].length - body[0].trimStart().length;
		const own = body.map(l => l.slice(Math.min(indent, l.length - l.trimStart().length)));
		// Keep the signature (and a docstring or leading comment, which says what it should do); blank the rest
		let keep = own.findIndex(l => python ? /:\s*(#.*)?$/.test(l) : l.includes('{')) + 1;
		keep = Math.max(1, keep);
		if (python && /^\s*("""|''')/.test(own[keep] ?? '')) {
			const quote = own[keep].trim().slice(0, 3);
			const close = own[keep].trim().length > 3 && own[keep].trim().endsWith(quote) ? keep : own.findIndex((l, i) => i > keep && l.includes(quote));
			keep = close >= keep ? close + 1 : keep;
		}
		const inner = python ? '    ' : (/^(\s+)/.exec(own[keep] ?? '')?.[1] ?? '\t');
		const name = /(?:def|function|func|fn)\s+(?<n>[\w$]+)|(?<m>[\w$]+)\s*(?:=|\()/.exec(own[0])?.groups;
		const fn = name?.n ?? name?.m ?? 'this function';
		const note = python ? '#' : '//';
		const scratch = [
			...scratchNote(doc.languageId),
			`${note} Write ${fn} yourself. The original is hidden; this is a scratch copy and the real file stays as it is.`,
			`${note} When you are done, click "Compare with the Original" in the status bar.`,
			'',
			...own.slice(0, keep),
			`${inner}${note} your code here`,
			...(python ? [] : [own[own.length - 1]]),
			'',
		].join('\n');
		const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? path.dirname(doc.uri.fsPath);
		// A named scratch tab ("checkPassword (yours).ts"), never saved unless the person chooses to
		const ext = path.extname(doc.uri.fsPath);
		const scratchDoc = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'untitled', path: `${fn} (yours)${ext}` }));
		this.exerciseState = undefined;
		// Fresh every time: a copy of the same function still open from before starts over, not doubled up
		const fill = new vscode.WorkspaceEdit();
		fill.replace(scratchDoc.uri, new vscode.Range(0, 0, scratchDoc.lineCount, 0), scratch);
		await vscode.workspace.applyEdit(fill);
		await this.walker.stop();
		const editor = await vscode.window.showTextDocument(scratchDoc, { preview: false });
		const at = scratch.split('\n').findIndex(l => l.includes('your code here'));
		editor.selection = new vscode.Selection(at, inner.length, at, scratchDoc.lineAt(at).text.length);
		this.exerciseState = { scratch: scratchDoc.uri, original: own.join('\n') + '\n', file: rel(root, doc.uri.fsPath), root, name: fn, given: scratch.split('\n').filter(l => l.trim() && !/^\s*(#|\/\/)/.test(l)).length, bulk: 0, start: scratch.replace(/\s/g, '').length };
		this.compareItem.show();
		void vscode.commands.executeCommand('setContext', 'mentor.exercising', true);
		void vscode.window.showInformationMessage(`Write ${fn} yourself, then compare it with the original.`, 'Compare with the Original').then(c => c ? this.compare() : undefined);
	}

	async compare(): Promise<void> {
		const ex = this.exerciseState;
		if (!ex) {
			void vscode.window.showInformationMessage('Anchor: no exercise in progress. Use "Anchor: Write This Function Yourself" inside a function.');
			return;
		}
		const mine = (await vscode.workspace.openTextDocument(ex.scratch)).getText();
		const wrote = mine.split('\n').filter(l => l.trim() && !/^\s*(#|\/\/)/.test(l)).length - ex.given;
		const key = `/${Date.now()}/${path.basename(ex.file)}`;
		this.originals.set(key, ex.original);
		await vscode.commands.executeCommand('vscode.diff', ex.scratch, vscode.Uri.from({ scheme: 'mentor-original', path: key }), `${ex.name}: yours ↔ the original`, { preview: true });
		// Writing it yourself is the strongest thing you can show, so it counts only when it really is an attempt:
		// a few lines, using a fair share of the names the original uses
		const names = (text: string) => new Set(text.match(/[A-Za-z_]\w{2,}/g) ?? []);
		const theirs = names(ex.original);
		const shared = [...names(mine)].filter(n => theirs.has(n)).length;
		// ...and was typed: most of it pasted in (from the real file, say) shows nothing about what they know
		const added = Math.max(1, mine.replace(/\s/g, '').length - ex.start);
		// (retyping it correctly from memory is fine: only how the code arrived counts)
		const pastedMost = ex.bulk >= 30 && Math.min(ex.bulk, added) >= added * 0.5;
		if (pastedMost) {
			void vscode.window.showInformationMessage(`Most of your ${ex.name} was pasted in, so it doesn't count on the map as written yourself. Try typing it.`);
		} else if (wrote >= Math.min(2, ex.original.split('\n').filter(l => l.trim()).length - ex.given) && shared >= Math.min(4, theirs.size * 0.4)) {
			logEvents(ex.root, [{ file: ex.file, kind: 'wrote' }]);
			void vscode.commands.executeCommand('mentor.map.refresh');
		}
		this.compareItem.hide();
		this.exerciseState = undefined;
		void vscode.commands.executeCommand('setContext', 'mentor.exercising', false);
	}

	/** For Ask's chip: how well the person knows this file, in words. */
	static levelWord(level: number): string {
		return LEVEL_WORD[level] ?? LEVEL_WORD[0];
	}
}
