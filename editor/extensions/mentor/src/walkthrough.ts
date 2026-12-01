/*---------------------------------------------------------------------------------------------
 *  Runs a walkthrough in the editor: one stop at a time, with the stop's lines in the spotlight,
 *  a callout beside them, an optional question to answer first, a step bar and the trail of files.
 *  Codebase tours, change tours, traces and the understanding check all run through here.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as path from 'path';
import { mostlyPasted } from './diff';
import { logEvents } from './familiarity';
import { MentorAi } from './mentorAi';
import { Stop, VERDICT_LABEL, Verdict, Walkthrough, occurrences, parseRead, readAnswerPrompt, snapStops, trail } from './walk';

export interface StopState {
	visited: boolean;
	/** The explanation is on screen (straight away, or once the question is answered or given up on). */
	revealed: boolean;
	answer?: string;
	read?: { verdict: Verdict; why: string };
	reading?: boolean;
	/** They asked to be shown instead of answering. */
	showed?: boolean;
	skipped?: boolean;
	/** In a check: they asked for a tour of this part before answering. */
	neededTour?: boolean;
	/** The first answer has been counted towards familiarity. */
	counted?: boolean;
	/** This stop's diagram: when it was first opened, and the first outcome of each step that could be guessed. */
	diagram?: { beforeAnswer: boolean; moves: Record<number, 'right' | 'wrong' | 'seen'> };
	/** A tour of this part is being prepared. */
	explaining?: boolean;
	/** Characters of the answer that were pasted or dropped in, not typed (measured by the editor). */
	pasted?: number;
	/** The explanation given when they asked for that tour. */
	extra?: Stop;
	extraSource?: 'agent' | 'guess';
}

export interface WalkState {
	id: number;
	root: string;
	walk: Walkthrough;
	index: number;
	states: StopState[];
	handlers: WalkHandlers;
	startedAt: number;
}

/** A tour saved as it goes, so it can be picked up again after the window closes. */
export interface SavedWalk { root: string; walk: Walkthrough; index: number; states: StopState[]; savedAt: number }

const SAVED_WALK = 'mentor.walk.saved';

export interface WalkHandlers {
	/** In a check: explain this part when the person isn't sure. */
	explain?(stop: Stop): Promise<{ stop: Stop; source: 'agent' | 'guess' } | undefined>;
	/** Called after the last stop instead of the usual summary. */
	finished?(state: WalkState): void | Promise<void>;
	/** Called when the walkthrough is closed early. */
	stopped?(state: WalkState): void;
	/** Called after each answer (and its AI read), so nothing is lost if the window closes. */
	answered?(state: WalkState): void;
}

const AMBER = 'rgba(226, 179, 64, 0.10)';

export class Walker implements vscode.Disposable {
	private state?: WalkState;
	private nextId = 1;
	/** Where a tour is saved as it goes (the workspace's storage). */
	private store?: vscode.Memento;
	private drawing = false;
	/** AI reads of answers still on their way. */
	private readonly reads = new Set<Promise<void>>();
	/** How many visuals the editor core drew for the stop on screen (0 in plain VS Code). */
	drawn = 0;
	private readonly dim = vscode.window.createTextEditorDecorationType({ opacity: '0.38' });
	private readonly spot = vscode.window.createTextEditorDecorationType({
		isWholeLine: true, backgroundColor: AMBER,
		overviewRulerColor: new vscode.ThemeColor('editorWarning.foreground'), overviewRulerLane: vscode.OverviewRulerLane.Center,
	});
	private readonly added = vscode.window.createTextEditorDecorationType({
		isWholeLine: true, backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'),
		borderWidth: '0 0 0 3px', borderStyle: 'solid', borderColor: new vscode.ThemeColor('editorGutter.addedBackground'),
	});
	private readonly name = vscode.window.createTextEditorDecorationType({
		backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'), borderRadius: '2px',
		overviewRulerColor: new vscode.ThemeColor('editorInfo.foreground'), overviewRulerLane: vscode.OverviewRulerLane.Right,
	});
	private readonly subscriptions: vscode.Disposable[] = [];

