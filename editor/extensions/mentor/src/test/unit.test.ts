// Fast checks of the pure logic in trace.ts. Run by ../../test.sh with `node --test`.

import * as assert from 'assert';
import { test } from 'node:test';
import { explainPrompt, failurePrompt, givesAway, parseTour, redact } from '../prompts';
import { shellQuote, withMentorHook } from '../hookSettings';
import { checkpointOf, codePointers, contextNote, editedFile, parseStreamLine, systemPrompt, toolFlags, toolLabel } from '../chatParse';
import { SessionRecord, historyMarkdown, recordMarkdown } from '../record';
import { NEXT_LINE, Step, branchKindOf, callName, callStack, describeValues, testSelectors, callVisuals, changes, compareRuns, matchingStep, testsInTerminalLine, unrunLines, valueHistory, valueOrigin, findQuestions, inlineValues, isCorrect, loopBlock, testAt } from '../trace';

function step(line: number, locals: Record<string, string>, extra: Partial<Step> = {}): Step {
	return { file: 'f.py', line, func: 'f', event: 'line', locals, frame: 1, depth: 0, def_line: 1, caller: null, ...extra };
}

// running_total([1, 2]) with the call to add inlined away: def on 1, total = 0 on 2, for on 3, += on 4, return on 5
const loop = [
	step(2, { xs: '[1, 2]' }),
	step(3, { xs: '[1, 2]', total: '0' }),
	step(4, { xs: '[1, 2]', total: '0', x: '1' }),
	step(3, { xs: '[1, 2]', total: '1', x: '1' }),
	step(4, { xs: '[1, 2]', total: '1', x: '2' }),
	step(99, { xs: '[1, 2]' }, { frame: 2, func: 'other' }), // another call in between is ignored
	step(3, { xs: '[1, 2]', total: '3', x: '2' }),
	step(5, { xs: '[1, 2]', total: '3', x: '2' }),
	step(5, { xs: '[1, 2]', total: '3', x: '2', return: '3' }, { event: 'return' }),
];

test('values beside the code show the past, never the future', () => {
	assert.deepStrictEqual(inlineValues(loop, 4), [
		{ line: 2, text: '→ total = 0', current: false },
		{ line: 3, text: '→ x = 2', current: false },
		{ line: 4, text: 'xs = [1, 2], total = 1, x = 2', current: true },
	]);
	assert.deepStrictEqual(inlineValues(loop, 8).at(-1), { line: 5, text: '↩ returns 3', current: true });
	assert.deepStrictEqual(inlineValues(loop, 8).find(v => v.line === 4), { line: 4, text: '→ total = 3', current: false });
});

test('the test at the cursor is the one whose body holds it', () => {
	const source = ['def test_a():', '    x = 1', '', '    assert x', 'def helper():', '    pass', 'class TestB:', '    def test_c(self):', '        pass', '    other = 1'].join('\n');
	assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 7, 8, 9].map(line => testAt(source, line)),
		['test_a', 'test_a', 'test_a', 'test_a', undefined, undefined, 'TestB::test_c', 'TestB::test_c', undefined]);
});

test('questions have one factual answer and are spread over different lines', () => {
	const asked = findQuestions(loop, 5).map(q => `${q.line}:${q.variable}=${q.actual}`);
	assert.deepStrictEqual(asked, ['2:total=0', '3:x=1', '4:total=1', '3:x=2', '5:return=3']);
	assert.deepStrictEqual(findQuestions(loop, 2).map(q => q.line), [2, 4]);
	const unfair = [step(1, {}), step(2, { o: '<Foo object at 0x10a>' }), step(3, { o: '<Foo object at 0x10a>', big: '[0, 1, 2, ...]' }), step(4, { o: '<Foo object at 0x10a>', big: '[0, 1, 2, ...]', l: '[1, <Broken instance object>]' }), step(5, { o: '<Foo object at 0x10a>', big: '[0, 1, 2, ...]', l: '[1, <Broken instance object>]', p: "PosixPath('/private/var/x')" }), step(6, {})];
	assert.deepStrictEqual(findQuestions(unfair, 5), []);
	assert.deepStrictEqual(findQuestions([step(1, {}), step(2, { k: "<class 'test_x.Foo'>" }), step(3, {})], 5), []);
	const deletes = [step(1, { x: '1', y: '1' }), step(2, { y: '2' }), step(3, { y: '2' })];
	assert.deepStrictEqual(findQuestions(deletes, 5), []);
});

