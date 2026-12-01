/*---------------------------------------------------------------------------------------------
 *  Bug hunt, the parts without the editor: what Claude is asked, how its planted bug is checked, and how a fix is
 *  compared with the original. Unit tested.
 *--------------------------------------------------------------------------------------------*/

import { jsonIn } from './walk';

export interface Plant {
	/** 1-based, within the function's lines. */
	line: number;
	/** The line as the bug changes it, with the original's indentation. */
	buggy: string;
	/** What someone would notice, without naming the line. */
	symptom: string;
	hints: string[];
	why: string;
}

/** What Claude is asked: one realistic bug, on one line, and what it breaks. */
export function bugHuntPrompt(file: string, start: number, body: string[], level: string): string {
	return [
		'You are helping a junior developer practise debugging in Code Mentor. Below is a function from their project.',
		'Plant ONE realistic bug that a developer could easily write: an off-by-one, a wrong comparison or operator, the wrong variable, a missing case, a wrong default, a mutated shared value. Change exactly one line, not the first (signature) line, and keep it valid code that still runs.',
		`Their level: ${level}. Make it findable by reading and tracing the code by hand, without running it.`,
		'Check the symptom\'s numbers against both the original and the changed line before you reply, and pick an input where they differ. The symptom is one finished sentence.',
		'Reply with only JSON: {"line": <number of the line you changed, counting the first line below as 1>, "buggy": "<that whole line as changed>", "symptom": "<one finished sentence from that trace: the input, the wrong result and the right one, without saying which line; no corrections or second tries>", "hints": ["<where to look, in general>", "<closer: what to check there>"], "why": "<one or two sentences: why the line is wrong, for after they find it>"}',
		`The function, from ${file} (line ${start} in the file):`,
		'```',
		...body.map((l, i) => `${String(i + 1).padStart(3)}| ${l}`),
		'```',
	].join('\n');
}

/** A line with its spacing evened out, to compare code regardless of indentation and spaces. */
export function squash(s: string): string {
	return s.replace(/\s+/g, ' ').trim();
}

/** Claude's plant, checked: a real one-line change inside the function, or undefined. */
export function parsePlant(reply: string, body: string[]): Plant | undefined {
	const data = jsonIn(reply) as Partial<Record<keyof Plant, unknown>> | undefined;
	if (!data || typeof data !== 'object') {
		return undefined;
	}
	const line = Number(data.line);
	const original = body[line - 1];
	if (!Number.isInteger(line) || line < 2 || line > body.length || !original?.trim() || typeof data.buggy !== 'string' || /[\r\n]/.test(data.buggy)) {
		return undefined;
	}
	// Same indentation as the line it replaces, without a copied "12| " margin; a real change to the code, not a rewrite
	const indent = /^\s*/.exec(original)![0];
	const buggy = indent + data.buggy.replace(/^\s*\d+\|\s?/, '').trim();
	const code = (l: string) => squash(l.replace(/\s(#|\/\/).*$/, ''));
	if (!buggy.trim() || code(buggy) === code(original) || buggy.length > original.length * 2 + 40) {
		return undefined;
	}
	const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
	const symptom = text(data.symptom, 400);
	// A symptom that corrects itself ("returns 15... Wait, ...use a different case") would confuse the person: ask again
	if (!symptom || /\b(wait|actually|hmm|let me|scratch that|use a different)\b/i.test(symptom)) {
		return undefined;
	}
	const hints = Array.isArray(data.hints) ? data.hints.map(h => text(h, 300)).filter(Boolean).slice(0, 3) : [];
	return { line, buggy, symptom, hints, why: text(data.why, 600) };
}

/** Where the scratch copy stands against the original: the line put back, the bug still there, or something else. */
export function fixState(now: string, fixed: string, broken: string): 'fixed' | 'unchanged' | 'different' {
	const lines = (s: string) => s.split('\n').map(squash).filter(Boolean).join('\n');
	return lines(now) === lines(fixed) ? 'fixed' : lines(now) === lines(broken) ? 'unchanged' : 'different';
}

/** A comment, wrapped to fit the editor: one line per about 72 characters. */
export function wrapComment(note: string, text: string, width = 72): string[] {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(/\s+/).filter(Boolean)) {
		if (line && line.length + word.length + 1 > width) {
			lines.push(`${note} ${line}`);
			line = word;
		} else {
			line = line ? `${line} ${word}` : word;
		}
	}
	return line ? [...lines, `${note} ${line}`] : lines;
}

/** A first line for a scratch copy: TypeScript and JavaScript stop flagging names the copy can't see (its imports aren't there). */
export function scratchNote(languageId: string): string[] {
	return /^(typescript|javascript)(react)?$/.test(languageId) ? ['// @ts-nocheck'] : [];
}