	constructor(
		private readonly ai: MentorAi,
		/** Stops a replay in progress: the two share the editor's drawing layer. */
		private readonly beforeStart: () => Promise<void>,
		private readonly onChange: () => void,
	) {
		this.subscriptions.push(
			this.dim, this.spot, this.added, this.name,
			// Coming back to the stop's file from another tab draws the stop again
			vscode.window.onDidChangeActiveTextEditor(editor => {
				const s = this.state;
				if (s && !this.drawing && editor && editor.document.uri.fsPath === this.file(s, s.walk.stops[s.index])) {
					void this.show(false);
				}
			}),
			vscode.commands.registerCommand('mentor.walk.next', () => this.next()),
			vscode.commands.registerCommand('mentor.walk.prev', () => this.goTo((this.state?.index ?? 0) - 1)),
			vscode.commands.registerCommand('mentor.walk.goTo', (index: unknown) => typeof index === 'number' ? this.goTo(index) : undefined),
			vscode.commands.registerCommand('mentor.walk.stop', () => this.stop()),
			vscode.commands.registerCommand('mentor.walk.diagram', (index: unknown) => {
				const s = this.state;
				const diagram = s && typeof index === 'number' ? s.walk.stops[index]?.diagram : undefined;
				if (!s || !diagram) {
					return undefined;
				}
				// The reviewer note says whether it was seen before the answer
				s.states[index as number].diagram ??= { beforeAnswer: s.states[index as number].answer === undefined, moves: {} };
				// In a check the diagram is a test too: guess each arrow first, and the score goes in the reviewer note
				return vscode.commands.executeCommand('mentor.diagram.open', diagram, { predict: s.walk.kind === 'check' });
			}),
			vscode.commands.registerCommand('mentor.walk.diagramMove', (id: unknown, step: unknown, outcome: unknown) => {
				const s = this.state;
				const index = s && typeof id === 'string' ? s.walk.stops.findIndex(st => st.diagram?.id === id) : -1;
				const seen = index >= 0 ? s!.states[index].diagram : undefined;
				// Only the first outcome of a step counts: going back and guessing again changes nothing
				if (seen && Number.isInteger(step) && (step as number) > 0 && (step as number) < s!.walk.stops[index].diagram!.steps.length && (outcome === 'right' || outcome === 'wrong' || outcome === 'seen') && !(step as number in seen.moves)) {
					seen.moves[step as number] = outcome;
				}
			}),
			vscode.commands.registerCommand('mentor.walk.answer', (index: unknown, text: unknown, meta: unknown) => typeof index === 'number' && typeof text === 'string' ? this.answer(index, text, Number((meta as { pasted?: unknown } | undefined)?.pasted) || 0) : undefined),
			vscode.commands.registerCommand('mentor.walk.showMe', (index: unknown) => typeof index === 'number' ? this.showMe(index) : undefined),
			vscode.commands.registerCommand('mentor.walk.skip', (index: unknown) => typeof index === 'number' ? this.skip(index) : undefined),
			vscode.commands.registerCommand('mentor.walk.retry', (index: unknown) => typeof index === 'number' ? this.retry(index) : undefined),
			vscode.commands.registerCommand('mentor.walk.focusAnswer', () => vscode.commands.executeCommand('_mentor.focusCard').then(undefined, () => undefined)),
		);
	}

	dispose(): void {
		this.subscriptions.forEach(d => d.dispose());
	}

	current(): WalkState | undefined {
		return this.state;
	}

	/** Saves tours as they go in this storage, so one can be picked up after the window closes. */
	remember(store: vscode.Memento): void {
		this.store = store;
	}

	/** The tour saved from last time, if any. */
	saved(): SavedWalk | undefined {
		return this.store?.get<SavedWalk>(SAVED_WALK);
	}

	/** Forgets the saved tour (the person said not now). */
	forget(): void {
		void this.store?.update(SAVED_WALK, undefined);
	}

	/** Picks a saved tour up again where it was left. */
	async resume(saved: SavedWalk): Promise<boolean> {
		if (this.state) {
			return false;
		}
		this.generation++;
		await this.beforeStart();
		// An answer whose AI read never arrived (the window closed first) is asked again: it was never counted
		const states = saved.states.map(st => st.answer !== undefined && !st.read && !st.counted ? { ...st, answer: undefined, revealed: false } : st);
		this.state = { id: this.nextId++, root: saved.root, walk: saved.walk, index: Math.min(saved.index, saved.walk.stops.length - 1), states, handlers: {}, startedAt: Date.now() };
		await vscode.commands.executeCommand('setContext', 'mentor.walking', true);
		await this.show();
		return true;
	}

