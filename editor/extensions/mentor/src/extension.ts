/*---------------------------------------------------------------------------------------------
 *  Code Mentor: the built-in add-on. Everything the product does lives here, except drawing
 *  between lines and over code, which needs the editor core (src/vs/workbench/contrib/mentor).
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import * as path from 'path';
import * as fs from 'fs';
import { RECORD_TIMEOUT_MS, recordTest, Recording } from './recorder';
import { EXCLUDE, setupAgentHook, testsFor, watchAgentEdits } from './agent';
import { copySummary, postSummary } from './share';
import { continuePractice, openSample, setupPython } from './setup';
import { diagramFromRun } from './diagram';
import { AskPanel } from './chat';
import { FamiliarityMap } from './map';
import { MentorAi } from './mentorAi';
import { Producers } from './produce';
import { BugHunt } from './bughunt';
import { Walker } from './walkthrough';
import { Provider, ask as askAi } from './ai';
import { explainPrompt, failurePrompt, givesAway, numberedSource, parseTour, tourPrompt } from './prompts';
import { historyMarkdown, loadRecords, newRecord, saveRecord, SessionRecord, totals } from './record';
import { MentorPanel, PanelState } from './panel';
import { Block, NEXT_LINE, Question, Step, callName, callStack, callVisuals, changes, compareRuns, failureStep, matchingStep, pytestErrors, testsInTerminalLine, uninformative, unrunLines, valueHistory, valueOrigin, findQuestions, loopBlock, inlineValues, isCorrect, nextInFrame, stepOut, testAt, testSelectors } from './trace';

interface Answer {
	question: Question;
	predicted: string;
	correct: boolean;
	skipped: boolean;
}

interface Session {
	recording: Recording;
	steps: Step[];
	index: number;
	questions: Map<number, Question>;
	answers: Map<number, Answer>;
	/** Where answers are saved; only sessions with questions have one. */
	saved?: { file: string; record: SessionRecord };
	/** After "Record Again": how this run differs from the one before the edit. */
	comparison?: string;
	/** Call depth over the run, squeezed into at most 300 columns, for the panel's timeline. */
	timelineDepths?: number[];
	/** The question whose box was opened on arrival, so going back and forth doesn't reopen it every time. */
	askedOnArrival?: number;
	/** The furthest step reached: with predictions still to make, the panel shows nothing beyond it. */
	furthest: number;
	/** Dim the lines this run never reached. */
	showUnrun?: boolean;
	/** Offered "Record Again" already after a save in this session. */
	offeredAgain?: boolean;
	/** AI text per step index: tour sentences, explanations and hints. */
	narration: Map<number, string>;
	/** What the last step asked the editor core to draw, and how many it drew (0 in plain VS Code). */
	visuals: { blocks: number; arrows: number; drawn: number };
}

// Settings switched off while predictions are being asked, so the answers are the person's own.
// shortcut: user-level settings only; with two windows checking at once, the first to stop restores for both; a workspace setting that turns suggestions back on wins, and an agent in a terminal is untouched. Enforce in the core if records must be tamper-resistant.
const AI_SETTINGS: [section: string, key: string, valueDuringCheck: boolean][] = [
	['editor.inlineSuggest', 'enabled', false],
	['chat', 'disableAIFeatures', true],
];
const AI_RESTORE_KEY = 'mentor.aiRestore';
/** Tests replayed without questions in this workspace: a later session on them says so in its record. */
const WATCHED_KEY = 'mentor.watchedWithoutQuestions';

