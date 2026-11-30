/*---------------------------------------------------------------------------------------------
 *  Pure logic over a recorded run. No editor imports, so it can be reasoned about and tested on its own.
 *--------------------------------------------------------------------------------------------*/

/** One executed line (or function return), written by tracer/record.py. */
export interface Step {
	file: string;
	line: number;
	func: string;
	event: 'line' | 'return';
	/** Values *before* the line runs, like a debugger. A return step also has `return`, unless the call raised. */
	locals: Record<string, string>;
	/** Set on a return step when the call ended in an exception: "ErrorType: message". */
	raised?: string;
	/** Set on a return step when a generator handed out a value and will carry on later. */
	yielded?: boolean;
	/** Set on a return step when a coroutine paused at an `await`: it carries on later and returned nothing. */
	awaiting?: boolean;
	frame: number;
	depth: number;
	def_line: number;
	caller: { file: string; line: number } | null;
	/** Names holding a shared object (a list, a dict, an instance): "list#2". The same text is the same object. */
	refs?: Record<string, string>;
}

/** Reads the recorder's output: one JSON step per line. */
export function parseSteps(text: string): Step[] {
	return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

/** pytest tests in a file, as pytest names them: `test_x` or `TestClass::test_x`, with the line each starts on (0-based). */
export function testSelectors(source: string): { selector: string; line: number }[] {
	const found: { selector: string; line: number }[] = [];
	let currentClass: string | undefined;
	source.split('\n').forEach((text, line) => {
		const m = /^(?<indent>\s*)(?:(?<isClass>class)|(?:async\s+)?def)\s+(?<name>\w+)(?<bases>\([^)]*\))?/.exec(text);
		if (!m) {
			return;
		}
		const { indent, isClass, name } = m.groups!;
		if (indent.length === 0) {
			// pytest collects Test* classes, and unittest TestCase subclasses whatever their name
			currentClass = isClass && (name.startsWith('Test') || /TestCase/.test(m.groups!.bases ?? '')) ? name : undefined;
		}
		if (!isClass && name.startsWith('test') && (indent.length === 0 || currentClass)) {
			found.push({ selector: indent.length === 0 ? name : `${currentClass}::${name}`, line });
		}
	});
	return found;
}

/** The test whose body holds `line` (0-based): from its `def` to the next line indented no deeper than the `def`. */
export function testAt(source: string, line: number): string | undefined {
	const lines = source.split('\n');
	const indentOf = (text: string) => text.length - text.trimStart().length;
	for (const test of testSelectors(source)) {
		const indent = indentOf(lines[test.line]);
		let end = test.line + 1;
		while (end < lines.length && (lines[end].trim() === '' || indentOf(lines[end]) > indent)) {
			end++;
		}
		if (line >= test.line && line < end) {
			return test.selector;
		}
	}
	return undefined;
}

/** Index of the next step in the same call as `index` (skipping over the calls it makes), or -1. */
export function nextInFrame(steps: Step[], index: number): number {
	const frame = steps[index].frame;
	for (let j = index + 1; j < steps.length; j++) {
		if (steps[j].frame === frame) {
			return j;
		}
	}
	return -1;
}

/** Index of the step after the current call returns: the first step back in the caller, or -1. */
export function stepOut(steps: Step[], index: number): number {
	const depth = steps[index].depth;
	for (let j = index + 1; j < steps.length; j++) {
		if (steps[j].depth < depth) {
			return j;
		}
	}
	return -1;
}

/** One line for a step's values, e.g. `total = 3, x = 2`, or what a return step gave back. */
export function describeValues(step: Step): string {
	if (step.event === 'return') {
		if (step.awaiting) {
			return 'pauses at await';
		}
		if (!step.raised && step.depth === 0 && step.func.startsWith('test') && step.locals.return === 'None') {
			return 'test passed'; // a test function's "returns None" reads like something is missing
		}
		return step.raised ? `raised ${step.raised.split('\n')[0]}` : `${step.yielded ? 'yields' : 'returns'} ${step.locals.return}`;
	}
	const values = Object.entries(step.locals).filter(([name, value]) => !uninformative(name, value)).map(([name, value]) => `${name} = ${value}`);
	return values.join(', ') || '(no variables yet)';
}

