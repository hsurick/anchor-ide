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
	frame: number;
	depth: number;
	def_line: number;
	caller: { file: string; line: number } | null;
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
		const m = /^(?<indent>\s*)(?:(?<isClass>class)|(?:async\s+)?def)\s+(?<name>\w+)/.exec(text);
		if (!m) {
			return;
		}
		const { indent, isClass, name } = m.groups!;
		if (indent.length === 0) {
			currentClass = isClass && name.startsWith('Test') ? name : undefined;
		}
		if (!isClass && name.startsWith('test') && (indent.length === 0 || currentClass)) {
			found.push({ selector: indent.length === 0 ? name : `${currentClass}::${name}`, line });
		}
	});
	return found;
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