export function activate(context: vscode.ExtensionContext) {
	let session: Session | undefined;
	let lastSession: Session | undefined;
	let lastAgentEdits: string[] = [];
	const output = vscode.window.createOutputChannel('Code Mentor');
	context.subscriptions.push(output);
	const panel = new MentorPanel(context.extensionUri, index => void goTo(index), () => walker.panelState());
	const mentorAi = new MentorAi(context);
	// A walkthrough and a replay share the editor's drawing layer: starting one ends the other
	const walker = new Walker(mentorAi, async () => {
		askPanel.clearPointers();
		if (session) {
			await stop();
		}
	}, () => {
		updatePanel();
		askPanel.refresh();
		familiarity.refresh();
		// A new walkthrough brings the Mentor panel up once, then hands the keyboard back to its answer box
		const now = walker.current();
		if (now && now.id !== shownWalk) {
			shownWalk = now.id;
			void panel.reveal().then(() => walker.panelState()?.waiting ? vscode.commands.executeCommand('mentor.walk.focusAnswer') : undefined);
		}
	});
	let shownWalk = 0;
	const familiarity = new FamiliarityMap(context, () => mentorAi.root(), () => askPanel.refresh());
	// A check stops Ask and closes any diagram: both could give the answers away
	walker.remember(context.workspaceState);
	const producers = new Producers(mentorAi, walker, () => !!session || starting > settled, () => { askPanel.stop(); askPanel.closeDiagram(); });
	// Ask is paused while predictions or an understanding check wait; files it changes after an approval get a change tour and the replay offer
	const askPanel = new AskPanel(context, mentorAi, {
		locked: () => walker.checking() ? 'check' : session && unanswered(session) ? 'predict' : undefined,
		// Only Python files have tests to replay; every edit gets a change tour from Ask's own button
		onEdited: files => files.some(f => f.endsWith('.py')) ? void offerAfterAgentEdit(files.filter(f => f.endsWith('.py'))) : undefined,
		familiarityOf: (root, file) => familiarity.familiarityOf(root, file),
		startWalkthrough: (root, walk, since) => producers.startChecked(root, walk, {}, since),
		generation: () => walker.generation,
		walking: () => walker.current()?.walk.title,
	});
	const bugHunt = new BugHunt(mentorAi, () => familiarity.refresh());
	context.subscriptions.push(walker, familiarity, producers, bugHunt);
	let panelState: PanelState = {};

	const updatePanel = () => {
		const s = session;
		if (!s) {
			// Between replays: how it has gone so far in this folder, and the latest sessions to try again
			const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const records = root ? loadRecords(root).filter(r => r.record.answered > 0) : [];
			const t = totals(records.map(r => r.record));
			panelState = records.length ? {
				summary: `${t.sessions} session${t.sessions === 1 ? '' : 's'}, ${t.correct} of ${t.answered} predictions right.`,
				recent: records.slice(0, 6).map(r => ({ test: r.record.test, score: `${r.record.correct} of ${r.record.answered}`, when: r.record.startedAt.slice(0, 10), file: r.file })),
			} : {};
			panel.update(panelState);
			return;
		}
		const step = s.steps[s.index];
		const answers = [...s.answers.values()];
		const pending = pendingQuestion(s);
		// The latest prediction stays shown until its line has finished running, calls it makes included
		const latest = [...s.answers.values()].sort((a, b) => b.question.index - a.question.index)[0];
		const after = latest && nextInFrame(s.steps, latest.question.index);
		const justAnswered = latest && s.index > latest.question.index && (after === -1 || s.index <= after) ? latest : undefined;
		panelState = {
			test: s.recording.nodeId,
			index: s.index,
			// With predictions to make, the length of the run ahead is a hint too: show only what has been seen
			total: unanswered(s) ? s.furthest + 1 : s.steps.length,
			totalKnown: !unanswered(s),
			func: callName(step.func),
			file: path.basename(step.file),
			line: step.line,
			event: step.event,
			failed: s.recording.failed,
			// pytest's reason prints values, maybe the ones being asked about: it waits until the predictions are made
			failure: s.recording.failed ? (unanswered(s)
				? { errors: ['The reason shows once you have made your predictions: it can give answers away.'], at: -1 }
				: { errors: pytestErrors(s.recording.output), at: failureStep(s.steps) }) : undefined,
			score: s.questions.size ? `Predictions: ${answers.filter(a => a.correct).length} right of ${answers.length} answered · ${s.questions.size} in this run` : '',
			question: pending ? askText(pending) : undefined,
			questionHint: pending?.variable === NEXT_LINE ? 'The line that runs next (maybe not the next line in the file)' : 'The value you expect (quotes around text are optional)',
			verdict: justAnswered ? { correct: justAnswered.correct, text: verdictText(justAnswered), sentence: verdictSentence(justAnswered), index: justAnswered.question.index } : undefined,
			values: step.event === 'return' && !step.raised && !step.awaiting
				? [{ name: 'returns', value: step.locals.return }]
				: Object.entries(step.locals).filter(([name, value]) => name !== 'return' && !uninformative(name, value)).map(([name, value]) => ({ name, value })),
			changes: changes(s.steps, s.index),
			history: valueHistory(s.steps, s.index).filter(h => h.values.length > 1).map(h => ({ name: h.name, values: h.values.slice(-8) })),
			// A tour sentence could give the answer away, so it waits until the prediction is made
			narration: pending && !/^(Hint|Why|Explain): /.test(s.narration.get(s.index) ?? '') ? undefined : s.narration.get(s.index),
			canExplain: aiProvider() !== 'off',
			comparison: s.comparison,
			unrun: s.showUnrun,
			// The shape and length of the run ahead could hint at answers, so the timeline waits until they're made
			timeline: unanswered(s) ? undefined : {
				depths: s.timelineDepths ??= bucketDepths(s.steps),
				marks: [
					...[...s.questions.values()].map(q => {
						const a = s.answers.get(q.index);
						return { index: q.index, kind: !a ? 'question' : a.correct ? 'right' : 'wrong' };
					}),
					...(s.recording.failed && failureStep(s.steps) >= 0 && !unanswered(s) ? [{ index: failureStep(s.steps), kind: 'failure' }] : []),
				],
			},
			stack: callStack(s.steps, s.index).map(c => ({ func: callName(c.func), file: path.basename(c.file), line: c.line, index: c.index })),
		};
		panel.update(panelState);
	};

	// Settings and global state can both read back old values for a moment after a write. So this window keeps
	// what it saved in memory; global state is only for another window mid-check, or a crash.
	let savedHere: Record<string, boolean | undefined> | undefined;
	let lastRestored: { values: Record<string, boolean | undefined>; at: number } | undefined;

	const restoreAi = async () => {
		const saved = savedHere ?? context.globalState.get<Record<string, boolean | undefined>>(AI_RESTORE_KEY);
		if (!saved) {
			return;
		}
		savedHere = undefined;
		lastRestored = { values: saved, at: Date.now() };
		for (const [section, key] of AI_SETTINGS) {
			await vscode.workspace.getConfiguration(section).update(key, saved[`${section}.${key}`], vscode.ConfigurationTarget.Global).then(undefined, () => undefined);
		}
		await context.globalState.update(AI_RESTORE_KEY, undefined);
	};

	const turnAiOff = async (): Promise<boolean> => {
		if (!savedHere) {
			const recent = lastRestored && Date.now() - lastRestored.at < 10_000 ? lastRestored.values : undefined;
			// Another window mid-check saved the person's real settings: keep those
			const otherWindow = recent ? undefined : context.globalState.get<Record<string, boolean | undefined>>(AI_RESTORE_KEY);
			savedHere = recent ?? otherWindow ?? Object.fromEntries(AI_SETTINGS.map(([section, key]) =>
				[`${section}.${key}`, vscode.workspace.getConfiguration(section).inspect<boolean>(key)?.globalValue]));
			// Saved before changing anything, so a crash mid-check still restores on the next start
			await context.globalState.update(AI_RESTORE_KEY, savedHere);
		}
		for (const [section, key, value] of AI_SETTINGS) {
			if (vscode.workspace.getConfiguration(section).get<boolean>(key) !== value) {
				await vscode.workspace.getConfiguration(section).update(key, value, vscode.ConfigurationTarget.Global).then(undefined, () => undefined);
			}
		}
		// A workspace or folder setting can keep AI on despite the user setting: the record must say so
		return AI_SETTINGS.every(([section, key, value]) => vscode.workspace.getConfiguration(section).get<boolean>(key) === value);
	};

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
	const errorDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('errorForeground'), margin: '0 0 0 2em', fontStyle: 'italic' },
		backgroundColor: new vscode.ThemeColor('inputValidation.errorBackground'),
		isWholeLine: true,
	});
	const unrunDeco = vscode.window.createTextEditorDecorationType({ opacity: '0.4' });
	const rightDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('testing.iconPassed'), margin: '0 0 0 2em' },
	});
	const wrongDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('testing.iconFailed'), margin: '0 0 0 2em' },
	});
	const askDeco = vscode.window.createTextEditorDecorationType({
		after: { color: new vscode.ThemeColor('editorWarning.foreground'), margin: '0 0 0 1em', fontWeight: 'bold' },
	});
	const status = vscode.window.createStatusBarItem('mentor.position', vscode.StatusBarAlignment.Left, 1000);
	status.name = 'Mentor Replay';
	status.command = 'mentor.next';
	status.tooltip = new vscode.MarkdownString('**Mentor replay**\n\nNext: `Alt+]` · Back: `Alt+[`\n\nSkip calls: `Alt+\\` · Finish function: `Alt+Shift+\\`\n\nStop: `Esc`');

	// Editors decorated during the session, visible or not, so stopping clears all of them
	const decorated = new Set<vscode.TextEditor>();
	const clearDecorations = () => {
		for (const editor of new Set([...vscode.window.visibleTextEditors, ...decorated])) {
			editor.setDecorations(lineDeco, []);
			editor.setDecorations(valueDeco, []);
			editor.setDecorations(trailDeco, []);
			editor.setDecorations(rightDeco, []);
			editor.setDecorations(errorDeco, []);
			editor.setDecorations(wrongDeco, []);
			editor.setDecorations(askDeco, []);
			editor.setDecorations(unrunDeco, []);
		}
		decorated.clear();
	};

	const show = async () => {
		const s = session;
		if (!s) {
			return;
		}
		const step = s.steps[s.index];
		const editor = await vscode.window.showTextDocument(vscode.Uri.file(asOpen(step.file)), { preview: true, viewColumn: vscode.ViewColumn.One, preserveFocus: false });
		if (session !== s) {
			return; // stopped while the file was opening
		}
		clearDecorations();
		decorated.add(editor);
		const line = editor.document.lineAt(Math.min(Math.max(step.line, 1), editor.document.lineCount) - 1);
		editor.setDecorations(lineDeco, [line.range]);
		const values = inlineValues(s.steps, s.index).filter(v => v.line >= 1 && v.line <= editor.document.lineCount);
		const at = (v: { line: number; text: string }): vscode.DecorationOptions => {
			const end = editor.document.lineAt(v.line - 1).range.end;
			return { range: new vscode.Range(end, end), renderOptions: { after: { contentText: clip(v.text) } }, hoverMessage: new vscode.MarkdownString().appendCodeblock(v.text, 'text') };
		};
		// Predictions already made in this call replace the plain values on their lines, marked right or wrong
		const verdicts = new Map<number, Answer>();
		for (const answer of s.answers.values()) {
			if (answer.question.frame === step.frame && answer.question.index < s.index && answer.question.line !== step.line) {
				verdicts.set(answer.question.line, answer);
			}
		}
		const verdictsOn = (correct: boolean) => [...verdicts].filter(([, a]) => a.correct === correct).map(([line, a]) => at({ line, text: verdictText(a) }));
		editor.setDecorations(valueDeco, step.raised ? [] : values.filter(v => v.current).map(at));
		editor.setDecorations(errorDeco, step.raised ? values.filter(v => v.current).map(at) : []);
		// mentor.inCodeVisuals off: only the current line and the panel, to compare with and without (an open question in the vision)
		const visualsOn = vscode.workspace.getConfiguration('mentor').get<boolean>('inCodeVisuals', true);
		editor.setDecorations(trailDeco, visualsOn ? values.filter(v => !v.current && !verdicts.has(v.line)).map(at) : []);
		editor.setDecorations(rightDeco, verdictsOn(true));
		editor.setDecorations(wrongDeco, verdictsOn(false));
		if (s.showUnrun) {
			editor.setDecorations(unrunDeco, unrunIn(s, step.file, editor.document.getText()).map(n => editor.document.lineAt(n - 1).range));
		}
		const pending = pendingQuestion(s);
		editor.setDecorations(askDeco, pending ? [{ range: new vscode.Range(line.range.end, line.range.end), renderOptions: { after: { contentText: `❓ ${askText(pending)}  (Alt+] to answer)` } } }] : []);
		editor.selection = new vscode.Selection(line.range.start, line.range.start);
		editor.revealRange(line.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		// Tables between lines and arrows need the Code Mentor editor; in plain VS Code the command is missing
		const loop = visualsOn ? loopBlock(s.steps, s.index) : undefined;
		const call = visualsOn ? callVisuals(s.steps, s.index) : {};
		const blocks = [loop, call.label].filter((b): b is Block => !!b);
		const arrows = call.arrow ? [call.arrow] : [];
		const drawn = await vscode.commands.executeCommand<number>('_mentor.setVisuals', editor.document.uri, { blocks, arrows }).then(n => n ?? 0, () => 0);
		s.visuals = { blocks: blocks.length, arrows: arrows.length, drawn };
		const score = s.answers.size ? ` · ${[...s.answers.values()].filter(a => a.correct).length} of ${s.answers.size} right` : '';
		status.text = `$(debug-step-over) ${unanswered(s) ? `Step ${s.index + 1}` : `${s.index + 1}/${s.steps.length}`} · ${callName(step.func)}${step.event === 'return' ? step.yielded ? ' yielding' : ' returning' : ''}${score}${pending ? ' · $(question) predict' : ''}`;
		status.show();
		updatePanel();
		// Esc only stops a replay when no prediction is waiting: it is too easy to press by accident
		void vscode.commands.executeCommand('setContext', 'mentor.questionsWaiting', unanswered(s));
		askPanel.refresh();
		// Arriving at a question opens the answer box at once: otherwise people type their answer into the code.
		// Esc closes it to keep looking; Alt+] opens it again.
		if (pending && s.askedOnArrival !== pending.index) {
			s.askedOnArrival = pending.index;
			void ask(s, pending).then(answered => answered && session === s && s.index === pending.index ? goTo(pending.index + 1) : undefined);
		}
	};

	const stop = async () => {
		const s = session;
		if (!s) {
			return;
		}
		session = undefined;
		lastSession = s;
		clearDecorations();
		await vscode.commands.executeCommand('_mentor.clearVisuals').then(undefined, () => undefined);
		status.hide();
		await vscode.commands.executeCommand('setContext', 'mentor.replaying', false);
		await vscode.commands.executeCommand('setContext', 'mentor.questionsWaiting', false);
		askPanel.refresh();
		await restoreAi();
		updatePanel();
		if (s.answers.size) {
			const answers = [...s.answers.values()];
			const saved = s.saved?.file;
			// Not awaited: the message stays up until dismissed and must not hold up the next command
			void vscode.window.showInformationMessage(`Mentor: you predicted ${answers.filter(a => a.correct).length} of ${answers.length} values right in ${s.recording.selector}.`, ...(saved ? ['Copy for Pull Request', 'Show Record'] : []))
				.then(async choice => {
					if (choice === 'Show Record' && saved) {
						await vscode.window.showTextDocument(vscode.Uri.file(saved));
					} else if (choice && saved) {
						await copySummary(saved);
					}
				});
		}
	};

	const saveAnswers = (s: Session) => {
		if (!s.saved) {
			return;
		}
		const root = s.recording.root;
		try {
			saveRecord(s.saved.file, s.saved.record, [...s.answers.values()].map(a => ({
				file: path.relative(root, a.question.file).split(path.sep).join('/'), line: a.question.line, variable: a.question.variable,
				predicted: a.predicted, actual: a.question.actual, correct: a.correct, skipped: a.skipped,
			})));
			familiarity.refresh(); // a prediction answered moves the map's colors
		} catch (err) {
			void vscode.window.showErrorMessage(`Mentor: could not save your answers to ${s.saved.file}: ${err instanceof Error ? err.message : err}`);
		}
	};

	// `given` lets a test pass the answer instead of typing it. Returns false if the person backed out.
	const ask = async (s: Session, q: Question, given?: unknown): Promise<boolean> => {
		const predicted = typeof given === 'string' ? given : await vscode.window.showInputBox({
			title: `Predict (${s.answers.size + 1} of ${s.questions.size})`,
			prompt: q.variable === NEXT_LINE ? `${askText(q)} Answer with the number of the line that runs next: it may not be the next line in the file.` : `${askText(q)} Type the value you expect; quotes around text are optional.`,
			placeHolder: 'Your answer. An empty answer skips the question.',
			ignoreFocusOut: true,
		});
		if (predicted === undefined || session !== s) {
			return false;
		}
		if (s.answers.has(q.index) || s.index !== q.index) {
			return false; // answered or moved on meanwhile (in the panel) while this box was open: the first answer stands
		}
		if (typeof given === 'string') {
			void vscode.commands.executeCommand('workbench.action.closeQuickOpen'); // a box asking the same question may be open
		}
		const skipped = predicted.trim() === '';
		s.answers.set(q.index, { question: q, predicted: predicted.trim(), skipped, correct: !skipped && isCorrect(predicted, q.actual) });
		saveAnswers(s);
		return true;
	};

	// Moving forward never jumps past an unanswered question: it stops there, or asks if it is already there
	const goTo = async (index: number, given?: unknown) => {
		const s = session;
		if (!s) {
			return;
		}
		if (index > s.index) {
			const firstPending = (from: number) => [...s.questions.values()].filter(q => !s.answers.has(q.index) && q.index >= from && q.index < index).sort((a, b) => a.index - b.index)[0];
			const pending = firstPending(s.index);
			if (pending && pending.index > s.index) {
				index = pending.index;
			} else if (pending) {
				if (!await ask(s, pending, given)) {
					return;
				}
				// Answering this one doesn't open the way past the next one
				index = firstPending(s.index + 1)?.index ?? index;
			}
		}
		if (index >= s.steps.length) {
			const done = s.questions.size ? ` Predictions: ${[...s.answers.values()].filter(a => a.correct).length} of ${s.questions.size} right.` : '';
			void vscode.window.showInformationMessage(`Mentor: end of the recording.${done} Press Esc to stop or Alt+[ to go back.`);
			await show();
			return;
		}
		s.index = Math.max(0, index);
		s.furthest = Math.max(s.furthest, s.index);
		await show();
	};

	const next = (given?: unknown) => session && goTo(session.index + 1, given);
	const prev = () => session && goTo(session.index - 1);
	// Skip over the calls this line makes; at the end of a call, carry on in the caller
	const over = () => session && goTo(orNext(nextInFrame(session.steps, session.index), session));
	const out = () => session && goTo(orNext(stepOut(session.steps, session.index), session));

	// `replayOnly` records without asking for predictions (used after an edit, when the person already knows the answers)
	// A newer start wins: a recording that finishes after another replay began is dropped, not installed over it
	let starting = 0;
	/** The last recording that has finished: recording is running while `starting` is ahead of it. */
	let settled = 0;
	const start = async (uri: vscode.Uri, selector: string, replayOnly = false) => {
		const token = ++starting;
		await stop();
		await walker.stop();
		if (walker.current()) {
			return; // they chose to keep their understanding check
		}
		const recording = await recordTest(context, uri, selector).finally(() => settled = Math.max(settled, token));
		if (!recording || token !== starting) {
			return;
		}
		// A walkthrough started while the test was recording: the replay asked for first gives way
		if (walker.current()) {
			void vscode.window.showInformationMessage(`Mentor: the replay of ${selector} is ready, but a walkthrough is open. Replay it again when you're done.`);
			return;
		}
		const max = replayOnly ? 0 : vscode.workspace.getConfiguration('mentor', uri).get<number>('questionsPerSession', 5);
		const sources = new Map<string, string[]>();
		const lineOf = (file: string, line: number) => {
			if (!sources.has(file)) {
				sources.set(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : []);
			}
			return sources.get(file)![line - 1];
		};
		const watched = context.workspaceState.get<string[]>(WATCHED_KEY, []);
		if (max === 0 && !watched.includes(recording.nodeId)) {
			await context.workspaceState.update(WATCHED_KEY, [...watched, recording.nodeId]); // seen without predicting
		}
		const previous = loadRecords(recording.root).filter(r => r.record.test === recording.nodeId);
		const attempt = previous.length + 1;
		// Answers already seen in earlier attempts can't be asked again: the record shows them
		const seen = new Set(previous.flatMap(r => r.record.answers.map(a => `${a.file}:${a.line}:${a.variable}:${a.actual}`)));
		const relative = (file: string) => path.relative(recording.root, file).split(path.sep).join('/');
		const questions = findQuestions(recording.steps, max, lineOf, attempt, selector.split('::').pop(), q => seen.has(`${relative(q.file)}:${q.line}:${q.variable}:${q.actual}`));
		if (max > 0 && questions.length === 0 && previous.length) {
			void vscode.window.showInformationMessage('Mentor: you have seen all the answers for this test, so this replay has no predictions. Edit it, or try another test.');
		}
		const files = [...new Set(recording.steps.map(step => step.file))];
		const saved = questions.length ? await newRecord(recording.root, recording.nodeId, files, recording.steps.length, recording.failed, questions.length, watched.includes(recording.nodeId)) : undefined;
		if (saved && vscode.workspace.getConfiguration('mentor').get<boolean>('aiOffDuringChecks', true)) {
			saved.record.aiSuggestionsOff = await turnAiOff();
		}
		if (token !== starting) {
			return; // another replay started meanwhile; AI settings are restored when that one stops
		}
		session = { recording, steps: recording.steps, index: 0, questions: new Map(questions.map(q => [q.index, q])), answers: new Map(), saved, narration: new Map(), visuals: { blocks: 0, arrows: 0, drawn: 0 }, furthest: 0 };
		// Predictions to make: a diagram left open (a recorded call has the real values) mustn't give them away
		if (questions.length) {
			askPanel.stop();
			askPanel.closeDiagram();
		}
		await vscode.commands.executeCommand('setContext', 'mentor.replaying', true);
		panel.reveal();
		await show();
		if (recording.timedOut) {
			void vscode.window.showWarningMessage(`Mentor: ${selector} was still running after ${Math.round(RECORD_TIMEOUT_MS / 60_000)} minutes, so it was stopped. The replay shows what ran until then.`);
		}
		if (recording.truncated) {
			void vscode.window.showWarningMessage('Mentor: this test runs a lot of code. Only its first 20,000 steps were recorded, so the replay stops early.');
		}
		if (recording.failed && !replayOnly) {
			const why = session && !unanswered(session) ? pytestErrors(recording.output)[0] : undefined;
			void vscode.window.showWarningMessage(`Mentor: ${selector} failed${why ? `: ${why}` : ''}. Step through to see how it got there.`, ...(failureStep(recording.steps) >= 0 ? ['Jump to the Failure'] : []))
				.then(choice => choice ? toFailure() : undefined);
		}
	};

	// Moving forward still stops at unanswered questions on the way
	const toFailure = async () => {
		const s = session;
		const at = s ? failureStep(s.steps) : -1;
		if (!s || at === -1) {
			void vscode.window.showInformationMessage('Mentor: nothing raised an exception in this run.');
			return;
		}
		await goTo(at);
	};

	// Back to the step that gave a variable its current value (or, for an argument, to the call that passed it)
	const whereSet = async (given?: unknown) => {
		const s = session;
		const editor = vscode.window.activeTextEditor;
		const word = editor && editor.document.getWordRangeAtPosition(editor.selection.active, /[A-Za-z_]\w*/);
		const name = typeof given === 'string' ? given : word && editor!.document.getText(word);
		if (!s || !name) {
			return;
		}
		const origin = valueOrigin(s.steps, s.index, name);
		if (origin === -1) {
			void vscode.window.showInformationMessage(`Mentor: ${name} has had this value since the run started here.`);
			return;
		}
		await goTo(origin);
	};

	const toggleUnrun = async () => {
		const s = session;
		if (!s) {
			return;
		}
		if (!s.showUnrun && unanswered(s)) {
			void vscode.window.showInformationMessage('Mentor: make your predictions first. Showing the lines that never run would give away which way the code goes.');
			return;
		}
		s.showUnrun = !s.showUnrun;
		await show();
	};

	const recordAgain = async () => {
		const previous = session ?? lastSession;
		if (!previous) {
			void vscode.window.showErrorMessage('Mentor: replay a test first, then edit the code and run this.');
			return;
		}
		if (session && unanswered(session)) {
			void vscode.window.showInformationMessage('Mentor: make your predictions first. Comparing with a new run would show what this one does.');
			return;
		}
		const at = previous.index;
		await start(previous.recording.uri, previous.recording.selector, true);
		const s = session;
		if (!s || s.recording === previous.recording) {
			return; // the recording failed and has already said why
		}
		s.comparison = compareRuns(previous.steps, s.steps);
		s.index = matchingStep(previous.steps, at, s.steps);
		await show();
		void vscode.window.showInformationMessage(`Mentor: ${s.comparison}`);
	};

	// Editing a recorded file mid-replay: offer once to record again and compare
	const onSave = (document: vscode.TextDocument) => {
		const s = session;
		const file = realPath(document.uri.fsPath);
		if (!s || s.offeredAgain || !s.steps.some(step => samePath(step.file, file))) {
			return;
		}
		s.offeredAgain = true;
		void vscode.window.showInformationMessage(`Mentor: ${path.basename(document.uri.fsPath)} changed since this run was recorded. Record again and compare?`, 'Record Again')
			.then(choice => choice ? recordAgain() : undefined);
	};

	const recordAtCursor = async (uri?: unknown, selector?: unknown) => {
		if (uri instanceof vscode.Uri && typeof selector === 'string') {
			return start(uri, selector); // from a code lens
		}
		const editor = vscode.window.activeTextEditor;
		const line = editor?.selection.active.line ?? 0;
		const test = editor && testAt(editor.document.getText(), line);
		if (!editor || !test) {
			void vscode.window.showErrorMessage('Mentor: replay works on Python tests (pytest). Put the cursor inside a test function (def test_...), or click "Replay with Mentor" above one. For other languages, try a walkthrough or a quiz in Ask.');
			return;
		}
		await start(editor.document.uri, test);
	};

	// "Replay" above every pytest test, so nobody has to find the command
	const lenses: vscode.CodeLensProvider = {
		provideCodeLenses: document => {
			if (!/(^|[\\/])(test_[^\\/]*|[^\\/]*_test|tests)\.py$/.test(document.fileName)) {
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

	// Starts a session on a test that covers `file` (default: the file on screen). `selector` skips the choice of test.
	const sessionForFile = async (file?: unknown, selector?: unknown) => {
		const target = typeof file === 'string' ? file : file instanceof vscode.Uri ? file.fsPath : vscode.window.activeTextEditor?.document.uri.fsPath;
		if (!target || !target.endsWith('.py')) {
			void vscode.window.showErrorMessage('Mentor: open a Python file first.');
			return;
		}
		const tests = (await testsFor(target)).filter(t => typeof selector !== 'string' || t.selector === selector);
		if (tests.length === 0) {
			void vscode.window.showInformationMessage(`Mentor: no test mentions ${path.basename(target)}. Write one, then click "Replay with Mentor" above it.`);
			return;
		}
		const pick = tests.length === 1 ? tests[0] : await vscode.window.showQuickPick(tests, { title: `Replay a test that uses ${path.basename(target)}`, placeHolder: 'Which test?', matchOnDescription: true });
		if (pick) {
			await start(pick.uri, pick.selector);
		}
	};

	const offerAfterAgentEdit = async (files: string[]) => {
		lastAgentEdits = files;
		if (session) {
			return; // don't interrupt a session in progress
		}
		const names = files.map(f => path.basename(f));
		const what = names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more file${names.length > 2 ? 's' : ''}`;
		const choice = await vscode.window.showInformationMessage(`Claude Code edited ${what}. Replay a test to check you understand the change?`, 'Replay a Test', 'Not Now');
		if (choice === 'Replay a Test') {
			const file = files.length === 1 ? files[0] : (await vscode.window.showQuickPick(files.map(f => ({ label: path.basename(f), description: vscode.workspace.asRelativePath(f), file: f })), { placeHolder: 'Which edited file?' }))?.file;
			if (file) {
				await sessionForFile(file);
			}
		}
	};

	// ---- AI: explanations, hints and the narrated tour ----

	// Nothing leaves the machine without the person seeing what and agreeing to it
	const allowedToSend = async (provider: Provider): Promise<boolean> => {
		if (context.workspaceState.get<boolean>('mentor.aiAllowed') || !vscode.workspace.getConfiguration('mentor.ai').get<boolean>('confirmBeforeSending', true)) {
			return true;
		}
		const name = provider === 'claude' ? 'Claude (your Claude Code login)' : 'ChatGPT (your Codex login)';
		const choice = await vscode.window.showWarningMessage(`Send this code and its recorded values to ${name}?`, {
			modal: true,
			detail: 'The file being replayed and the values on screen are sent. Values of variables named like passwords, keys or tokens are hidden first. It counts against your own subscription.'
				+ (provider === 'codex' ? ' Codex runs in its read-only sandbox, which can still read other files on this machine while answering; Claude is run with every tool switched off.' : ''),
		}, 'Send Once', 'Always in This Folder');
		if (choice === 'Always in This Folder') {
			await context.workspaceState.update('mentor.aiAllowed', true);
		}
		return !!choice;
	};

	// AI help used during a session with predictions goes in its record
	const countHelp = (s: Session, kind: 'hints' | 'explanations' | 'tours') => {
		if (s.saved) {
			s.saved.record.aiHelp[kind]++;
			saveAnswers(s);
		}
	};

	const runAi = async (title: string, prompt: string): Promise<string | undefined> => {
		const provider = aiProvider();
		if (provider === 'off') {
			const choice = await vscode.window.showInformationMessage('Mentor: AI is switched off.', 'Choose an AI Tool');
			if (choice) {
				await vscode.commands.executeCommand('workbench.action.openSettings', 'mentor.ai.provider');
			}
			return undefined;
		}
		if (!await allowedToSend(provider)) {
			return undefined;
		}
		const model = vscode.workspace.getConfiguration('mentor.ai').get<string>('model', '');
		try {
			return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, (_progress, token) => askAi(prompt, provider, model, token));
		} catch (err) {
			if (!(err instanceof vscode.CancellationError)) {
				void vscode.window.showErrorMessage(`Mentor: ${err instanceof Error ? err.message : err}`);
			}
			return undefined;
		}
	};

	const explain = async (index?: unknown) => {
		const s = session;
		if (!s) {
			void vscode.window.showErrorMessage('Mentor: replay a test first.');
			return;
		}
		const at = typeof index === 'number' ? index : s.index;
		const step = s.steps[at];
		const pending = s.questions.get(at);
		const isPending = pending && !s.answers.has(at);
		// A wrong answer on the line just run (or on this one) is what most needs explaining
		let answer = s.answers.get(at);
		for (let j = at - 1; j >= 0 && !answer; j--) {
			if (s.steps[j].frame === step.frame) {
				answer = s.answers.get(j);
				break;
			}
		}
		const wrong = answer && !answer.correct && !answer.skipped ? { variable: answer.question.variable, predicted: answer.predicted, actual: answer.question.actual } : undefined;
		const prompt = explainPrompt(step, numberedSource(step.file, step.line), isPending ? (pending.variable === NEXT_LINE ? `which line runs after line ${pending.line}` : pending.variable === 'return' ? `what ${callName(pending.func)} ${pending.yields ? 'yields next' : 'returns'}` : `the value of ${pending.variable} after line ${pending.line} runs`) : undefined, wrong);
		const text = await runAi(isPending ? 'Mentor: asking for a hint…' : 'Mentor: asking for an explanation…', prompt);
		if (text && session === s) {
			countHelp(s, isPending ? 'hints' : 'explanations');
			if (isPending && givesAway(text, pending.actual, fs.readFileSync(step.file, 'utf8').split('\n')[step.line - 1] ?? '')) {
				s.narration.set(s.index, 'Hint: the AI\'s hint gave the answer away, so it is not shown. Try Explain after you answer.');
				panel.reveal();
				updatePanel();
				return;
			}
			// An explanation can also mention what a later line produces; if that is the answer to a waiting question, hold it back
			if (!isPending && mentionsLaterAnswer(s, text)) {
				s.narration.set(s.index, `${at !== s.index ? 'Why' : 'Explain'}: the explanation mentioned a value you haven't predicted yet, so it is not shown. Ask again after your predictions.`);
				panel.reveal();
				updatePanel();
				return;
			}
			// Explaining an earlier line (a wrong answer) is shown where the person is now
			s.narration.set(s.index, isPending ? `Hint: ${text}` : at !== s.index ? `Why: ${text}` : text);
			panel.reveal();
			updatePanel();
		}
	};

	const explainFailure = async () => {
		const s = session;
		const at = s ? failureStep(s.steps) : -1;
		if (!s || !s.recording.failed || at === -1) {
			void vscode.window.showInformationMessage('Mentor: this run did not fail.');
			return;
		}
		if (unanswered(s)) {
			void vscode.window.showInformationMessage('Mentor: make your predictions first. Explaining the failure would show where the run goes.');
			return;
		}
		const step = s.steps[at];
		const text = await runAi('Mentor: asking why the test failed…', failurePrompt(step, numberedSource(step.file, step.line), pytestErrors(s.recording.output)));
		if (text && session === s) {
			countHelp(s, 'explanations');
			s.narration.set(s.index, `Failure: ${text}`);
			panel.reveal();
			updatePanel();
		}
	};

	const tour = async () => {
		const s = session;
		if (!s) {
			void vscode.window.showErrorMessage('Mentor: replay a test first.');
			return;
		}
		if (unanswered(s)) {
			void vscode.window.showInformationMessage('Mentor: the tour narrates the whole run, so it waits until you have made your predictions. Use Hint for help now.');
			return;
		}
		// The moments that matter: each call starting, each question, each return. At most 20.
		const seen = new Set<number>();
		const moments = s.steps.map((step, i) => ({ step, i }))
			.filter(({ step, i }) => step.event === 'return' || s.questions.has(i) || (!seen.has(step.frame) && !!seen.add(step.frame)))
			.slice(0, 20)
			.map(({ step, i }) => ({ n: i + 1, step }));
		const files = [...new Set(moments.map(m => m.step.file))];
		const sources = files.map(file => `File ${path.basename(file)}:\n${numberedSource(file, moments.find(m => m.step.file === file)!.step.line)}`);
		const text = await runAi('Mentor: writing a tour of this run…', tourPrompt(moments, sources));
		if (!text || session !== s) {
			return;
		}
		countHelp(s, 'tours');
		let added = 0;
		for (const [n, sentence] of parseTour(text)) {
			if (s.steps[n - 1] && !s.narration.has(n - 1)) {
				s.narration.set(n - 1, sentence);
				added++;
			}
		}
		panel.reveal();
		updatePanel();
		void vscode.window.showInformationMessage(added ? `Mentor: tour ready, ${added} moments narrated in the Mentor panel. Step through to read them.` : 'Mentor: the AI reply could not be read as a tour. Try again.');
	};

	// Hovering a variable during a replay shows every value it has held in this call so far
	const hovers: vscode.HoverProvider = {
		provideHover: (document, position) => {
			const s = session;
			const range = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*/);
			if (!s || !range || !samePath(s.steps[s.index].file, realPath(document.uri.fsPath)) || document.lineAt(position.line).text.slice(0, range.start.character).includes('#')) {
				return undefined; // shortcut: a '#' inside a string earlier on the line also counts as a comment
			}
			const name = document.getText(range);
			const history = valueHistory(s.steps, s.index).find(h => h.name === name);
			if (!history) {
				return undefined;
			}
			const markdown = new vscode.MarkdownString(`**${name}** in this call of ${callName(s.steps[s.index].func)}, so far:\n\n`);
			markdown.appendCodeblock(history.values.slice(-12).map(v => `line ${String(v.line).padEnd(4)} ${v.value}`).join('\n'), 'text');
			if (valueOrigin(s.steps, s.index, name) >= 0) {
				markdown.appendMarkdown(`[$(arrow-left) Go back to where it got this value](command:mentor.whereSet?${encodeURIComponent(JSON.stringify([name]))})`);
				markdown.isTrusted = { enabledCommands: ['mentor.whereSet'] };
				markdown.supportThemeIcons = true;
			}
			return new vscode.Hover(markdown, range);
		},
	};

	const showHistory = async () => {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const records = root ? loadRecords(root).map(r => r.record) : [];
		if (records.length === 0) {
			void vscode.window.showInformationMessage('Mentor: no saved sessions in this folder yet. Replay a test and make a prediction first.');
			return;
		}
		const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: historyMarkdown(records) });
		await vscode.commands.executeCommand('markdown.showPreview', document.uri).then(undefined, () => vscode.window.showTextDocument(document));
	};

	// From a saved record: the same test again, with fresh questions
	const replayRecord = async (file?: unknown) => {
		if (typeof file !== 'string') {
			return;
		}
		const root = path.resolve(file, '..', '..', '..');
		const record = loadRecords(root).find(r => r.file === file)?.record;
		if (!record) {
			return;
		}
		const [testFile, ...selector] = record.test.split('::');
		await start(vscode.Uri.file(path.join(root, testFile)), selector.join('::'));
	};

	// Clicking a test name in pytest's output in the terminal records and replays it
	const terminalLinks: vscode.TerminalLinkProvider<vscode.TerminalLink & { file: string; selector: string }> = {
		provideTerminalLinks: ({ line }) => testsInTerminalLine(line).map(t =>
			({ startIndex: t.start, length: t.length, tooltip: 'Replay this test with Mentor', file: t.file, selector: t.selector })),
		handleTerminalLink: async link => {
			const folders = vscode.workspace.workspaceFolders ?? [];
			let file = path.isAbsolute(link.file) ? link.file : folders.map(f => path.join(f.uri.fsPath, link.file)).find(candidate => fs.existsSync(candidate));
			if (!file) {
				// pytest prints paths relative to where it ran, which may be a subfolder
				const suffix = link.file.split(/[\\/]/).join(path.sep);
				file = (await vscode.workspace.findFiles(`**/${path.basename(link.file)}`, EXCLUDE, 50)).map(u => u.fsPath).find(f => f.endsWith(path.sep + suffix));
			}
			if (!file || !fs.existsSync(file)) {
				void vscode.window.showErrorMessage(`Mentor: cannot find ${link.file} in the open folder.`);
				return;
			}
			await start(vscode.Uri.file(file), link.selector);
		},
	};

	context.subscriptions.push(
		vscode.window.registerTerminalLinkProvider(terminalLinks),
		vscode.commands.registerCommand('mentor.history', showHistory),
		vscode.commands.registerCommand('mentor.openSample', (open?: unknown) => openSample(context, open !== false)),
		vscode.commands.registerCommand('mentor.setupPython', () => setupPython(output)),
		vscode.commands.registerCommand('mentor.replayRecord', replayRecord),
		vscode.languages.registerHoverProvider({ language: 'python', scheme: 'file' }, hovers),
		vscode.commands.registerCommand('mentor.explain', explain),
		vscode.commands.registerCommand('mentor.recordAgain', recordAgain),
		vscode.commands.registerCommand('mentor.toFailure', toFailure),
		vscode.commands.registerCommand('mentor.explainFailure', explainFailure),
		vscode.commands.registerCommand('mentor.goToStep', (index: unknown, given?: unknown) => typeof index === 'number' ? goTo(index, given) : undefined),
		vscode.commands.registerCommand('mentor.whereSet', whereSet),
		vscode.commands.registerCommand('mentor.toggleUnrun', toggleUnrun),
		vscode.workspace.onDidSaveTextDocument(onSave),
		vscode.commands.registerCommand('mentor.tour', tour),
		vscode.window.registerWebviewViewProvider(MentorPanel.viewId, panel),
		vscode.window.registerWebviewViewProvider(AskPanel.viewId, askPanel, { webviewOptions: { retainContextWhenHidden: true } }),
		vscode.commands.registerCommand('mentor.askAbout', () => askPanel.askAbout()),
		vscode.commands.registerCommand('mentor.ask.build', () => askPanel.startBuild()),
		vscode.commands.registerCommand('mentor.ask.history', () => askPanel.openHistory()),
		vscode.commands.registerCommand('mentor.chooseAi', () => vscode.commands.executeCommand('workbench.action.openSettings', 'mentor.ai.provider')),
		vscode.commands.registerCommand('mentor.ask.open', () => vscode.commands.executeCommand(`${AskPanel.viewId}.focus`)),
		vscode.workspace.onDidChangeWorkspaceFolders(() => session ? undefined : updatePanel()),
		watchAgentEdits(files => void offerAfterAgentEdit(files)),
		vscode.commands.registerCommand('mentor.copySummary', copySummary),
		vscode.commands.registerCommand('mentor.postSummary', postSummary),
		vscode.commands.registerCommand('mentor.setupAgentHook', () => setupAgentHook(context)),
		vscode.commands.registerCommand('mentor.sessionForFile', sessionForFile),
		{ dispose: () => void restoreAi() },
		lineDeco, valueDeco, trailDeco, rightDeco, wrongDeco, askDeco, errorDeco, unrunDeco, status,
		vscode.languages.registerCodeLensProvider({ language: 'python', scheme: 'file' }, lenses),
		vscode.commands.registerCommand('mentor.record', recordAtCursor),
		vscode.commands.registerCommand('mentor.next', next),
		vscode.commands.registerCommand('mentor.prev', prev),
		vscode.commands.registerCommand('mentor.over', over),
		vscode.commands.registerCommand('mentor.out', out),
		vscode.commands.registerCommand('mentor.stop', stop),
		// The call the replay is in, as a memory diagram with the values the run really had; not before the predictions, it would give them away
		vscode.commands.registerCommand('mentor.replay.diagram', () => {
			const s = session;
			if (!s) {
				void vscode.window.showInformationMessage('Mentor: replay a test first. The diagram shows one call from the run.');
				return;
			}
			if (unanswered(s)) {
				void vscode.window.showInformationMessage('Mentor: make your predictions first. The diagram shows the real values, so it would give them away.');
				return;
			}
			const diagram = diagramFromRun(s.steps, s.index, s.recording.selector, file => path.relative(s.recording.root, file).split(path.sep).join('/'), randomUUID());
			if (!diagram) {
				void vscode.window.showInformationMessage('Mentor: this call doesn\'t change any variables, so there is nothing to draw. Step into a function that does.');
				return;
			}
			askPanel.openRecorded(diagram, s.recording.root);
		}),
	);

	void restoreAi(); // a previous window may have closed mid-check
	updatePanel();
	void continuePractice(context);
	// Ask lives on the right, like Cursor's chat: show it once in each new profile
	if (!context.globalState.get('mentor.askShown') && !process.env.MENTOR_SMOKE_USER_DATA) {
		void context.globalState.update('mentor.askShown', true);
		void vscode.commands.executeCommand(`${AskPanel.viewId}.focus`).then(() => vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), () => undefined);
	}
	// A tour left open last time: offer to pick it up (not in tests, which start fresh)
	if (!process.env.MENTOR_SMOKE_USER_DATA) {
		void producers.offerResume();
	}
	// The very first launch, with no folder open: show how to start
	if (!context.globalState.get('mentor.welcomed') && !vscode.workspace.workspaceFolders?.length && !process.env.MENTOR_SMOKE_USER_DATA) {
		void context.globalState.update('mentor.welcomed', true);
		void vscode.commands.executeCommand('workbench.action.openWalkthrough', 'codementor.mentor#start', false);
	}

	// For tests: a read-only view of what the add-on is doing
	return {
		walk: () => walker.panelState() && { ...walker.panelState()!, drawn: walker.drawn },
		ask: () => askPanel.state(),
		sendToAsk: (text: string) => askPanel.send(text),
		askCheckpoint: (action: string) => askPanel.checkpointAction(action),
		runAskTests: (index: number) => askPanel.runTests(index, askPanel.state().messages[index]?.suggest?.command ?? ''),
		lastNote: () => producers.lastNoteFile,
		bugHunt: () => bugHunt.state(),
		walkSaved: () => walker.saved(),
		askNew: () => askPanel.newChat(),
		askHistory: () => askPanel.historyCount(),
		resumeWalk: () => { const saved = walker.saved(); return saved ? walker.resume(saved) : Promise.resolve(false); },
		map: (root: string) => familiarity.data(root),
		lastAgentEdits: () => lastAgentEdits,
		panel: () => panelState,
		state: () => session && {
			index: session.index,
			steps: session.steps.length,
			file: path.basename(session.steps[session.index].file),
			line: session.steps[session.index].line,
			func: session.steps[session.index].func,
			event: session.steps[session.index].event,
			inline: inlineValues(session.steps, session.index).map(v => `${v.line}: ${v.text}`),
			pending: pendingQuestion(session)?.actual,
			questions: session.questions.size,
			asked: [...session.questions.values()].map(q => `${path.basename(q.file)}:${q.line}:${q.variable}:${q.actual}`),
			recordFile: session.saved?.file,
			visuals: session.visuals,
			aiOff: session.saved?.record.aiSuggestionsOff,
			firstFunc: session.steps[0].func,
			narrated: session.narration.size,
			comparison: session.comparison,
			failed: session.recording.failed,
			unrun: session.showUnrun ? unrunIn(session, session.steps[session.index].file, fs.readFileSync(session.steps[session.index].file, 'utf8')) : undefined,
			answers: [...session.answers.values()].map(a => ({ variable: a.question.variable, predicted: a.predicted, actual: a.question.actual, correct: a.correct })),
		},
	};
}

