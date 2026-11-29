// Fast checks of the pure logic in trace.ts. Run by ../../test.sh with `node --test`.

import * as assert from 'assert';
import { test } from 'node:test';
import { Step, inlineValues, testAt } from '../trace';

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