/**
 * Text to show at the end of lines in the call on screen. The current line gets the values just before it runs.
 * Lines this call already ran get what running them changed, from their latest run. Nothing about the future is shown.
 */
export function inlineValues(steps: Step[], index: number): { line: number; text: string; current: boolean }[] {
	const step = steps[index];
	const mine = steps.slice(0, index + 1).filter(s => s.frame === step.frame);
	const byLine = new Map<number, string>();
	for (let i = 0; i + 1 < mine.length; i++) {
		const [before, after] = [mine[i], mine[i + 1]];
		// Each run of a line replaces what its earlier runs said, even when this run changed nothing
		const names = [...new Set([...Object.keys(before.locals), ...Object.keys(after.locals)])].filter(name => name !== 'return');
		const changed = names.filter(name => after.locals[name] !== before.locals[name]);
		if (changed.length) {
			byLine.set(before.line, '→ ' + changed.map(name => name in after.locals ? `${name} = ${after.locals[name]}` : `${name} deleted`).join(', '));
		} else {
			byLine.delete(before.line);
		}
	}
	byLine.delete(step.line);
	return [
		...[...byLine].map(([line, text]) => ({ line, text, current: false })),
		{ line: step.line, text: (step.event === 'return' ? '↩ ' : '') + describeValues(step), current: true },
	];
}

/** A prediction to ask for while step `index` is on screen. The answer comes from the recording, never from a model. */
export interface Question {
	index: number;
	file: string;
	line: number;
	func: string;
	frame: number;
	/** Variable name, 'return' for the function's return value, or NEXT_LINE for "which line runs next?". */
	variable: string;
	/** A 'return' question about a generator's next yielded value. */
	yields?: boolean;
	actual: string;
}

/** The `variable` of a "which line runs next?" question. Has a space, so it can't clash with a Python name. */
export const NEXT_LINE = 'next line';

/** Values that make unfair questions: cut short, or printed with a memory address. */
function guessable(value: string): boolean {
	// Also machine-specific paths, like a pytest tmp_path: nobody can predict /private/var/folders/...
	return !/…|\.\.\.|<.* at 0x[0-9a-f]+>|<[^']*\b(object|function|bound method|instance|generator|coroutine|module|class)\b[^']*>|^<class '[^']*'>|<repr failed|['"](\/(private|var|tmp|Users|home)\/|[A-Za-z]:\\)/.test(value);
}

/**
 * Picks up to `max` steps where running the line changes exactly one value, so the question has one factual answer.
 * Spread across the run, at most one per line of code, so the session isn't five passes of the same loop.
 */
export function findQuestions(steps: Step[], max: number, sourceLine?: (file: string, line: number) => string | undefined, attempt = 1, testFunc?: string, seen?: (q: Question) => boolean): Question[] {
	// Fixtures run before the test: ask about the test's own run when it has enough to ask about
	const testStart = testFunc ? Math.max(0, steps.findIndex(s => s.func === testFunc)) : 0;
	// Lambdas and comprehensions share a line with other code, so a question about them is hard to place
	const all = collectQuestions(steps, sourceLine).map(list => list.filter(q => !seen?.(q) && !q.func.startsWith('<')));
	const own = all.map(list => list.filter(q => q.index >= testStart));
	const [candidates, branches] = own[0].length + own[1].length >= Math.min(2, max) ? own : all;
	return pick(candidates, branches, max, attempt);
}