/** Windows paths ignore case: C:\\Work and c:\\work are the same folder. */
function samePath(a: string, b: string): boolean {
	return process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : a === b;
}

/**
 * A recorded file (real path) as the workspace has it open: /tmp/x/a.py, not /private/tmp/x/a.py, so the replay uses
 * the tab that is already open instead of a second one for the same file.
 */
function asOpen(file: string): string {
	for (const folder of vscode.workspace.workspaceFolders ?? []) {
		const open = folder.uri.fsPath, real = realPath(open);
		if (real !== open && (file === real || file.startsWith(real + path.sep))) {
			return open + file.slice(real.length);
		}
	}
	return file;
}

/** The path with symlinks resolved, as the recorder writes them. */
function realPath(file: string): string {
	try {
		return fs.realpathSync(file);
	} catch {
		return file;
	}
}

/** The deepest call in each of up to 300 equal slices of the run. */
function bucketDepths(steps: Step[]): number[] {
	const columns = Math.min(300, steps.length);
	const depths = new Array<number>(columns).fill(0);
	steps.forEach((step, i) => {
		const column = Math.floor((i * columns) / steps.length);
		depths[column] = Math.max(depths[column], step.depth);
	});
	return depths;
}

/** Lines of `file` inside the functions this run called that the run never reached. */
function unrunIn(s: Session, file: string, source: string): number[] {
	const mine = s.steps.filter(x => x.file === file);
	return unrunLines(source, mine.map(x => x.def_line), new Set(mine.map(x => x.line)));
}

