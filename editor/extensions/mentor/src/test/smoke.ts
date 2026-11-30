// End-to-end check inside the real editor. Drives sessions through the same commands a person uses
// and compares what happened against expected values. Run it with ../test.sh (see docs/dev.md).

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('codementor.mentor');
	assert.ok(extension, 'the mentor add-on is not built in');
	const api = await extension.activate();
	const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
	await vscode.workspace.getConfiguration('mentor').update('pythonPath', process.env.MENTOR_SMOKE_PYTHON ?? path.join(extension.extensionPath, '.venv', 'bin', 'python'), vscode.ConfigurationTarget.Global);
	const at = () => {
		const s = api.state();
		return s && `${s.index}:${s.func}:${s.line}${s.event === 'return' ? 'r' : ''}`;
	};
	const run = async (...commands: string[]) => {
		for (const command of commands) {
			await vscode.commands.executeCommand(command);
		}
		return at();
	};

	const product = JSON.parse(fs.readFileSync(path.join(vscode.env.appRoot, 'product.json'), 'utf8'));
	const result: Record<string, unknown> = {
		appName: vscode.env.appName.replace(/ Dev$/, ''), // running from source adds "Dev"
		store: product.extensionsGallery?.serviceUrl,
		copilotLoaded: !!vscode.extensions.getExtension('GitHub.copilot-chat'),
		aiHiddenByDefault: vscode.workspace.getConfiguration('chat').inspect('disableAIFeatures')?.defaultValue,
		chatSidebarHiddenByDefault: vscode.workspace.getConfiguration('workbench').inspect('secondarySideBar.defaultVisibility')?.defaultValue,
	};

	// 2.2 Replay: record from a code lens's arguments, then step forward, over, out and back
	const testFile = vscode.Uri.file(path.join(root, 'test_calc.py'));
	await vscode.workspace.openTextDocument(testFile);
	const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', testFile);
	result.lenses = lenses.filter(l => l.command?.command === 'mentor.record').map(l => l.command!.arguments![1]);
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total');
	result.replay = {
		start: at(),
		highlighted: vscode.window.activeTextEditor?.document.fileName.endsWith('test_calc.py'),
		next3: await run('mentor.next', 'mentor.next', 'mentor.next'),
		overTheCallToAdd: await run('mentor.over'),
		out: await run('mentor.out'),
		back: await run('mentor.prev'),
		valuesAtTheLastLoopCheck: (await run('mentor.prev', 'mentor.prev'), api.state().inline),
		panelAtTheLastLoopCheck: (({ index, total, values, changes, stack, history }) => ({ index, total, values, changes, stack, history }))(api.panel()),
		hoverOnTotal: await (async () => {
			const editor = vscode.window.activeTextEditor!;
			const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', editor.document.uri, new vscode.Position(5, 6));
			return hovers.flatMap(h => h.contents.map(c => (c as vscode.MarkdownString).value)).find(v => v.includes('so far'))?.split('\n').filter(l => l.startsWith('line'));
		})(),
		visualsAtTheLastLoopCheck: api.state().visuals,
		visualsInsideAdd: (await run('mentor.prev', 'mentor.prev'), api.state().visuals),
		visualsInTheTest: (await run('mentor.out', 'mentor.out'), api.state().visuals),
		visualsSwitchedOff: await (async () => {
			await vscode.workspace.getConfiguration('mentor').update('inCodeVisuals', false, vscode.ConfigurationTarget.Global);
			await run('mentor.prev', 'mentor.prev', 'mentor.prev'); // back inside the loop
			const v = api.state().visuals;
			await vscode.workspace.getConfiguration('mentor').update('inCodeVisuals', undefined, vscode.ConfigurationTarget.Global);
			await run('mentor.next', 'mentor.next', 'mentor.next');
			return v;
		})(),
		pastTheEnd: await run('mentor.next', 'mentor.next', 'mentor.next'),
		stopped: await run('mentor.stop'),
		panelWhenStopped: api.panel(),
	};

	// 2.4 Predict before reveal: every question answered, the first one wrong on purpose
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 5, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total');
	const inlineSuggestions = () => vscode.workspace.getConfiguration('editor.inlineSuggest').inspect('enabled')?.globalValue;
	const aiOffDuring = { record: api.state().aiOff, setting: inlineSuggestions() };
	const outJumpsStopAtQuestions = await run('mentor.out');
	let wrongOnce = false;
	const verdictsSeen = new Set<string>();
	for (let i = 0; i < 100 && api.state() && api.state().index < api.state().steps - 1; i++) {
		const pending = api.state().pending;
		await vscode.commands.executeCommand('mentor.next', pending === undefined ? undefined : wrongOnce ? pending : (wrongOnce = true, '999'));
		if (api.panel().verdict) {
			verdictsSeen.add(`${api.state().func}: ${api.panel().verdict.text}`);
		}
	}
	result.verdictShownInsideTheCall = verdictsSeen.has('add: ✓ right: total = 1');
	result.predict = { outJumpsStopAtQuestions, questions: api.state().questions, answers: api.state().answers };
	const recordFile: string = api.state().recordFile;
	const firstAsked: string[] = api.state().asked;
	await vscode.commands.executeCommand('mentor.stop');

	// A second attempt: no question whose answer the first record showed, and a jump over two questions stops at the second
	await vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total');
	const secondAsked: string[] = api.state().asked;
	for (let i = 0; i < 20 && api.state().pending === undefined; i++) {
		await vscode.commands.executeCommand('mentor.next');
	}
	const atQuestion = api.state().index;
	await vscode.commands.executeCommand('mentor.goToStep', api.state().steps - 1, api.state().pending);
	result.secondAttempt = {
		repeats: secondAsked.filter(q => firstAsked.includes(q)).length,
		jumpStoppedAtNextQuestion: api.state().pending !== undefined && api.state().index > atQuestion && api.state().index < api.state().steps - 1,
	};
	await vscode.commands.executeCommand('mentor.stop');
	// The setting API can return the old value for a moment after a write
	for (let i = 0; i < 40 && inlineSuggestions() !== undefined; i++) {
		await new Promise(resolve => setTimeout(resolve, 25));
	}
	result.aiOff = { during: aiOffDuring, after: inlineSuggestions(), file: fs.readFileSync(path.join(process.env.MENTOR_SMOKE_USER_DATA ?? '', 'User', 'settings.json'), 'utf8').includes('inlineSuggest') };

	// 2.5 The saved record matches the session, and keeps itself out of git
	const saved = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
	result.saved = {
		test: saved.test, questions: saved.questions, answered: saved.answered, correct: saved.correct, skipped: saved.skipped,
		firstAnswer: saved.answers[0], attempt: saved.attempt, sawRunBefore: saved.sawRunBefore, codeFiles: Object.keys(saved.code).sort(), testFailed: saved.testFailed,
		summary: (await vscode.commands.executeCommand<string>('mentor.copySummary', recordFile))?.split('\n').filter(l => /^Predicted|^Note|^\| `calc.py:7`/.test(l)),
		clipboardMatches: (await vscode.env.clipboard.readText()).startsWith('### Code Mentor'),
		gitIgnored: fs.readFileSync(path.join(root, '.mentor', 'records', '.gitignore'), 'utf8').includes('*'),
	};

	// Where a value came from, and the lines a test never ran
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, 'test_cart.py')), 'test_coupon_applies_to_one_item');
	await run('mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next', 'mentor.next');
	const before = at();
	await vscode.commands.executeCommand('mentor.whereSet', 'line');
	const origin = at();
	await vscode.commands.executeCommand('mentor.toggleUnrun');
	result.cart = { before, origin, unrun: api.state()?.unrun };
	await vscode.commands.executeCommand('mentor.stop');

	// A failing test with predictions to make: pytest's reason would give answers away, so it waits
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 5, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, 'test_cart.py')), 'test_three_pens_cost_thirty_cents');
	result.failureWaits = { errors: api.panel().failure?.errors, timeline: api.panel().timeline, total: api.panel().total };
	await vscode.commands.executeCommand('mentor.stop');

	// A failing test: pytest's explanation, and the jump to where it raised
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, 'test_cart.py')), 'test_three_pens_cost_thirty_cents');
	const failure = api.panel().failure;
	await vscode.commands.executeCommand('mentor.toFailure');
	result.failingTest = { errors: failure?.errors.slice(0, 1), at: at(), inline: api.state()?.inline.at(-1) };
	await vscode.commands.executeCommand('mentor.stop');

	// Two replays started at once: the later one wins and the earlier recording is dropped
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await Promise.all([
		vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total'),
		vscode.commands.executeCommand('mentor.record', testFile, 'TestAdd::test_add'),
	]);
	result.twoStarts = api.state()?.firstFunc;
	await vscode.commands.executeCommand('mentor.stop');

	// 4.8 Past sessions: the idle panel and the report
	const idle = api.panel();
	result.pastSessions = { summary: idle.summary, recent: idle.recent?.map((r: { test: string; score: string }) => `${r.test} ${r.score}`) };

	// 4.2 An agent edit: the hook notes it, the add-on notices, and a session starts on a test that uses the file
	const calc = path.join(root, 'calc.py');
	execFileSync('python3', [path.join(extension.extensionPath, 'tracer', 'agent_edit_hook.py')],
		{ input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'calc.py' }, cwd: root }), env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
	for (let i = 0; i < 50 && !api.lastAgentEdits().length; i++) {
		await new Promise(resolve => setTimeout(resolve, 200));
	}
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.sessionForFile', calc, 'test_running_total');
	result.agent = { noticed: api.lastAgentEdits().map((f: string) => path.basename(f)), sessionStartsIn: api.state()?.firstFunc };
	await vscode.commands.executeCommand('mentor.stop');

	// 4.6 Edit the code and record again: the comparison, and the replay stays at the same place
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	const originalCalc = fs.readFileSync(calc, 'utf8');
	try {
		await vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total');
		await run('mentor.next', 'mentor.next', 'mentor.next', 'mentor.next'); // inside the first add()
		fs.writeFileSync(calc, originalCalc.replace('return a + b', 'return a + b + 1'));
		await vscode.commands.executeCommand('mentor.recordAgain');
		result.recordAgain = { comparison: api.state()?.comparison, at: at(), panel: api.panel().comparison };
		await vscode.commands.executeCommand('mentor.stop');
	} finally {
		fs.writeFileSync(calc, originalCalc);
	}

	// The practice project: copied into the home folder (a temporary one here) without caches or records
	const realHome = process.env.HOME;
	const fakeHome = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mentor-home-'));
	process.env.HOME = fakeHome;
	try {
		fs.mkdirSync(path.join(extension.extensionPath, 'sample', '__pycache__'), { recursive: true }); // must not be copied
		const copied = await vscode.commands.executeCommand<string>('mentor.openSample', false);
		result.practiceProject = fs.readdirSync(copied).sort();
		// A git repository with one change to practise on (Explain my last change, the check)
		result.practiceChange = require('child_process').execFileSync('git', ['status', '--porcelain'], { cwd: copied, encoding: 'utf8' }).split('\n').map((l: string) => l.trim()).filter(Boolean).sort();
	} finally {
		process.env.HOME = realHome;
		fs.rmSync(fakeHome, { recursive: true, force: true });
		fs.rmSync(path.join(extension.extensionPath, 'sample', '__pycache__'), { recursive: true, force: true });
	}

	// A monorepo: the Python project in a subfolder with its own .venv, found from the test file without any setting
	const backend = path.join(root, 'backend');
	fs.mkdirSync(path.join(backend, '.venv', 'bin'), { recursive: true });
	for (const file of ['calc.py', 'test_calc.py']) {
		fs.copyFileSync(path.join(root, file), path.join(backend, file));
	}
	const wrapper = path.join(backend, '.venv', 'bin', 'python');
	fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.env.MENTOR_SMOKE_PYTHON ?? path.join(extension.extensionPath, '.venv', 'bin', 'python')}" "$@"\n`, { mode: 0o755 });
	const mentorConfig = vscode.workspace.getConfiguration('mentor');
	const savedPython = mentorConfig.inspect<string>('pythonPath')?.globalValue;
	await mentorConfig.update('pythonPath', undefined, vscode.ConfigurationTarget.Global);
	await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
	await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(backend, 'test_calc.py')), 'test_running_total');
	result.monorepo = { recorded: api.state()?.steps }; // the system python3 has no pytest: recording at all means the .venv was found
	await vscode.commands.executeCommand('mentor.stop');
	await mentorConfig.update('pythonPath', savedPython, vscode.ConfigurationTarget.Global);
	fs.rmSync(backend, { recursive: true, force: true });

	// 4.5 AI, only when asked for: it uses the network and the person's subscription
	if (process.env.MENTOR_SMOKE_ONLINE) {
		const ai = vscode.workspace.getConfiguration('mentor.ai');
		await ai.update('confirmBeforeSending', false, vscode.ConfigurationTarget.Global);
		await ai.update('provider', process.env.MENTOR_SMOKE_AI ?? 'claude', vscode.ConfigurationTarget.Global);
		await ai.update('model', process.env.MENTOR_SMOKE_MODEL ?? 'haiku', vscode.ConfigurationTarget.Global);
		await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 5, vscode.ConfigurationTarget.Global);
		await vscode.commands.executeCommand('mentor.record', testFile, 'test_running_total');
		for (let i = 0; i < 20 && api.state().pending === undefined; i++) {
			await vscode.commands.executeCommand('mentor.next'); // to the first question
		}
		await vscode.commands.executeCommand('mentor.explain');
		const hint = String(api.panel().narration ?? '');
		await vscode.commands.executeCommand('mentor.next', '999'); // wrong on purpose
		await vscode.commands.executeCommand('mentor.explain', api.panel().verdict.index); // the panel's "Why?" button
		const why = String(api.panel().narration ?? '');
		// The tour waits until the predictions are made
		for (let i = 0; i < 100 && api.state() && api.state().index < api.state().steps - 1; i++) {
			await vscode.commands.executeCommand('mentor.next', api.state().pending);
		}
		await vscode.commands.executeCommand('mentor.tour');
		(result as { online: Record<string, unknown> }).online = { hint: hint.startsWith('Hint: '), hintKeepsTheAnswer: !/total\s*(=|is|becomes|will be)\s*0\b/i.test(hint), why: why.startsWith('Why: ') && (/999|0/.test(why) || why.includes('not shown')), whyKeepsTheFuture: !/(?<!line )\b6\b/i.test(why), tourAddedMoments: api.state().narrated > 2 };
		console.log('mentor smoke online:', JSON.stringify({ hint, why }));
		await vscode.commands.executeCommand('mentor.stop');
		// Why a failing test failed
		await vscode.workspace.getConfiguration('mentor').update('questionsPerSession', 0, vscode.ConfigurationTarget.Global);
		await vscode.commands.executeCommand('mentor.record', vscode.Uri.file(path.join(root, 'test_cart.py')), 'test_three_pens_cost_thirty_cents');
		await vscode.commands.executeCommand('mentor.explainFailure');
		const failureWhy = String(api.panel().narration ?? '');
		console.log('mentor smoke online failure:', failureWhy);
		await vscode.commands.executeCommand('mentor.stop');
		(result as { online: Record<string, unknown> }).online.failureExplained = failureWhy.startsWith('Failure: ') && /float|decimal|precis|round/i.test(failureWhy);
		// Python setup: a .venv with pytest in the project, used from then on
		const ready = await vscode.commands.executeCommand<boolean>('mentor.setupPython');
		const python = vscode.workspace.getConfiguration('mentor', vscode.workspace.workspaceFolders![0].uri).inspect<string>('pythonPath')?.workspaceFolderValue;
		(result as { online: Record<string, unknown> }).online.setupPython = { ready, usesVenv: python === (process.platform === 'win32' ? '${workspaceFolder}\\.venv\\Scripts\\python.exe' : '${workspaceFolder}/.venv/bin/python') };
	}

	console.log('mentor smoke result:', JSON.stringify(result)); // to update the expectations below
	// 6. The Product doc's features, against a fake Claude Code (tools/fake-claude): offline and the same every run
	if (process.env.MENTOR_FAKE_CLAUDE) {
		const ai = vscode.workspace.getConfiguration('mentor.ai');
		await ai.update('confirmBeforeSending', false, vscode.ConfigurationTarget.Global);
		await ai.update('provider', 'claude', vscode.ConfigurationTarget.Global);
		await vscode.commands.executeCommand('mentor.stop');
		const sh = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
		fs.rmSync(path.join(root, '.mentor'), { recursive: true, force: true });
		sh('init', '-q');
		sh('add', '-A');
		sh('-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', 'commit', '-q', '-m', 'start');
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'cart.py')));
		const walk = () => api.walk();
		const brief = () => {
			const w = walk();
			return w && { kind: w.kind, title: w.title, index: w.index, stops: w.stops.length, waiting: w.waiting, drawn: w.drawn > 0, source: w.source };
		};
		const product: Record<string, unknown> = {};

		// Codebase tour: stops checked against the files (the made-up one is dropped), drawn in the code
		await vscode.commands.executeCommand('mentor.walkthrough', 'How the cart adds up');
		product.tour = brief();
		const savedTitle = api.walkSaved()?.walk.title;
		product.secondStopAsksFirst = (await vscode.commands.executeCommand('mentor.walk.next'), brief());
		product.askLockedDuringTour = api.ask().locked ?? 'open';
		await vscode.commands.executeCommand('mentor.walk.answer', 1, 'it gets the discount');
		product.answered = (({ waiting, stops }) => ({ waiting, verdict: stops[1].verdict }))(walk());
		await vscode.commands.executeCommand('mentor.walk.next');
		// A stop can carry a diagram, opened beside the code from its card
		await vscode.commands.executeCommand('mentor.walk.diagram', walk().index);
		product.tourDiagram = { open: api.ask().diagramOpen, codeStillActive: path.basename(vscode.window.activeTextEditor?.document.uri.path ?? '') };
		await vscode.commands.executeCommand('mentor.walk.next'); // past the last stop: finished
		product.finished = walk() ?? 'closed';
		// Saved while it was open (to pick up after the window closes); forgotten once finished
		product.tourSaved = { whileOpen: !!savedTitle, afterFinish: !!api.walkSaved() };
		const events = fs.readFileSync(path.join(root, '.mentor', 'familiarity.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(e => `${e.file}:${e.kind}${e.ok !== undefined ? `:${e.ok}` : ''}`);
		product.familiarity = events;
		const map = await api.map(root);
		product.map = { areas: map.areas.map((a: { name: string; label: string }) => `${a.name}: ${a.label}`), cart: map.areas[0].files.find((f: { path: string }) => f.path === 'cart.py').level };

		// Trace from the cursor
		const cart = vscode.window.activeTextEditor!;
		cart.selection = new vscode.Selection(10, 5, 10, 5);
		await vscode.commands.executeCommand('mentor.trace');
		product.trace = brief();
		await vscode.commands.executeCommand('mentor.walk.stop');

		// A change: change tour, then the understanding check and its reviewer note
		fs.appendFileSync(path.join(root, 'cart.py'), '\n\ndef is_free(name):\n    return name == "pen"\n');
		await vscode.commands.executeCommand('mentor.changeTour');
		product.changeTour = brief();
		product.changeTourDiagram = api.walk().stops.find((st: { diagram?: { title: string } }) => st.diagram)?.diagram?.title;
		await vscode.commands.executeCommand('mentor.walk.stop');
		await vscode.commands.executeCommand('mentor.check');
		product.check = brief();
		product.askLockedDuringCheck = api.ask().locked;
		// A question's diagram opens with Guess First on; the score goes in the reviewer note
		await vscode.commands.executeCommand('mentor.walk.diagram', 0);
		const checkDiagram = walk().stops[0].diagram.id;
		await vscode.commands.executeCommand('mentor.walk.diagramMove', checkDiagram, 1, 'right');
		await vscode.commands.executeCommand('mentor.walk.diagramMove', checkDiagram, 2, 'wrong');
		await vscode.commands.executeCommand('mentor.walk.diagramMove', checkDiagram, 2, 'right'); // a second try at the same step doesn't count
		await vscode.commands.executeCommand('mentor.walk.answer', 0, 'So only pens are free.');
		await vscode.commands.executeCommand('mentor.walk.next');
		await vscode.commands.executeCommand('mentor.walk.next'); // the second is left unanswered: skipped in the note
		assert.ok(api.lastNote(), `no reviewer note saved: ${JSON.stringify({ product, walk: walk() ?? null })}`);
		const note = fs.readFileSync(api.lastNote(), 'utf8');
		product.note = note.split('\n').filter(l => /^(\*\*|>|AI's read|Answered|Sam answered|Rick)/.test(l) || /answered \d of/.test(l)).map(l => l.replace(/^.* answered/, 'X answered'));

		// Ask starts a walkthrough; Build writes only after approval, then tours what it wrote
		await api.sendToAsk('Walk me through the cart');
		product.chatWalkthrough = brief();
		await vscode.commands.executeCommand('mentor.walk.stop');
		// "How does it move" gets a stepped diagram in the chat: its steps point at the real lines, and a walkthrough sent with it waits
		await api.sendToAsk('How does the total move through cart_total? Show me a diagram, both');
		const drawn = api.ask().messages.at(-1);
		product.chatDiagram = {
			text: drawn.text, title: drawn.diagrams[0]?.title, kind: drawn.diagrams[0]?.kind,
			code: drawn.diagrams[0]?.frames.map((f: { code?: { file: string; start: number } }) => f.code ? `${f.code.file}:${f.code.start}` : null),
			tourWaits: !!drawn.walk && !walk(),
			highlighted: path.basename(vscode.window.activeTextEditor?.document.uri.path ?? ''),
		};
		// A general idea, drawn with the tool and nothing from the code; the fallback ```diagram block still works
		await api.sendToAsk('How do the stack and the heap work in general?');
		const idea = api.ask().messages.at(-1);
		product.conceptDiagram = { title: idea.diagrams[0]?.title, code: idea.diagrams[0]?.frames.some((f: { code?: unknown }) => f.code), steps: idea.steps };
		await api.sendToAsk('How does the total move? diagram block');
		product.blockDiagram = api.ask().messages.at(-1).diagrams.map((d: { title: string }) => d.title);
		await api.sendToAsk('Add shipping');
		product.buildCheckpoint = { checkpoint: api.ask().checkpoint, wrote: fs.existsSync(path.join(root, 'shipping.py')) };
		await api.askCheckpoint('approve');
		product.buildWrote = { wrote: fs.existsSync(path.join(root, 'shipping.py')), files: api.ask().messages.at(-1).files };
		// The report suggests a test command; the editor runs it once, only when the person clicks Run
		const suggested = api.ask().messages.at(-1).suggest;
		await api.runAskTests(api.ask().messages.length - 1);
		const ran = api.ask().messages.at(-1).run;
		product.testRun = { suggested: suggested?.command, warning: suggested?.warning, code: ran?.code, output: ran?.output, again: api.ask().messages.at(-1).suggest };
		const writes = fs.readFileSync(path.join(root, '.mentor', 'agent-writes.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).file);
		product.writesLogged = writes;
		// An approval of a plan that names no files writes nothing
		await api.sendToAsk('Plan it, with no files named');
		await api.askCheckpoint('approve');
		product.approvedWithoutFiles = api.ask().messages.at(-1).error?.split('.')[0];

		// Write a function yourself: a scratch copy, the real file untouched
		const before = fs.readFileSync(path.join(root, 'cart.py'), 'utf8');
		await vscode.commands.executeCommand('mentor.exercise', path.join(root, 'cart.py'), 21);
		product.exercise = { tab: path.basename(vscode.window.activeTextEditor!.document.uri.path), untitled: vscode.window.activeTextEditor!.document.isUntitled, keepsSignature: vscode.window.activeTextEditor!.document.getText().includes('def cheapest(items):'), hidesBody: !vscode.window.activeTextEditor!.document.getText().includes('best = None') };
		await vscode.window.activeTextEditor!.edit(e => e.insert(new vscode.Position(vscode.window.activeTextEditor!.document.lineCount - 1, 0), '    return min(items)[0]\n'));
		await vscode.commands.executeCommand('mentor.exercise.compare');
		product.realFileUntouched = fs.readFileSync(path.join(root, 'cart.py'), 'utf8') === before;
		await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor').then(undefined, () => undefined);
		// Pasting the original in shows nothing: no 'written yourself' on the map
		const wroteEvents = () => fs.readFileSync(path.join(root, '.mentor', 'familiarity.jsonl'), 'utf8').trim().split('\n').filter(l => JSON.parse(l).kind === 'wrote').length;
		const wroteBefore = wroteEvents();
		await vscode.commands.executeCommand('mentor.exercise', path.join(root, 'cart.py'), 21);
		await vscode.window.activeTextEditor!.edit(e => e.insert(new vscode.Position(vscode.window.activeTextEditor!.document.lineCount - 1, 0), '    best = None\n    for name, price, _ in items:\n        if best is None or price < best[1]:\n            best = (name, price)\n    return best[0] if best else None\n'));
		await new Promise(r => setTimeout(r, 300));
		await vscode.commands.executeCommand('mentor.exercise.compare');
		product.pastedExercise = { typedCounted: wroteBefore, pastedCounted: wroteEvents() - wroteBefore };
		await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor').then(undefined, () => undefined);
		await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor').then(undefined, () => undefined);

		// Bug hunt: a bug planted in a scratch copy; the editor checks the pick and the fix, and the real file stays as it is
		const calcBefore = fs.readFileSync(path.join(root, 'calc.py'), 'utf8');
		await vscode.commands.executeCommand('mentor.bugHunt', path.join(root, 'calc.py'), 6);
		const hunt = api.bugHunt();
		const huntEditor = vscode.window.activeTextEditor!;
		const planted = huntEditor.document.lineAt(hunt.at!).text;
		huntEditor.selection = new vscode.Selection(hunt.at! + 1, 0, hunt.at! + 1, 0);
		await vscode.commands.executeCommand('mentor.bugHunt.pick');
		const afterWrong = api.bugHunt();
		huntEditor.selection = new vscode.Selection(hunt.at!, 0, hunt.at!, 0);
		await vscode.commands.executeCommand('mentor.bugHunt.pick');
		const afterRight = api.bugHunt();
		await vscode.commands.executeCommand('mentor.bugHunt.check');
		const stillBroken = api.bugHunt().found;
		await huntEditor.edit(e => e.replace(huntEditor.document.lineAt(hunt.at!).range, '    total = 0'));
		await vscode.commands.executeCommand('mentor.bugHunt.check');
		const huntEvents = fs.readFileSync(path.join(root, '.mentor', 'familiarity.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(e => e.kind === 'hunt');
		product.bugHunt = {
			tab: path.basename(huntEditor.document.uri.path), planted, wrongPick: [afterWrong.found, afterWrong.hints], rightPick: [afterRight.found, afterRight.tries],
			stillBrokenKeepsHunt: stillBroken, ended: api.bugHunt().scratch, logged: huntEvents.map(e => [e.file, e.ok]), realFileUntouched: fs.readFileSync(path.join(root, 'calc.py'), 'utf8') === calcBefore,
		};
		await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor').then(undefined, () => undefined);

		// A quiz on a file: questions in the code; an answer counts on the map
		await vscode.commands.executeCommand('mentor.quiz', path.join(root, 'cart.py'));
		const quiz = walk();
		await vscode.commands.executeCommand('mentor.walk.answer', 0, 'it raises a ValueError');
		product.quiz = { title: quiz?.title, stops: quiz?.stops.length, asks: quiz?.stops.every((s: { asks?: boolean }) => s.asks), waiting: !!quiz?.waiting, answered: walk()?.stops[0].answered };
		await vscode.commands.executeCommand('mentor.walk.stop');

		// + New keeps the chat on screen in Recent Chats
		const kept = api.askHistory();
		api.askNew();
		product.recentChats = { before: kept, after: api.askHistory(), cleared: api.ask().messages.length };

		// Every Claude Code call was locked down
		const calls = fs.readFileSync(process.env.FAKE_CLAUDE_LOG!, 'utf8').trim().split('\n').map(l => JSON.parse(l).args as string[]);
		product.calls = {
			all: calls.length > 8,
			noSettingsNoHooks: calls.every(a => a[a.indexOf('--setting-sources') + 1] === '' && a.includes('--strict-mcp-config') && a.includes('{"disableAllHooks":true}')),
			neverBash: calls.every(a => a.slice(a.indexOf('--disallowedTools')).includes('Bash')),
			editsOnlyOnce: calls.filter(a => a.some(x => /^(Edit|Write|MultiEdit)\(|^acceptEdits$/.test(x))).length,
			onlyThePlansFile: calls.filter(a => a.some(x => /^(Edit|Write)\(/.test(x))).map(a => a.filter(x => /^Write\(/.test(x))),
		};
		result.product = product;
	}

	assert.deepStrictEqual(result, {
		appName: 'Code Mentor',
		store: 'https://open-vsx.org/vscode/gallery',
		copilotLoaded: false,
		aiHiddenByDefault: true,
		chatSidebarHiddenByDefault: 'hidden',
		lenses: ['test_running_total', 'TestAdd::test_add'],
		replay: {
			start: '0:test_running_total:5',
			highlighted: true,
			next3: '3:running_total:8',
			overTheCallToAdd: '6:running_total:7',
			out: '17:test_running_total:5r',
			back: '16:running_total:9r',
			valuesAtTheLastLoopCheck: ['6: → total = 0', '8: → total = 6', '7: xs = [1, 2, 3], total = 6, x = 3'],
			panelAtTheLastLoopCheck: {
				index: 14, total: 18,
				values: [{ name: 'xs', value: '[1, 2, 3]' }, { name: 'total', value: '6' }, { name: 'x', value: '3' }],
				changes: [{ name: 'total', before: '3', after: '6' }],
				stack: [{ func: 'test_running_total()', file: 'test_calc.py', line: 5, index: 0 }, { func: 'running_total()', file: 'calc.py', line: 7, index: 14 }],
				history: [
					{ name: 'total', values: [{ line: 6, value: '0' }, { line: 8, value: '1' }, { line: 8, value: '3' }, { line: 8, value: '6' }] },
					{ name: 'x', values: [{ line: 7, value: '1' }, { line: 7, value: '2' }, { line: 7, value: '3' }] },
				],
			},
			hoverOnTotal: ['line 6    0', 'line 8    1', 'line 8    3', 'line 8    6'],
			visualsAtTheLastLoopCheck: { blocks: 2, arrows: 0, drawn: 2 }, // loop table, and "called from test_calc.py"
			visualsInsideAdd: { blocks: 0, arrows: 1, drawn: 1 }, // arrow from the call in running_total
			visualsInTheTest: { blocks: 0, arrows: 0, drawn: 0 },
			visualsSwitchedOff: { blocks: 0, arrows: 0, drawn: 0 },
			pastTheEnd: '17:test_running_total:5r',
			stopped: undefined,
			panelWhenStopped: {},
		},
		predict: {
			outJumpsStopAtQuestions: '1:running_total:6',
			questions: 5,
			answers: [
				{ variable: 'x', predicted: '999', actual: '1', correct: false },
				{ variable: 'total', predicted: '1', actual: '1', correct: true },
				{ variable: 'return', predicted: '1', actual: '1', correct: true },
				{ variable: 'next line', predicted: '9', actual: '9', correct: true }, // where the loop goes when it ends
				{ variable: 'return', predicted: '6', actual: '6', correct: true },
			],
		},
		verdictShownInsideTheCall: true,
		twoStarts: 'test_add',
		monorepo: { recorded: 18 },
		practiceProject: ['.git', '.mentor', 'calc.py', 'cart.py', 'test_calc.py', 'test_cart.py'], // .mentor marks it, to continue the walkthrough there
		practiceChange: ['M cart.py', 'M test_cart.py'],
		secondAttempt: { repeats: 0, jumpStoppedAtNextQuestion: true },
		failureWaits: { errors: ['The reason shows once you have made your predictions: it can give answers away.'], timeline: undefined, total: 1 },
		cart: { before: '10:cart_total:16', origin: '6:cart_total:15', unrun: [6] },
		failingTest: {
			errors: ['AssertionError: assert 0.30000000000000004 == 0.3'],
			at: '9:test_three_pens_cost_thirty_cents:22r',
			inline: '22: ↩ raised AssertionError: assert 0.30000000000000004 == 0.3',
		},
		pastSessions: { summary: '2 sessions, 5 of 6 predictions right.', recent: ['test_calc.py::test_running_total 1 of 1', 'test_calc.py::test_running_total 4 of 5'] },
		recordAgain: { comparison: 'add() now returns 2 (it returned 1 before).', at: '4:add:2', panel: 'add() now returns 2 (it returned 1 before).' },
		aiOff: { during: { record: true, setting: false }, after: undefined, file: false },
		agent: { noticed: ['calc.py'], sessionStartsIn: 'test_running_total' },
		...(process.env.MENTOR_FAKE_CLAUDE ? {
			product: {
				tour: { kind: 'tour', title: 'How the cart adds up', index: 0, stops: 3, waiting: false, drawn: true, source: undefined },
				secondStopAsksFirst: { kind: 'tour', title: 'How the cart adds up', index: 1, stops: 3, waiting: true, drawn: true, source: undefined },
				askLockedDuringTour: 'open',
				answered: { waiting: false, verdict: 'well' },
				finished: 'closed',
				familiarity: ['cart.py:tour', 'cart.py:question:1', 'cart.py:tour'],
				map: { areas: ['sample: Seen it'], cart: 2 }, // one file of four known: the folder is only "seen it"
				trace: { kind: 'trace', title: 'Where total comes from', index: 0, stops: 2, waiting: false, drawn: true, source: undefined },
				changeTour: { kind: 'change', title: 'A free-pen rule', index: 0, stops: 1, waiting: true, drawn: true, source: undefined }, // the reasoning (and its label) shows once the question is answered
				check: { kind: 'check', title: 'A free-pen rule', index: 0, stops: 2, waiting: true, drawn: true, source: undefined },
				askLockedDuringCheck: 'check',
				note: [
					'X answered 1 of 2 questions about this change in their own words; an AI read 1 of them as explained well without help.',
					'**Start your review at `cart.py` line 26:** this question was skipped.',
					'**1. How would you test it?** (`cart.py` line 26)',
					'**Skipped**',
					'**2. Why is this check needed?** (`cart.py` line 26)',
					'> So only pens are free.',
					"AI's read: **Explained well** (Says the main point.) Opened the diagram before answering. Guessed 1 of 2 moves before seeing them. (Checked by the editor, not AI.)",
				],
				chatWalkthrough: { kind: 'tour', title: 'Cart from chat', index: 0, stops: 2, waiting: false, drawn: true, source: undefined },
				tourDiagram: { open: 'A price through the discount', codeStillActive: 'cart.py' },
				changeTourDiagram: 'A pen through the cart',
				conceptDiagram: { title: 'Stack and heap', code: false, steps: ['Drawing a diagram: Stack and heap'] },
				blockDiagram: ['How the total adds up'],
				approvedWithoutFiles: 'The plan didn\'t name the files it would change, so nothing was sent to Claude or written',
				testRun: { suggested: 'echo 1 passed', warning: 'It isn\'t a test runner the editor knows, so check what it does before running it.', code: 0, output: '1 passed', again: undefined },
				// The made-up line loses its highlight, not its step
				chatDiagram: { text: 'Here is how the total is built.', title: 'How the total adds up', kind: 'flow', code: ['cart.py:10', 'cart.py:12', null, null], tourWaits: true, highlighted: 'cart.py' },
				buildCheckpoint: { checkpoint: 'implementation', wrote: false },
				buildWrote: { wrote: true, files: ['shipping.py'] },
				writesLogged: ['shipping.py'],
				exercise: { tab: 'cheapest (yours).py', untitled: true, keepsSignature: true, hidesBody: true },
				quiz: { title: 'Quiz: the cart', stops: 2, asks: true, waiting: true, answered: true },
				tourSaved: { whileOpen: true, afterFinish: false },
				recentChats: { before: 0, after: 1, cleared: 0 },
				pastedExercise: { typedCounted: 0, pastedCounted: 0 },
				bugHunt: { tab: 'running_total (bug hunt).py', planted: '    total = 1', wrongPick: [false, 1], rightPick: [true, 2], stillBrokenKeepsHunt: true, ended: undefined, logged: [['calc.py', 0.5]], realFileUntouched: true },
				realFileUntouched: true,
				calls: { all: true, noSettingsNoHooks: true, neverBash: true, editsOnlyOnce: 1, onlyThePlansFile: [['Write(shipping.py)']] },
			},
		} : {}),
		...(process.env.MENTOR_SMOKE_ONLINE ? { online: { hint: true, hintKeepsTheAnswer: true, why: true, whyKeepsTheFuture: true, tourAddedMoments: true, failureExplained: true, setupPython: { ready: true, usesVenv: true } } } : {}),
		saved: {
			test: 'test_calc.py::test_running_total', questions: 5, answered: 5, correct: 4, skipped: 0,
			attempt: 1, sawRunBefore: true,
			firstAnswer: { file: 'calc.py', line: 7, variable: 'x', predicted: '999', actual: '1', correct: false, skipped: false },
			codeFiles: ['calc.py', 'test_calc.py'], testFailed: false, gitIgnored: true,
			summary: [
				'Predicted **4 of 5** correctly before seeing them, with editor AI suggestions switched off. Answers were checked against a recording of the test run, not by AI.',
				'Note: had already watched this run before predicting.',
				'| `calc.py:7` | `x` | `999` | `1` | ❌ wrong |',
				'| `calc.py:7` | which line runs next | `9` | `9` | ✅ right |',
			],
			clipboardMatches: true,
		},
	});
	// Passed: say so for test.sh (the editor's exit code doesn't reach it when started with `open`)
	if (process.env.MENTOR_TEST_DONE) {
		fs.writeFileSync(process.env.MENTOR_TEST_DONE, 'passed');
	}
}