test('answers are compared the forgiving way', () => {
	const pairs: [string, string, boolean][] = [
		['6', '6', true], [' 6.0 ', '6', true], ['hi', "'hi'", true], ['"hi"', "'hi'", true], ['true', 'True', true],
		['[1,2]', '[1, 2]', true], ["{'a':1}", "{'a': 1}", true], ["'a b'", "'ab'", false], ['7', '6', false], ['', '0', false],
		['none', 'None', true], ['0x10', '16', false], ['3.14', '3.141592653589793', true], ['3.1', '3.141592653589793', false], ['3.15', '3.141592653589793', false], ['0.3', '0.30000000000000004', false], ['0.30', '0.30000000000000004', false], ['2.5', '2.75', false], ['3.' + '1'.repeat(150), '3.141592653589793', false], ['9007199254740992', '9007199254740993', false], ['-12', '-12', true], ['6', '6.0', true],
	];
	assert.deepStrictEqual(pairs.map(([p, a]) => isCorrect(p, a)), pairs.map(([, , ok]) => ok));
});

test('a line that runs again without changing anything loses its old note', () => {
	const steps = [step(2, { a: '1' }), step(3, { a: '2' }), step(2, { a: '2' }), step(3, { a: '2' }), step(4, {})];
	assert.deepStrictEqual(inlineValues(steps, 3), [{ line: 3, text: 'a = 2', current: true }]);
	assert.deepStrictEqual(inlineValues(steps, 4)[0], { line: 3, text: '→ a deleted', current: false });
});

test('the loop table shows each pass of the latest loop', () => {
	assert.deepStrictEqual(loopBlock(loop, 2), undefined); // no jump back yet
	// [1, 2] loops twice: the third visit to line 3 only finds the loop is done
	assert.deepStrictEqual(loopBlock(loop, 7), {
		afterLine: 4,
		title: 'Loop at line 3: values as each pass starts',
		header: ['pass', 'total', 'x'],
		rows: [['1', '0', '1'], ['2', '1', '2']],
		currentRow: undefined,
		more: undefined,
	});
	assert.deepStrictEqual(loopBlock(loop, 4)?.currentRow, 1);
	assert.deepStrictEqual(loopBlock(loop, 4, 1)?.more, '… 1 earlier pass');
});

test('a call shows where it came from', () => {
	const steps = [
		step(5, {}, { file: 'a.py' }),
		step(2, {}, { file: 'a.py', frame: 2, def_line: 1, func: 'add', caller: { file: 'a.py', line: 5 } }),
		step(2, {}, { file: 'b.py', frame: 3, def_line: 1, func: 'mul', caller: { file: 'a.py', line: 6 } }),
	];
	assert.deepStrictEqual(callVisuals(steps, 0), {});
	assert.deepStrictEqual(callVisuals(steps, 1), { arrow: { fromLine: 5, toLine: 1, label: 'call 1 of add()' } });
	assert.deepStrictEqual(callVisuals(steps, 2).label?.title, '↖ call 1 of mul(), from a.py line 6');
});

test('the panel shows what the last line changed and the calls in progress', () => {
	assert.deepStrictEqual(changes(loop, 6), [{ name: 'total', before: '1', after: '3' }, { name: 'x', before: '2', after: '2' }].filter(c => c.before !== c.after));
	assert.deepStrictEqual(changes(loop, 0), []);
	const steps = [
		step(5, {}, { func: 'test', depth: 0, frame: 1 }),
		step(8, {}, { func: 'outer', depth: 1, frame: 2 }),
		step(2, {}, { func: 'inner', depth: 2, frame: 3 }),
		step(9, {}, { func: 'outer', depth: 1, frame: 2 }),
	];
	assert.deepStrictEqual(callStack(steps, 2).map(c => `${c.func}:${c.line}`), ['test:5', 'outer:8', 'inner:2']);
	assert.deepStrictEqual(callStack(steps, 3).map(c => `${c.func}:${c.line}`), ['test:5', 'outer:9']);
});