function aiProvider(): Provider | 'off' {
	const provider = vscode.workspace.getConfiguration('mentor.ai').get<string>('provider', 'claude');
	return provider === 'claude' || provider === 'codex' ? provider : 'off';
}

function verdictText(a: Answer): string {
	const q = a.question;
	const truth = q.variable === NEXT_LINE ? `next: line ${q.actual}` : `${q.variable === 'return' ? q.yields ? 'yields' : 'returns' : `${q.variable} =`} ${q.actual}`;
	return a.correct ? `✓ right: ${truth}` : a.skipped ? `– skipped: ${truth}` : `✗ you said ${a.predicted}: ${truth}`;
}

/**
 * True if `text` states the answer to a question still waiting, counting only values the run hasn't shown yet
 * (a `1` already on screen says nothing new; a final total of `6` does).
 */
function mentionsLaterAnswer(s: Session, text: string): boolean {
	const seen = new Set(s.steps.slice(0, s.index + 1).flatMap(step => Object.values(step.locals)));
	return [...s.questions.values()].some(q => !s.answers.has(q.index) && q.variable !== NEXT_LINE && !seen.has(q.actual)
		&& givesAway(text, q.actual, fs.readFileSync(q.file, 'utf8').split('\n')[q.line - 1] ?? ''));
}

/** Predictions still to make in this session. */
function unanswered(s: Session): boolean {
	return [...s.questions.keys()].some(i => !s.answers.has(i));
}

/** The verdict as a sentence, for the panel and screen readers: "Not quite. You said 5; x = 1." */
function verdictSentence(a: Answer): string {
	const truth = verdictText({ ...a, correct: true }).replace(/^✓ right: /, '');
	return a.correct ? `Right: ${truth}.` : a.skipped ? `Skipped. ${truth[0].toUpperCase()}${truth.slice(1)}.` : `Not quite. You said ${a.predicted}; ${truth}.`;
}

function pendingQuestion(s: Session): Question | undefined {
	const q = s.questions.get(s.index);
	return q && !s.answers.has(q.index) ? q : undefined;
}

function askText(q: Question): string {
	return q.variable === NEXT_LINE ? `Which line runs after line ${q.line}?`
		: q.variable === 'return' ? `What will ${callName(q.func)} ${q.yields ? 'yield next' : 'return'}?` : `What will ${q.variable} be after line ${q.line} runs?`;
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