	/** Tours and change tours are saved as they go; a check isn't (it saves its own record after every answer). */
	private persist(s: WalkState): void {
		if (!this.store || s.walk.kind === 'check' || s.handlers.finished) {
			return;
		}
		const states = s.states.map(({ reading, explaining, ...kept }) => kept);
		void this.store.update(SAVED_WALK, { root: s.root, walk: s.walk, index: s.index, states, savedAt: Date.now() } satisfies SavedWalk);
	}

	/** True while an understanding check is being answered: Ask is paused so the answers are the person's own. */
	checking(): boolean {
		return this.state?.walk.kind === 'check';
	}

	private file(s: WalkState, stop: Stop): string {
		return path.join(s.root, stop.file);
	}

	/** A number that changes whenever a walkthrough starts or ends: a slow AI reply checks it before taking the screen over. */
	generation = 0;

	/** True if a check with answers still to give would be lost by starting something else; asks the person first. */
	async mayReplace(): Promise<boolean> {
		const s = this.state;
		if (!s || s.walk.kind !== 'check' || !s.states.some((_st, i) => this.pending(s, i))) {
			return true;
		}
		const choice = await vscode.window.showWarningMessage('End the understanding check?', { modal: true, detail: 'Questions you haven\'t answered yet will be saved as skipped. Your answers so far are kept.' }, 'End the Check');
		return !!choice;
	}

	async start(root: string, walk: Walkthrough, handlers: WalkHandlers = {}): Promise<boolean> {
		if (this.state) {
			if (!await this.mayReplace()) {
				return false;
			}
			await this.stop(true);
		}
		this.generation++;
		await this.beforeStart();
		this.state = { id: this.nextId++, root, walk, index: 0, states: walk.stops.map(() => ({ visited: false, revealed: false })), handlers, startedAt: Date.now() };
		await vscode.commands.executeCommand('setContext', 'mentor.walking', true);
		// Ticks Get Started's step only once a check has really started
		await vscode.commands.executeCommand('setContext', 'mentor.checking', walk.kind === 'check');
		await this.show();
		return true;
	}

	private pending(s: WalkState, index: number): boolean {
		const st = s.states[index];
		return !!s.walk.stops[index].question && st.answer === undefined && !st.showed && !st.skipped;
	}

	private async show(focus = true): Promise<void> {
		const s = this.state;
		if (!s) {
			return;
		}
		const index = s.index;
		const st = s.states[index];
		let stop = s.walk.stops[index];
		this.drawing = true;
		try {
			let doc: vscode.TextDocument;
			try {
				doc = await vscode.workspace.openTextDocument(vscode.Uri.file(this.file(s, stop)));
			} catch {
				void vscode.window.showWarningMessage(`Anchor: ${stop.file} can't be opened, so this stop is skipped.`);
				if (index < s.walk.stops.length - 1) {
					s.index = index + 1;
					this.drawing = false;
					return this.show(focus);
				}
				return;
			}
			// Lines move while a walkthrough is open (the person may edit): find the stop again by its first line
			const lines = doc.getText().split('\n');
			const snapped = snapStops([stop], () => lines).stops[0];
			if (snapped) {
				stop = s.walk.stops[index] = snapped;
			} else {
				stop = { ...stop, start: Math.min(stop.start, doc.lineCount), end: Math.min(stop.end, doc.lineCount) };
			}
			// Jumping to another file: the editor hides the code until this stop is drawn, so it doesn't flash bright first
			const shown = vscode.window.activeTextEditor?.document.uri.toString();
			if (shown && shown !== doc.uri.toString()) {
				await vscode.commands.executeCommand('_mentor.hold').then(undefined, () => undefined);
			}
			// With a diagram's tab in front, the code still opens in the code's column, not over the diagram
			const editor = await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: !focus, viewColumn: vscode.window.activeTextEditor ? undefined : vscode.window.visibleTextEditors[0]?.viewColumn });
			if (this.state !== s || s.index !== index) {
				return;
			}
			const check = s.walk.kind === 'check';
			const pending = this.pending(s, index);
			if (!pending && !st.revealed) {
				st.revealed = true;
			}
			if (st.revealed && !st.visited && !check) {
				st.visited = true;
				logEvents(s.root, [{ file: stop.file, kind: s.walk.kind === 'trace' ? 'trace' : 'tour' }]);
			}
			st.visited = true;