function collectQuestions(steps: Step[], sourceLine?: (file: string, line: number) => string | undefined): [Question[], Question[]] {
	const candidates: Question[] = [];
	const branches: Question[] = [];
	steps.forEach((step, index) => {
		const next = step.event === 'line' ? nextInFrame(steps, index) : -1;
		if (next === -1) {
			return;
		}
		const after = steps[next];
		if (after.raised || after.awaiting) {
			return;
		}
		// Control flow: where an `if` goes, or where a loop goes when it ends (going into the body is no puzzle)
		const text = sourceLine?.(step.file, step.line);
		const kind = branchKindOf(text);
		// Any other jump: an exception caught by `except`, `continue`, `break`. Needs the source to know the next line.
		// A def or class line skips its own body: that's not a jump worth asking about
		const definition = /^(async\s+def|def|class)\s/.test(text?.trim() ?? '');
		const expected = !kind && !definition && text !== undefined && sourceLine ? nextCodeLine(step.file, step.line, sourceLine) : -1;
		// Going back up to a loop's first line is just the next pass, not a surprise; leaving a `with` block
		// passes through its `with` line again, which is Python bookkeeping nobody should be quizzed on
		const afterText = sourceLine?.(after.file, after.line)?.trim() ?? '';
		const backToLoop = after.line < step.line && branchKindOf(afterText) === 'loop';
		const withBlock = /^(async\s+)?with\b/.test(afterText) || /^(async\s+)?with\b/.test(text?.trim() ?? '');
		const jumps = expected !== -1 && after.event === 'line' && after.line !== expected && !backToLoop && !withBlock; // a raise or return line that carries on in this call was caught by an except
		if (after.event === 'line' && after.line !== step.line && (kind === 'if' || kind === 'loop' && leavesLoop(steps, index, next) || jumps)) {
			branches.push({ index, file: step.file, line: step.line, func: step.func, frame: step.frame, variable: NEXT_LINE, actual: String(after.line) });
		}
		const names = new Set([...Object.keys(step.locals), ...Object.keys(after.locals)]);
		const changed = [...names].filter(name => after.locals[name] !== step.locals[name]); // a deleted name counts as a change
		// A function that returns nothing makes a pointless question
		if (changed.length === 1 && changed[0] in after.locals && guessable(after.locals[changed[0]]) && !(changed[0] === 'return' && after.locals.return === 'None') && !copiesALiteral(text, after.locals[changed[0]], step.locals)) {
			candidates.push({ index, file: step.file, line: step.line, func: step.func, frame: step.frame, variable: changed[0], actual: after.locals[changed[0]], yields: after.yielded });
		}
	});
	return [candidates, branches];
}

function pick(candidates: Question[], branches: Question[], max: number, attempt: number): Question[] {
	// About a third of the questions are about control flow, when the run has any
	const seenBranch = new Set<string>();
	const freshBranches = branches.filter(q => !seenBranch.has(`${q.file}:${q.line}`) && !!seenBranch.add(`${q.file}:${q.line}`));
	const branchCount = Math.min(freshBranches.length, Math.ceil(max / 3));
	const pickedBranches = spread(freshBranches, branchCount, attempt);
	const valueQuestions = pickValues(candidates.filter(q => !pickedBranches.some(b => b.index === q.index)), max - pickedBranches.length, attempt);
	return [...pickedBranches, ...valueQuestions].sort((a, b) => a.index - b.index);
}

/** The next line after `line` that holds code, or -1 if the file ends first. */
function nextCodeLine(file: string, line: number, sourceLine: (file: string, line: number) => string | undefined): number {
	for (let n = line + 1; n < line + 200; n++) {
		const text = sourceLine(file, n);
		if (text === undefined) {
			return -1;
		}
		const code = text.trim();
		if (code && !code.startsWith('#') && !/^(else|try|finally)\s*:/.test(code) && !/^(except|elif)\b/.test(code) && !/^[)\]}]/.test(code)) {
			return n;
		}
	}
	return -1;
}

/** From a loop's first line at `index` to `next`: true if the run doesn't come back to that line before leaving it. */
function leavesLoop(steps: Step[], index: number, next: number): boolean {
	const { frame, line } = steps[index];
	for (let j = next; j < steps.length; j++) {
		if (steps[j].frame === frame && steps[j].event === 'line' && steps[j].line <= line) {
			return steps[j].line !== line;
		}
		if (steps[j].frame === frame && steps[j].event === 'return') {
			return true;
		}
	}
	return true;
}

/**
 * `count` questions spread evenly over `pool`. Each attempt at the same test shifts the picks,
 * so a second try asks different questions when the run has enough of them.
 */