test('AI prompts hide secrets and never ask the model to give a pending answer away', () => {
	assert.deepStrictEqual(redact({ api_key: "'abc'", total: '3', password: "'x'" }), { api_key: '<hidden>', total: '3', password: '<hidden>' });
	const hint = explainPrompt(step(4, { total: '1' }), '4: total += x', 'what total will be after line 4 runs', undefined);
	assert.ok(hint.includes('Do NOT state or compute the answer'));
	assert.ok(!explainPrompt(step(4, {}), '', undefined, undefined).includes('Do NOT'));
	assert.ok(!explainPrompt(step(4, {}), '', undefined, { variable: 'api_token', predicted: "'guess'", actual: "'real'" }).includes('real'));
	assert.deepStrictEqual([...parseTour('1: Starts.\n- 3) Loops.\nnoise\n3: duplicate')], [[1, 'Starts.'], [3, 'Loops.']]);
});

test('a new recording is compared with the old one', () => {
	const ret = (func: string, value: string, extra: Partial<Step> = {}) => step(9, { return: value }, { event: 'return', func, ...extra });
	assert.deepStrictEqual(compareRuns([ret('add', '1'), ret('t', 'None')], [ret('add', '2'), ret('t', 'None')]), 'add() now returns 2 (it returned 1 before).');
	assert.deepStrictEqual(compareRuns([ret('add', '1')], [step(9, {}, { event: 'return', func: 'add', raised: 'ValueError: x' })]), 'add() now raises ValueError: x (it returned 1 before).');
	assert.deepStrictEqual(compareRuns([ret('add', '1')], [ret('add', '1')]), 'Same results as before your edit.');
	assert.deepStrictEqual(matchingStep(loop, 4, [loop[0], ...loop]), 5);
	const otherFirst = [step(1, {}, { func: 'other' }), step(2, {}), step(5, {})];
	assert.deepStrictEqual(matchingStep(loop, 4, otherFirst), 2); // line 4 is gone: closest line of f()
});

test('value history lists each value a variable held, with the line that produced it', () => {
	assert.deepStrictEqual(valueHistory(loop, 6), [
		{ name: 'xs', values: [{ line: 1, value: '[1, 2]' }] },
		{ name: 'total', values: [{ line: 2, value: '0' }, { line: 4, value: '1' }, { line: 4, value: '3' }] },
		{ name: 'x', values: [{ line: 3, value: '1' }, { line: 3, value: '2' }] },
	]);
});

test('pytest test names in terminal output become links', () => {
	assert.deepStrictEqual(testsInTerminalLine('FAILED tests/test_calc.py::TestAdd::test_add - assert 5 == 6'),
		[{ start: 7, length: 37, file: 'tests/test_calc.py', selector: 'TestAdd::test_add' }]);
	// a parametrized test records all its cases, so the [case] part is part of the link but not the selector
	assert.deepStrictEqual(testsInTerminalLine('test_x.py::test_y[1-2] PASSED').map(t => t.selector), ['test_y']);
	assert.deepStrictEqual(testsInTerminalLine('nothing here.py'), []);
	assert.deepStrictEqual(testsInTerminalLine('FAILED C:\\work\\tests\\test_x.py::test_y - assert 1').map(t => t.file), ['C:\\work\\tests\\test_x.py']);
	assert.deepStrictEqual(testsInTerminalLine('tests/test_café.py::test_añadir PASSED').map(t => t.file + ' ' + t.selector), ['tests/test_café.py test_añadir']);
});

test('a value can be traced back to the line that set it, or to the call that passed it', () => {
	assert.deepStrictEqual(valueOrigin(loop, 6, 'total'), 4); // total = 3 came from line 4 on its second run
	assert.deepStrictEqual(valueOrigin(loop, 6, 'xs'), -1); // an argument of the first call has no caller
	const call = [step(5, { items: '[1]' }, { frame: 1 }), step(2, { n: '[1]' }, { frame: 2, def_line: 1 })];
	assert.deepStrictEqual(valueOrigin(call, 1, 'n'), 0);
	assert.deepStrictEqual(valueOrigin(call, 1, 'missing'), -1);
});

test('lines this run never reached, inside the functions it called', () => {
	const source = ['def f(x):', '    if x:', '        return 1', '    else:', '        return 2', '', 'def g():', '    pass'].join('\n');
	assert.deepStrictEqual(unrunLines(source, [1], new Set([2, 3])), [5]);
	const nested = ['def outer():', '    def inner():', '        return 1', '    return 2'].join('\n');
	assert.deepStrictEqual(unrunLines(nested, [1], new Set([4])), []);
});