			const range = new vscode.Range(stop.start - 1, 0, stop.end - 1, 0);
			if (focus) {
				editor.selection = new vscode.Selection(range.start, range.start);
			}
			editor.revealRange(new vscode.Range(Math.max(0, stop.start - 4), 0, Math.min(doc.lineCount - 1, stop.end + 10), 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
			// Spotlight: everything but this stop's lines fades
			const others: vscode.Range[] = [];
			if (stop.start > 1) {
				others.push(new vscode.Range(0, 0, stop.start - 2, Number.MAX_SAFE_INTEGER));
			}
			if (stop.end < doc.lineCount) {
				others.push(new vscode.Range(stop.end, 0, doc.lineCount - 1, Number.MAX_SAFE_INTEGER));
			}
			const addedRanges = (stop.added ?? []).filter(([a]) => a <= doc.lineCount).map(([a, b]) => new vscode.Range(a - 1, 0, Math.min(b, doc.lineCount) - 1, 0));
			for (const e of vscode.window.visibleTextEditors) {
				const here = e.document === doc;
				e.setDecorations(this.dim, here ? others : []);
				e.setDecorations(this.spot, here && !addedRanges.length ? [range] : []);
				e.setDecorations(this.added, here ? addedRanges : []);
				e.setDecorations(this.name, here && stop.highlight ? occurrences(lines, stop.highlight).map(([l, a, b]) => new vscode.Range(l - 1, a, l - 1, b)) : []);
			}

			const n = s.walk.stops.length;
			const next = s.walk.stops[index + 1];
			const source = st.extraSource ?? stop.source ?? s.walk.source;
			const visuals = {
				callout: this.callout(s, stop, st, index, source),
				card: this.card(s, stop, st, index, pending),
				blocks: st.revealed && stop.table ? [{ afterLine: stop.end, title: stop.table.title, header: stop.table.header, rows: stop.table.rows }] : [],
				arrows: st.revealed && stop.arrowTo ? [{ fromLine: stop.start, toLine: stop.arrowTo, label: s.walk.kind === 'trace' ? 'flows to' : 'calls' }] : [],
				far: st.revealed && next && next.file !== stop.file ? { fromLine: stop.start, label: `continues in ${next.file}`, command: 'mentor.walk.next' } : undefined,
				bar: {
					label: check ? `Question ${index + 1} of ${n} · ${s.walk.title}` : `Stop ${index + 1} of ${n} · ${stop.groupTitle ?? stop.title}`,
					index, total: n,
					prev: index > 0 ? { command: 'mentor.walk.prev' } : undefined,
					next: { command: 'mentor.walk.next', label: index === n - 1 ? (check ? 'Finish Check' : 'Finish') : check ? 'Next question ›' : 'Next stop ›' },
					close: { command: 'mentor.walk.stop' },
					trail: trail(s.walk.stops, index).map(t => ({ label: t.file.split('/').slice(-2).join('/'), current: t.current, visited: t.visited, command: 'mentor.walk.goTo', args: [t.first] })),
				},
			};
			this.drawn = await vscode.commands.executeCommand<number>('_mentor.setVisuals', doc.uri, visuals).then(d => d ?? 0, () => 0);
			if (pending && focus) {
				await vscode.commands.executeCommand('_mentor.focusCard').then(undefined, () => undefined);
			}
		} finally {
			this.drawing = false;
			if (this.state === s) {
				this.persist(s);
			}
			this.onChange();
		}
	}