function spread(pool: Question[], count: number, attempt: number): Question[] {
	if (pool.length <= count) {
		return pool;
	}
	const shift = ((attempt - 1) * 0.618) % 1; // golden ratio: successive attempts land far apart
	return Array.from({ length: count }, (_, i) => pool[Math.floor(((i + shift) * pool.length) / count)]);
}

function pickValues(candidates: Question[], max: number, attempt: number): Question[] {
	if (max <= 0) {
		return [];
	}
	// Prefer the first time each line is asked about, then fill up with repeats if there aren't enough distinct lines
	const seen = new Set<string>();
	const fresh = candidates.filter(q => !seen.has(`${q.file}:${q.line}`) && !!seen.add(`${q.file}:${q.line}`));
	if (fresh.length >= max) {
		return spread(fresh, max, attempt);
	}
	// Repeats: a line's second run at most, so recursion doesn't ask the same line five times
	const secondRuns = new Set<string>();
	const pool = candidates.filter(q => !fresh.includes(q) && !secondRuns.has(`${q.file}:${q.line}`) && !!secondRuns.add(`${q.file}:${q.line}`));
	const repeats = spread(pool, max - fresh.length, attempt);
	return [...fresh, ...repeats].sort((a, b) => a.index - b.index);
}

/** `total = 0` or `self.value = value`: the answer is on the line or already on screen, so asking tests nothing. */
function copiesALiteral(text: string | undefined, actual: string, before: Record<string, string>): boolean {
	const m = /^\s*[A-Za-z_][\w.]*\s*=\s*(?<value>[^=].*?)\s*(#.*)?$/.exec(text ?? '');
	if (!m) {
		return false;
	}
	const value = m.groups!.value;
	return isCorrect(value, actual) || (/^[A-Za-z_][\w.]*$/.test(value) && before[value] === actual);
}

/** Forgiving comparison: `6` matches `6.0`, `hi` matches `'hi'`, `true` matches `True`, `[1,2]` matches `[1, 2]`. */
export function isCorrect(predicted: string, actual: string): boolean {
	const p = predicted.trim();
	if (p === actual) {
		return true;
	}
	const unquote = (text: string) => text.replace(/^(['"])(.*)\1$/, '$2');
	if (unquote(p) === unquote(actual)) {
		return true;
	}
	const integer = /^[-+]?\d+$/;
	if (/^line\s+\d+$/i.test(p) && integer.test(actual)) {
		return Number(p.replace(/\D/g, '')) === Number(actual); // "line 16" for a next-line question
	}
	if (integer.test(p) && integer.test(actual.trim())) {
		return BigInt(p) === BigInt(actual.trim()); // exact: Python ints can be bigger than a JavaScript number holds
	}
	const decimal = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
	if (decimal.test(p) && decimal.test(actual.trim())) {
		if (Number(p) === Number(actual)) {
			return true;
		}
		// 3.14 for 3.141592653589793: right to the digits typed, when Python prints a long float
		const typed = Math.min(20, /\.(\d+)$/.exec(p)?.[1].length ?? 0); // toFixed takes at most 100
		const long = (/\.(\d+)/.exec(actual)?.[1].length ?? 0) >= 6;
		// ...but not for floating-point noise like 0.30000000000000004, where the noise is the lesson
		const noise = Math.abs(Number(actual) - Number(Number(actual).toFixed(typed))) < 1e-9;
		if (long && typed >= 2 && !noise && Math.abs(Number(p) - Number(actual)) < 0.5 * 10 ** -typed) {
			return true;
		}
	}
	// Spacing doesn't matter outside strings: [1,2] is [1, 2]. Single and double quotes are the same in Python.
	const squash = (text: string) => text.replace(/"/g, '\'').replace(/\s+(?=(?:[^']*'[^']*')*[^']*$)/g, '');
	if (squash(p) === squash(actual)) {
		return true;
	}
	return ['True', 'False', 'None'].includes(actual) && p.toLowerCase() === actual.toLowerCase();
}

/** A table to show between lines of code. Same shape as the editor core's `_mentor.setVisuals` blocks. */
export interface Block {
	afterLine: number;
	title: string;
	header: string[];
	rows: string[][];
	currentRow?: number;
	more?: string;
}

/**
 * For the call on screen: the latest loop it ran, as a table of the values at the start of each pass.
 * The loop is found from the run itself: its first line is where the code last jumped back up to.
 */
export function loopBlock(steps: Step[], index: number, maxRows = 6): Block | undefined {
	const frame = steps[index].frame;
	const mine = steps.slice(0, index + 1).filter(s => s.frame === frame && s.event === 'line');
	let header = -1;
	let bottom = -1;
	for (let i = mine.length - 1; i > 0 && header === -1; i--) {
		if (mine[i].line < mine[i - 1].line) {
			header = mine[i].line;
			bottom = mine[i - 1].line;
		}
	}
	if (header === -1) {
		return undefined;
	}
	// Passes of this loop: every visit to its first line in the latest stretch of the run that stayed inside it
	let start = mine.length - 1;
	while (start > 0 && mine[start - 1].line >= header) {
		start--;
	}
	const stretch = mine.slice(start);
	// The loop's last line: the furthest line it jumped back up from
	stretch.forEach((s, i) => {
		if (stretch[i + 1]?.line === header && s.line > bottom) {
			bottom = s.line;
		}
	});
	// A pass is a visit to the first line that goes on into the body; the values are taken there,
	// after Python has bound the loop variable. The last visit that leaves the loop is not a pass.
	const passes = stretch.filter((s, i) => s.line === header && stretch[i + 1] && stretch[i + 1].line > header && stretch[i + 1].line <= bottom)
		.map(s => stretch[stretch.indexOf(s) + 1].locals);
	const changing = [...new Set(passes.flatMap(Object.keys))].filter(name => passes.some(pass => pass[name] !== passes[0][name]));
	if (passes.length < 1 || changing.length === 0 && passes.length < 2) {
		return undefined;
	}
	const rows = passes.map((pass, i) => [String(i + 1), ...changing.map(name => pass[name] ?? '')]);
	const shown = rows.slice(-maxRows);
	const hidden = rows.length - shown.length;
	return {
		afterLine: bottom,
		title: `Loop at line ${header}: values as each pass starts`,
		header: ['pass', ...changing],
		rows: shown,
		currentRow: steps[index].line >= header && steps[index].line <= bottom ? shown.length - 1 : undefined,
		more: hidden ? `… ${hidden} earlier pass${hidden === 1 ? '' : 'es'}` : undefined,
	};
}

/** Where the call on screen came from: an arrow if the caller is in the same file, else a label above the function. */
export function callVisuals(steps: Step[], index: number): { arrow?: { fromLine: number; toLine: number; label: string }; label?: Block } {
	const step = steps[index];
	if (!step.caller) {
		return {};
	}
	const callsSoFar = new Set(steps.slice(0, index + 1).filter(s => s.func === step.func && s.def_line === step.def_line && s.file === step.file).map(s => s.frame)).size;
	const which = `call ${callsSoFar} of ${callName(step.func)}`;
	if (step.caller.file === step.file) {
		return { arrow: { fromLine: step.caller.line, toLine: step.def_line, label: which } };
	}
	const from = step.caller.file.split(/[\\/]/).pop();
	return { label: { afterLine: step.def_line - 1, title: `↖ ${which}, from ${from} line ${step.caller.line}`, header: [], rows: [] } };
}

/** What running the previous line in this call changed, so the person can see cause and effect. */
export function changes(steps: Step[], index: number): { name: string; before: string; after: string }[] {
	const step = steps[index];
	let previous: Step | undefined;
	for (let j = index - 1; j >= 0 && !previous; j--) {
		if (steps[j].frame === step.frame) {
			previous = steps[j];
		}
	}
	if (!previous) {
		return [];
	}
	const names = [...new Set([...Object.keys(previous.locals), ...Object.keys(step.locals)])];
	return names
		.filter(name => step.locals[name] !== previous.locals[name])
		.map(name => ({ name, before: previous.locals[name] ?? '(not set)', after: step.locals[name] ?? '(deleted)' }));
}

/** The calls in progress at `index`, outermost first, each with the line it is on (or called from). */
export function callStack(steps: Step[], index: number): { frame: number; func: string; file: string; line: number; index: number }[] {
	const stack: { frame: number; func: string; file: string; line: number; index: number }[] = [];
	for (let i = 0; i <= index; i++) {
		const s = steps[i];
		stack.length = Math.min(stack.length, s.depth);
		stack[s.depth] = { frame: s.frame, func: s.func, file: s.file, line: s.line, index: i };
	}
	return stack.filter(Boolean); // a depth can be missing when the call came through library code
}

/** One plain sentence on how a new recording differs from the previous one, judged by what each call returned or raised. */
export function compareRuns(before: Step[], after: Step[]): string {
	const ends = (steps: Step[]) => steps.filter(s => s.event === 'return' && !s.awaiting).map(s => ({ func: callName(s.func), value: s.raised ? `raises ${s.raised.split('\n')[0]}` : `${s.yielded ? 'yields' : 'returns'} ${s.locals.return}` }));
	const was = ends(before);
	const now = ends(after);
	const i = now.findIndex((r, n) => !was[n] || was[n].func !== r.func || was[n].value !== r.value);
	if (i === -1) {
		if (was.length !== now.length) {
			return `The run now ends earlier: ${now.length} calls finished, where ${was.length} did before.`;
		}
		return before.length === after.length ? 'Same results as before your edit.' : `Same results as before, but the run took ${after.length} steps instead of ${before.length}.`;
	}
	const old = was[i];
	if (old && old.func === now[i].func) {
		return `${now[i].func} now ${now[i].value} (it ${old.value.replace(/^returns/, 'returned').replace(/^raises/, 'raised').replace(/^yields/, 'yielded')} before).`;
	}
	return `The run now takes a different path: ${now[i].func} ${now[i].value}, where before ${old ? `${old.func} ${old.value}` : 'the run had already ended'}.`;
}

/** Where to stand in a new recording to stay near the same place: the same occurrence of the same file and line, else the closest. */
export function matchingStep(before: Step[], at: number, after: Step[]): number {
	const target = before[at];
	const occurrence = before.slice(0, at + 1).filter(s => sameFile(s.file, target.file) && s.line === target.line && s.event === target.event).length;
	let seen = 0;
	for (let i = 0; i < after.length; i++) {
		const s = after[i];
		if (sameFile(s.file, target.file) && s.line === target.line && s.event === target.event && ++seen === occurrence) {
			return i;
		}
	}
	// The line is gone or ran fewer times: the closest line of the same function, then the function's first step
	const sameFunc = after.map((s, i) => ({ s, i })).filter(({ s }) => sameFile(s.file, target.file) && s.func === target.func);
	if (sameFunc.length) {
		return sameFunc.reduce((best, c) => Math.abs(c.s.line - target.line) < Math.abs(best.s.line - target.line) ? c : best).i;
	}
	return Math.min(at, after.length - 1);
}

/** For the call on screen: every value each variable has held so far, oldest first, with the line that produced it. */
export function valueHistory(steps: Step[], index: number): { name: string; values: { line: number; value: string }[] }[] {
	const frame = steps[index].frame;
	const mine = steps.slice(0, index + 1).filter(s => s.frame === frame);
	const history = new Map<string, { line: number; value: string }[]>();
	mine.forEach((step, i) => {
		for (const [name, value] of Object.entries(step.locals)) {
			const seen = history.get(name) ?? [];
			if (name !== 'return' && seen.at(-1)?.value !== value) {
				// A new value was produced by the line that ran just before; arguments arrive on the `def` line
				seen.push({ line: i === 0 ? step.def_line : mine[i - 1].line, value });
				history.set(name, seen);
			}
		}
	});
	return [...history].map(([name, values]) => ({ name, values }));
}

/** pytest test names in a line of terminal output, such as `FAILED tests/test_calc.py::TestAdd::test_add - assert ...`. */
export function testsInTerminalLine(line: string): { start: number; length: number; file: string; selector: string }[] {
	return [...line.matchAll(/(?<file>(?:[A-Za-z]:)?[\p{L}\p{N}_./\\-]+\.py)::(?<selector>[\p{L}\p{N}_]+(?:::[\p{L}\p{N}_]+)*)(?:\[[^\]\s]*\])?/gu)]
		.map(m => ({ start: m.index, length: m[0].length, file: m.groups!.file, selector: m.groups!.selector }));
}

/** Where a failing run went wrong: the first call that ended in an exception (the innermost, since calls unwind inside out). */
export function failureStep(steps: Step[]): number {
	return steps.findIndex(s => !!s.raised);
}

/** pytest's explanation of a failure: its `E   ` lines. */
export function pytestErrors(output: string): string[] {
	return output.split('\n').filter(line => /^E\s/.test(line)).map(line => line.slice(1).trim()).filter(Boolean).slice(0, 8);
}

/**
 * The step that gave `name` the value it has at `index`: the line that ran just before it changed in this call.
 * If it arrived as an argument, the caller's step that made the call. -1 if it can't be traced.
 */
export function valueOrigin(steps: Step[], index: number, name: string): number {
	const frame = steps[index].frame;
	const value = steps[index].locals[name];
	if (value === undefined) {
		return -1;
	}
	for (let j = index - 1; j >= 0; j--) {
		if (steps[j].frame === frame && steps[j].locals[name] !== value) {
			return j; // the line at j ran and produced the value seen from the next step on
		}
	}
	// The value was there from the call's first step: an argument. The caller's last step before the call made it.
	const first = steps.findIndex(s => s.frame === frame);
	return first > 0 ? first - 1 : -1;
}

/** Code lines inside the functions this run called that never ran: what this test doesn't exercise. 1-based. */
export function unrunLines(source: string, defLines: number[], ranLines: Set<number>): number[] {
	const lines = source.split('\n');
	const indentOf = (text: string) => text.length - text.trimStart().length;
	const unrun: number[] = [];
	for (const def of new Set(defLines)) {
		const header = lines[def - 1];
		if (header === undefined) {
			continue;
		}
		const indent = indentOf(header);
		let nested = -1; // indent of a nested def or class being skipped: it has its own def_line if it ran
		for (let i = def; i < lines.length; i++) {
			const text = lines[i];
			const code = text.trim();
			if (code === '' || code.startsWith('#')) {
				continue;
			}
			if (indentOf(text) <= indent) {
				break;
			}
			if (nested !== -1 && indentOf(text) > nested) {
				continue;
			}
			nested = -1;
			if (/^(async\s+def|def|class)\s/.test(code)) {
				nested = indentOf(text);
				continue;
			}
			// Lines that never get a step of their own: `else:`/`try:`/`finally:`, docstrings and continuation lines
			if (!ranLines.has(i + 1) && !/^(else|try|finally)\s*:/.test(code) && !/^["')\]}]/.test(code)) {
				unrun.push(i + 1);
			}
		}
	}
	return unrun.sort((a, b) => a - b);
}

/** What kind of control flow a line of Python starts, if any. */
export function branchKindOf(text: string | undefined): 'if' | 'loop' | undefined {
	const code = text?.trim() ?? '';
	return /^(if|elif)\b/.test(code) ? 'if' : /^(for|while|async\s+for)\b/.test(code) ? 'loop' : undefined;
}

/** How to name a call to a person: `add()`, or "a generator expression" for Python's `<genexpr>`. */
export function callName(func: string): string {
	const special: Record<string, string> = { '<genexpr>': 'a generator expression', '<listcomp>': 'a list comprehension', '<dictcomp>': 'a dict comprehension', '<setcomp>': 'a set comprehension', '<lambda>': 'a lambda' };
	return special[func] ?? `${func}()`;
}

/** `self = <Stock object>` says nothing: its attributes (`self.items`) are shown instead. */
export function uninformative(name: string, value: string): boolean {
	return name === 'self' && /^<[^<>']* object>$/.test(value);
}

/** File paths from two recordings: Windows ignores case. */
function sameFile(a: string, b: string): boolean {
	return typeof process !== 'undefined' && process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