test('control-flow questions: where an if goes, and where a loop goes when it ends', () => {
	// for on 3, body on 4, after the loop on 5
	const source = (_file: string, line: number) => line === 3 ? 'for x in xs:' : undefined;
	const asked = findQuestions(loop, 6, source).filter(q => q.variable === NEXT_LINE).map(q => `${q.line}->${q.actual}`);
	assert.deepStrictEqual(asked, ['3->5']);
	assert.deepStrictEqual([branchKindOf('    elif x:'), branchKindOf('while True:'), branchKindOf('format(x)'), branchKindOf(undefined)], ['if', 'loop', undefined, undefined]);
	assert.ok(isCorrect('line 5', '5') && isCorrect('5', '5') && !isCorrect('line 4', '5'));
});

test('no questions whose answer is written on the line', () => {
	const source = (_file: string, line: number) => ({ 2: '    total = 0  # start', 3: 'for x in xs:', 4: '    total += x' } as Record<number, string>)[line];
	assert.deepStrictEqual(findQuestions(loop, 10, source).map(q => `${q.line}:${q.variable}`), ['3:x', '4:total', '3:x', '4:total', '3:next line', '5:return']);
});

test('a loop whose body starts after a blank line is not taken for a loop that ends', () => {
	// for on 3, a comment on 4, body on 5, after the loop on 6
	const steps = [step(3, { x: '1' }), step(5, { x: '1' }), step(3, { x: '2' }), step(5, { x: '2' }), step(3, { x: '2' }), step(6, { x: '2' })];
	const source = (_file: string, line: number) => line === 3 ? 'for x in xs:' : undefined;
	assert.deepStrictEqual(findQuestions(steps, 6, source).filter(q => q.variable === NEXT_LINE).map(q => `${q.index}:${q.actual}`), ['4:6']);
});

test('a second attempt at the same test asks different questions when there are enough', () => {
	const many = Array.from({ length: 20 }, (_, i) => step(10 + i, { v: String(i) }));
	const first = findQuestions(many, 3).map(q => q.line);
	const second = findQuestions(many, 3, undefined, 2).map(q => q.line);
	assert.deepStrictEqual(first, [10, 16, 22]);
	assert.notDeepStrictEqual(second, first);
	assert.strictEqual(second.length, 3);
});

test('questions come from the test itself before its fixtures, and calls get readable names', () => {
	const fixture = Array.from({ length: 6 }, (_, i) => step(i + 1, { v: String(i) }, { func: 'stock', frame: 1 }));
	const body = Array.from({ length: 6 }, (_, i) => step(i + 20, { w: String(i) }, { func: 'test_it', frame: 2 }));
	assert.ok(findQuestions([...fixture, ...body], 3, undefined, 1, 'test_it').every(q => q.func === 'test_it'));
	assert.deepStrictEqual([callName('add'), callName('<genexpr>')], ['add()', 'a generator expression']);
});

test('a hint that states the answer is caught', () => {
	assert.deepStrictEqual([
		givesAway('So total becomes 6 after this line.', '6'),
		givesAway('Look at line 6 and the loop.', '6.5'),
		givesAway("It will be 'apple', the first name.", "'apple'"),
		givesAway('Think about how 16 relates to the input.', '6'),
		givesAway('Ask what `+= 1` does to `tries`.', '1', '        tries += 1'),
		givesAway('So `tries` becomes 1.', '1', '        tries += 1'),
		givesAway('The function returns `1`.', '1', '    return 1'),
		givesAway('The total of 0 was set on line 6, and lines 6 to 8 loop.', '6'),
	], [true, false, true, false, false, true, true, false]);
});

test('an exception jumping into except makes a which-line-next question', () => {
	const source = ['def parse(line):', '    try:', '        a, b = line.split(",")', '        return a', '    except ValueError:', '        return None'];
	const lines = (_file: string, line: number) => source[line - 1];
	const steps = [step(2, { line: "'x'" }), step(3, { line: "'x'" }), step(6, { line: "'x'" }), step(6, { line: "'x'", return: 'None' }, { event: 'return' })];
	assert.deepStrictEqual(findQuestions(steps, 3, lines).map(q => `${q.line}:${q.variable}=${q.actual}`), ['3:next line=6']);
});

test('a raise caught in the same function makes a which-line-next question', () => {
	const source = ['def check(x):', '    try:', '        raise ValueError(x)', '    except ValueError:', '        return 0'];
	const lines = (_file: string, line: number) => source[line - 1];
	const steps = [step(2, { x: '1' }), step(3, { x: '1' }), step(4, { x: '1' }), step(5, { x: '1' }), step(5, { x: '1', return: '0' }, { event: 'return' })];
	assert.deepStrictEqual(findQuestions(steps, 3, lines).filter(q => q.variable === NEXT_LINE).map(q => `${q.line}->${q.actual}`), ['3->4']);
});