	private callout(s: WalkState, stop: Stop, st: StopState, index: number, source: 'agent' | 'guess' | undefined) {
		const where = { line: stop.start, endLine: stop.end };
		const from = source === 'agent' ? 'from the session that wrote it' : 'AI\'s best guess';
		if (s.walk.kind === 'check') {
			return st.extra ? { ...where, label: `A tour of this part · ${from}`, text: [st.extra.text, st.extra.reasoning?.why].filter(Boolean).join('\n\n') } : undefined;
		}
		if (!st.revealed) {
			return undefined;
		}
		if (stop.reasoning) {
			return { ...where, label: `Why · ${from}`, text: [stop.text, stop.reasoning.why].filter((t, i, all) => t && all.indexOf(t) === i).join('\n\n') };
		}
		return { ...where, label: `${s.walk.kind === 'trace' ? 'Trace' : s.walk.kind === 'change' ? 'Change' : 'Callout'} · stop ${index + 1}`, text: stop.text };
	}

	private card(s: WalkState, stop: Stop, st: StopState, index: number, pending: boolean) {
		const card = this.questionCard(s, stop, st, index, pending);
		if (!stop.diagram || (!card && !st.revealed)) {
			return card;
		}
		// A stop with a diagram offers it: on its question card, or on a card of its own
		const show = { label: 'Show the Diagram', command: 'mentor.walk.diagram', args: [index], primary: !card };
		return card
			? { ...card, buttons: [...(card.buttons ?? []), show] }
			: { id: `${s.id}:${index}:diagram`, afterLine: stop.end, label: 'Diagram', title: stop.diagram.title, text: 'A stepped picture of how this part works. It opens beside the code; step through it there.', buttons: [show] };
	}

	private questionCard(s: WalkState, stop: Stop, st: StopState, index: number, pending: boolean) {
		const q = stop.question;
		if (!q) {
			return undefined;
		}
		const check = s.walk.kind === 'check';
		const id = `${s.id}:${index}`;
		if (pending) {
			return check ? {
				id, afterLine: stop.end, tone: 'check',
				label: `Understanding check · question ${index + 1} of ${s.walk.stops.length}${st.neededTour ? ' · now in your own words' : ''}`,
				title: q.text,
				input: { placeholder: 'Your answer, in your own words. Enter sends it (it is final); Shift+Enter for a new line.', label: 'Your answer' },
				buttons: [
					{ label: 'Submit Answer', command: 'mentor.walk.answer', args: [index], primary: true },
					...(st.neededTour || !s.handlers.explain ? [] : [{ label: st.explaining ? 'Preparing a Tour…' : 'I\'m Not Sure, Show Me a Tour', command: 'mentor.walk.showMe', args: [index] }]),
					{ label: 'Skip', command: 'mentor.walk.skip', args: [index] },
				],
			} : {
				id, afterLine: stop.end, tone: 'question',
				label: 'Question before you go on', title: q.text,
				input: { placeholder: 'Type your answer in your own words. Enter sends it.', label: 'Your answer' },
				buttons: [
					{ label: 'Answer', command: 'mentor.walk.answer', args: [index], primary: true },
					{ label: 'Show Me', command: 'mentor.walk.showMe', args: [index] },
				],
			};
		}
		if (st.skipped) {
			return { id: `${id}:s`, afterLine: stop.end, tone: 'check', label: 'Skipped', title: q.text, buttons: [{ label: 'Answer It After All', command: 'mentor.walk.retry', args: [index] }] };
		}
		if (st.answer === undefined) {
			return undefined;
		}
		const read = st.read ? `**AI's read: ${VERDICT_LABEL[st.read.verdict]}.** ${st.read.why}` : st.reading ? 'Claude is reading your answer…' : '';
		return {
			id: `${id}:a`, afterLine: stop.end, tone: 'done',
			label: check ? 'Answer saved' : 'Your answer',
			title: `“${st.answer}”`,
			// In a check the answer is final and nothing gives the expected answer away
			text: [check ? '' : q.covers ? `**A good answer says:** ${q.covers}` : '', read].filter(Boolean).join('\n\n'),
			buttons: check ? [] : [{ label: 'Change My Answer', command: 'mentor.walk.retry', args: [index] }],
		};
	}

	async goTo(index: number): Promise<void> {
		const s = this.state;
		if (!s || index < 0 || index >= s.walk.stops.length) {
			return;
		}
		s.index = index;
		await this.show();
	}