test('no questions about functions, def lines, or a copied variable', () => {
	const source = (_file: string, line: number) => ({ 1: '    self.value = value', 2: '    def tick():', 4: '    return tick' } as Record<number, string>)[line];
	const steps = [
		step(1, { value: '4' }),
		step(2, { value: '4', 'self.value': '4' }),
		step(4, { value: '4', 'self.value': '4', tick: '<function make_counter.<locals>.tick>' }),
		step(4, { value: '4', 'self.value': '4', tick: '<function make_counter.<locals>.tick>', return: '<function make_counter.<locals>.tick>' }, { event: 'return' }),
	];
	assert.deepStrictEqual(findQuestions(steps, 5, source), []);
});

test('self is left out of the values when it only names its type', () => {
	assert.strictEqual(describeValues(step(3, { self: '<cart.Stock object>', 'self.items': '{}', n: '2' })), 'self.items = {}, n = 2');
	assert.strictEqual(describeValues(step(3, { self: 'Order(id=1)' })), 'self = Order(id=1)');
});

test('the Claude Code hook is added once, next to other hooks, and an old one of ours is replaced', () => {
	const theirs = { matcher: 'Bash', hooks: [{ type: 'command', command: 'lint.sh' }] };
	const old = { matcher: 'Edit', hooks: [{ type: 'command', command: 'python3 "/old/place/agent_edit_hook.py"' }] };
	const result = withMentorHook({ model: 'opus', hooks: { PostToolUse: [theirs, old], PreToolUse: [theirs] } }, 'python3 "/new/agent_edit_hook.py"');
	assert.deepStrictEqual(result, {
		model: 'opus',
		hooks: {
			PostToolUse: [theirs, { matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: 'python3 "/new/agent_edit_hook.py"' }] }],
			PreToolUse: [theirs],
		},
	});
	assert.strictEqual(withMentorHook(result, 'python3 "/new/agent_edit_hook.py"').hooks!.PostToolUse!.length, 2);
});