	async next(): Promise<void> {
		const s = this.state;
		if (!s) {
			return;
		}
		// Next with an answer typed but not sent: send it, rather than dropping it
		if (this.pending(s, s.index)) {
			const typed = await vscode.commands.executeCommand<string>('_mentor.typedText').then(t => t ?? '', () => '');
			if (typed.trim()) {
				await this.answer(s.index, typed);
				if (this.state !== s) {
					return;
				}
			}
		}
		if (s.index >= s.walk.stops.length - 1) {
			await this.finish();
		} else {
			await this.goTo(s.index + 1);
		}
	}

	private async answer(index: number, text: string, pasted = 0): Promise<void> {
		const s = this.state;
		const answer = text.trim();
		if (!s || !answer || !s.walk.stops[index]?.question || s.states[index].answer !== undefined) {
			return;
		}
		const st = s.states[index];
		const stop = s.walk.stops[index];
		st.answer = answer.slice(0, 2000);
		st.pasted = Math.min(pasted, st.answer.length) || undefined;
		st.skipped = false;
		st.revealed = true;
		st.reading = !this.ai.off();
		await this.show();
		const kind = s.walk.kind === 'check' ? 'check' as const : 'question' as const;
		if (!st.reading) {
			if (!st.counted) {
				st.counted = true;
				logEvents(s.root, [{ file: stop.file, kind }]);
			}
			s.handlers.answered?.(s);
			return;
		}
		const reading = this.readAnswer(s, index, stop, st, kind);
		this.reads.add(reading);
		void reading.finally(() => this.reads.delete(reading));
		await reading;
	}

	/** Resolves once every answer sent so far has its AI read (or the read has failed). */
	async settled(): Promise<void> {
		await Promise.all([...this.reads]);
	}