test('a record reads honestly in a pull request and in the history', () => {
	const record: SessionRecord = {
		version: 1, test: 'test_calc.py::test_running_total', startedAt: '2026-11-30T05:00:00.000Z', commit: 'abc1234', author: 'Ada',
		stepsRecorded: 18, testFailed: false, aiSuggestionsOff: true, attempt: 2, sawRunBefore: true, aiHelp: { hints: 1, explanations: 0, tours: 0 },
		code: { 'calc.py': 'f'.repeat(64) }, questions: 2, answered: 2, correct: 1, skipped: 0,
		answers: [
			{ file: 'calc.py', line: 7, variable: 'x', predicted: '2', actual: '1', correct: false, skipped: false },
			{ file: 'calc.py', line: 7, variable: 'next line', predicted: '9', actual: '9', correct: true, skipped: false },
		],
	};
	const md = recordMarkdown(record).split('\n');
	assert.deepStrictEqual(md.filter(l => /^(Predicted|Note|\| `)/.test(l)), [
		'Predicted **1 of 2** correctly before seeing them, with editor AI suggestions switched off. Answers were checked against a recording of the test run, not by AI.',
		'Note: attempt 2 at this test; had already watched this run before predicting; used 1 AI hint.',
		'| `calc.py:7` | `x` | `2` | `1` | ❌ wrong |',
		'| `calc.py:7` | which line runs next | `9` | `9` | ✅ right |',
	]);
	assert.ok(historyMarkdown([record]).includes('| Ada | 1 | 1 of 2 (50%) |'));
});

test('a finished test says it passed, not that it returned None', () => {
	assert.strictEqual(describeValues(step(5, { return: 'None' }, { event: 'return', func: 'test_total', depth: 0 })), 'test passed');
	assert.strictEqual(describeValues(step(5, { return: 'None' }, { event: 'return', func: 'helper', depth: 1 })), 'returns None');
});

test('the hook command quotes its path so the shell runs nothing else', () => {
	assert.strictEqual(shellQuote("/Apps/it's $(rm -rf ~)/hook.py"), `'/Apps/it'\\''s $(rm -rf ~)/hook.py'`);
	assert.strictEqual(shellQuote('C:\\Apps\\$env:x\\hook.py'), "'C:/Apps/$env:x/hook.py'");
});

test('a failure explanation hides pytest lines that mention secret-looking names', () => {
	const prompt = failurePrompt(step(3, {}), '', ["AssertionError: assert 'abc123' == 'x'", "+  where 'abc123' = get_api_token()"]);
	assert.ok(prompt.includes("assert 'abc123' == 'x'") && !prompt.includes('get_api_token') && prompt.includes('<line hidden'));
});

test('unittest-style classes are found whatever their name', () => {
	const source = ['import unittest', 'class CartTests(unittest.TestCase):', '    def test_total(self):', '        pass', 'class Helper:', '    def test_not_collected(self):', '        pass'].join('\n');
	assert.deepStrictEqual(testSelectors(source).map(t => t.selector), ['CartTests::test_total']);
});

test('a coroutine pausing at await is not a return', () => {
	const pause = step(4, { n: '21' }, { event: 'return', func: 'fetch', awaiting: true });
	assert.strictEqual(describeValues(pause), 'pauses at await');
	assert.strictEqual(describeValues({ ...pause, func: 'test_fetch', depth: 0 }), 'pauses at await');
	assert.deepStrictEqual(findQuestions([step(4, { n: '21' }, { func: 'fetch' }), pause], 5), []);
});

test('Ask reads Claude Code\'s stream, its pointers into the code and its checkpoints', () => {
	const lines = [
		'{"type":"system","subtype":"init","session_id":"s1"}',
		'{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"See "}}}',
		'{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":""}}}',
		'{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"/p/src/cart.py"}},{"type":"tool_use","name":"Edit","input":{"file_path":"/p/a.py"}}]}}',
		'{"type":"result","subtype":"success","is_error":false,"result":"See [[src/cart.py:6]]","session_id":"s1","permission_denials":[{"tool_name":"Bash"}]}',
		'not json',
	];
	const text = 'Line [[src/cart.py:6]] waits, so do [[src/cart.py:9-12]] and [[src/cart.py:6]].\n---\n**✦ Design checkpoint: one table**\n\n---\n**✦ Implementation checkpoint: edit cart.py**';
	assert.deepStrictEqual({
		events: lines.map(parseStreamLine),
		label: toolLabel('Read', { file_path: '/p/src/cart.py' }, '/p'),
		edited: [editedFile('Edit', { file_path: '/p/a.py' }), editedFile('Read', { file_path: '/p/a.py' })],
		pointers: codePointers(text),
		checkpoint: [checkpointOf(text), checkpointOf('no checkpoint here')],
		note: [contextNote({ file: 'src/cart.py', selection: [4, 15] }), contextNote({})],
		readOnly: toolFlags(false).includes('Edit') && toolFlags(false).indexOf('Edit') > toolFlags(false).indexOf('--disallowedTools'),
		writeNeverRuns: toolFlags(true).slice(toolFlags(true).indexOf('--disallowedTools')).includes('Bash'),
		// One chat: building and answering in one set of instructions, and no talk of switching modes
		buildPrompt: /Implementation checkpoint/.test(systemPrompt({ level: 'beginner', askFirst: true })),
		askPrompt: /never a change/.test(systemPrompt({ level: 'advanced', askFirst: false })) && !/switch to Build/.test(systemPrompt({ level: 'advanced', askFirst: false })),
	}, {
		events: [
			{ kind: 'session', sessionId: 's1' },
			{ kind: 'text', text: 'See ' },
			undefined,
			{ kind: 'tools', tools: [{ name: 'Read', input: { file_path: '/p/src/cart.py' } }, { name: 'Edit', input: { file_path: '/p/a.py' } }] },
			{ kind: 'done', sessionId: 's1', isError: false, result: 'See [[src/cart.py:6]]', denied: ['Bash'] },
			undefined,
		],
		label: 'Reading src/cart.py',
		edited: ['/p/a.py', undefined],
		pointers: [{ file: 'src/cart.py', start: 6, end: 6 }, { file: 'src/cart.py', start: 9, end: 12 }],
		checkpoint: ['implementation', undefined],
		note: ['(The person has src/cart.py open, lines 4 to 15 selected.)\n\n', ''],
		readOnly: true,
		writeNeverRuns: true,
		buildPrompt: true,
		askPrompt: true,
	});
});