	private async readAnswer(s: WalkState, index: number, stop: Stop, st: StopState, kind: 'check' | 'question'): Promise<void> {
		const given = st.answer;
		// An AI's read of the answer: shown beside the person's words, never instead of them (decision 007)
		let code = '';
		try {
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(this.file(s, stop)));
			const from = Math.max(0, stop.start - 9);
			code = doc.getText(new vscode.Range(from, 0, Math.min(doc.lineCount, stop.end + 8), 0)).split('\n').map((l, i) => `${from + i + 1}: ${l}`).join('\n').slice(0, 6000);
		} catch {
			// answered about a file that has gone: read the answer without the code
		}
		const reply = await this.ai.ask('', readAnswerPrompt(stop.question!.text, stop.question!.covers, st.answer ?? '', `${stop.file}\n${code}`), { root: s.root, quiet: true });
		// The answer changed while Claude was reading it: this read is about the old one
		if (st.answer !== given) {
			return;
		}
		st.reading = false;
		st.read = reply ? parseRead(reply) : undefined;
		// Only the first answer to a question counts towards familiarity: a second try has seen "a good answer says"
		if (!st.counted) {
			st.counted = true;
			// An answer mostly pasted in counts as a try, not as knowledge shown (scored like a missed answer)
			logEvents(s.root, [{ file: stop.file, kind, ok: mostlyPasted(st.answer ?? '', st.pasted) ? 0 : st.read ? { well: 1, partly: 0.5, missed: 0 }[st.read.verdict] : undefined }]);
		}
		s.handlers.answered?.(s);
		if (this.state === s && s.index === index) {
			await this.show(false);
		} else {
			if (this.state === s) {
				this.persist(s);
			}
			this.onChange();
		}
	}

	private async showMe(index: number): Promise<void> {
		const s = this.state;
		if (!s || !this.pending(s, index)) {
			return;
		}
		const st = s.states[index];
		if (s.walk.kind !== 'check') {
			st.showed = true;
			st.revealed = true;
			await this.show();
			return;
		}
		if (st.neededTour || st.explaining || !s.handlers.explain) {
			return;
		}
		st.explaining = true;
		await this.show(false);
		const explained = await s.handlers.explain(s.walk.stops[index]);
		st.explaining = false;
		// A tour that never came (Claude failed, or was cancelled) isn't held against them: the button stays
		st.neededTour = !!explained;
		st.extra = explained?.stop;
		st.extraSource = explained?.source;
		if (this.state === s && s.index === index) {
			await this.show();
		}
	}

	private async skip(index: number): Promise<void> {
		const s = this.state;
		if (!s || !this.pending(s, index)) {
			return;
		}
		s.states[index].skipped = true;
		s.handlers.answered?.(s);
		// Skipping the last question doesn't end a check: Finish does
		if (index < s.walk.stops.length - 1) {
			await this.goTo(index + 1);
		} else {
			await this.show();
		}
	}

	private async retry(index: number): Promise<void> {
		const s = this.state;
		const st = s?.states[index];
		// A check's answer is final once sent; a skipped question can still be answered
		if (!s || !st || (s.walk.kind === 'check' && !st.skipped)) {
			return;
		}
		st.answer = undefined;
		st.read = undefined;
		st.skipped = false;
		st.showed = false;
		await this.show();
	}

	private async clear(): Promise<WalkState | undefined> {
		const s = this.state;
		this.state = undefined;
		// Ended (finished or closed): nothing to pick up
		if (s && this.store?.get<SavedWalk>(SAVED_WALK)?.walk.title === s.walk.title) {
			void this.store.update(SAVED_WALK, undefined);
		}
		this.generation++;
		this.drawn = 0;
		for (const e of vscode.window.visibleTextEditors) {
			[this.dim, this.spot, this.added, this.name].forEach(d => e.setDecorations(d, []));
		}
		await vscode.commands.executeCommand('_mentor.clearVisuals').then(undefined, () => undefined);
		await vscode.commands.executeCommand('setContext', 'mentor.walking', false);
		await vscode.commands.executeCommand('setContext', 'mentor.checking', false);
		this.onChange();
		return s;
	}

	/** Ends the walkthrough. A check with questions still open asks first, unless `force`. */
	async stop(force = false): Promise<void> {
		if (!force && !await this.mayReplace()) {
			return;
		}
		const s = await this.clear();
		if (s) {
			s.handlers.stopped?.(s);
		}
	}

	private async finish(): Promise<void> {
		const s = await this.clear();
		if (!s) {
			return;
		}
		if (s.handlers.finished) {
			await s.handlers.finished(s);
			return;
		}
		const asked = s.walk.stops.filter(stop => stop.question).length;
		const answered = s.states.filter(st => st.answer !== undefined);
		const well = answered.filter(st => st.read?.verdict === 'well').length;
		const summary = asked ? ` You answered ${answered.length} of ${asked} question${asked > 1 ? 's' : ''}${answered.some(st => st.read) ? `; an AI read ${well} as explained well` : ''}.` : '';
		// Not awaited: finishing is done; the message only offers what to do next
		void vscode.window.showInformationMessage(`Walkthrough finished: ${s.walk.title}.${summary}`, ...(s.walk.exercise ? ['Write a Function Yourself'] : []), 'Open the Map').then(choice => {
			if (choice === 'Open the Map') {
				void vscode.commands.executeCommand('mentor.map');
			} else if (choice) {
				void vscode.commands.executeCommand('mentor.exercise', path.join(s.root, s.walk.exercise!.file), s.walk.exercise!.line);
			}
		});
	}

	/** What the Mentor side panel shows while a walkthrough runs. */
	panelState() {
		const s = this.state;
		if (!s) {
			return undefined;
		}
		const stop = s.walk.stops[s.index];
		const st = s.states[s.index];
		const reasoning = st.extra?.reasoning ?? (st.revealed ? stop.reasoning : undefined);
		return {
			kind: s.walk.kind,
			title: s.walk.title,
			index: s.index,
			source: reasoning ? (st.extraSource ?? (st.extra ? undefined : stop.source) ?? s.walk.source ?? 'guess') : undefined,
			stops: s.walk.stops.map((x, i) => ({
				title: s.walk.kind === 'check' ? x.question?.text ?? x.title : x.title,
				where: `${x.file}:${x.start}`,
				group: x.group, groupTitle: x.groupTitle,
				visited: s.states[i].visited,
				verdict: s.states[i].read?.verdict,
				answered: s.states[i].answer !== undefined,
				skipped: !!s.states[i].skipped,
				neededTour: !!s.states[i].neededTour,
				asks: !!x.question,
				diagram: x.diagram && { title: x.diagram.title, id: x.diagram.id },
			})),
			text: s.walk.kind !== 'check' && st.revealed ? stop.text : undefined,
			reasoning,
			waiting: this.pending(s, s.index),
			last: s.index === s.walk.stops.length - 1,
		};
	}
}
