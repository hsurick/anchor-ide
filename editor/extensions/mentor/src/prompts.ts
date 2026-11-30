/*---------------------------------------------------------------------------------------------
 *  What is sent to an AI model, and reading its replies. No editor imports, so it can be unit tested.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { Step } from './trace';
import { redactDiff } from './diff';

/** Hides values whose names look like credentials before anything is sent to an AI model. */
export function redact(locals: Record<string, string>): Record<string, string> {
	return Object.fromEntries(Object.entries(locals).map(([name, value]) => [name, isSecret(name) ? '<hidden>' : value]));
}

export function isSecret(name: string): boolean {
	return /key|token|secret|passw|credential|auth|cookie|session/i.test(name);
}

/** The file around `line`, numbered, so the model can refer to lines. Long files are cut to a window. */
export function numberedSource(file: string, around: number): string {
	const lines = fs.readFileSync(file, 'utf8').split('\n');
	const long = lines.length > 300;
	const from = long ? Math.max(0, around - 80) : 0;
	return lines.slice(from, long ? around + 80 : undefined).map((text, i) => `${from + i + 1}: ${text}`).join('\n');
}

/**
 * The prompt for one step. With a prediction waiting on this line, it asks for a hint that doesn't give the answer away.
 * `wrong` is a prediction the person got wrong here, so the explanation can address the misunderstanding.
 */
export function explainPrompt(step: Step, source: string, pending: string | undefined, wrong: { variable: string; predicted: string; actual: string } | undefined): string {
	return [
		'You are a patient mentor for a junior engineer who is stepping through a recorded run of their Python code.',
		pending
			? `They are about to predict ${pending}. Give a hint in at most 3 short plain sentences: what to look at on line ${step.line} and why it matters. Do NOT state or compute the answer, and do not give any value the line produces.`
			: `Explain in at most 5 short plain sentences what line ${step.line} does at this moment of the run and why the values are what they are. Do not restate the whole program.`,
		wrong ? `They predicted ${wrong.variable === 'return' ? 'the return value' : wrong.variable} would be ${isSecret(wrong.variable) ? '<hidden>' : wrong.predicted}; it was actually ${isSecret(wrong.variable) ? '<hidden>' : wrong.actual}. Address that misunderstanding directly.` : '',
		'They will be asked to predict values later in the run, so talk only about this line and what came before it: never say what later lines or the function will produce.',
		'Plain text, no markdown, no code blocks.',
		`File ${path.basename(step.file)}:`,
		source,
		`Function: ${step.func}. Values just before line ${step.line} runs: ${JSON.stringify(redact(step.locals))}`,
	].filter(Boolean).join('\n\n');
}

/** The prompt to explain why a test failed: pytest's message, the line that raised, and the code. Explains; doesn't fix. */
export function failurePrompt(step: Step, source: string, errors: string[]): string {
	return [
		'You are a patient mentor for a junior engineer whose Python test just failed. They have already stepped through the run.',
		'In at most 5 short plain sentences, explain why the code produced this result and what the failure means. If the test\'s expectation is what is wrong (for example comparing floats exactly), say so and name the usual remedy, but do not write the fix for them.',
		'Plain text, no markdown, no code blocks.',
		`pytest said:\n${errors.map(line => /\w*(key|token|secret|passw|credential|auth|cookie|session)\w*/i.test(line) ? '<line hidden: it mentions a secret-looking name>' : redactDiff(line)).join('\n')}`,
		`File ${path.basename(step.file)}, failing at line ${step.line}:`,
		source,
		`Values there: ${JSON.stringify(redact(step.locals))}`,
	].join('\n\n');
}

/** The prompt for a tour: one sentence per key moment, never mentioning a value not listed for that moment. */
export function tourPrompt(moments: { n: number; step: Step }[], sources: string[]): string {
	return [
		'You are narrating a guided tour of one recorded run of Python code for a junior engineer.',
		'For each numbered moment below, write exactly one line in the form `N: sentence`. One plain sentence each, at most 25 words, saying what happens and why it matters. Never mention a value that is not listed for that moment or an earlier one. Output only those lines.',
		...sources,
		'Moments:',
		...moments.map(({ n, step }) => `${n}: ${step.event === 'return' ? 'returning from' : 'in'} ${step.func}, line ${step.line} of ${path.basename(step.file)}, values ${JSON.stringify(redact(step.locals))}`),
	].join('\n\n');
}

/** Reads `N: sentence` lines back. */
export function parseTour(text: string): Map<number, string> {
	const found = new Map<number, string>();
	for (const line of text.split('\n')) {
		const match = /^\W*(?<n>\d+)\s*[:.)]\s*(?<sentence>.+)$/.exec(line.trim());
		if (match && !found.has(Number(match.groups!.n))) {
			found.set(Number(match.groups!.n), match.groups!.sentence.trim());
		}
	}
	return found;
}

/** True if an AI hint contains the answer it was asked not to give. */
export function givesAway(hint: string, actual: string, sourceLine = ''): boolean {
	// Code quoted from the line itself (`tries += 1`) isn't the answer, even when it contains the same number
	const answer = actual.replace(/^(['"])(.*)\1$/, '$2');
	// "line 6" or "lines 6 to 8" are places in the file, not values
	hint = hint.replace(/\blines? \d+(?:\s*(?:,|and|to|-|–)\s*\d+)*/gi, ' ');
	hint = hint.replace(/`([^`]*)`/g, (span, code: string) => code.trim() && code.trim() !== answer && code.trim() !== actual && sourceLine.includes(code.trim()) ? ' ' : span);
	const bare = actual.replace(/^(['"])(.*)\1$/, '$2');
	const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return bare.length > 0 && new RegExp(`(^|[^\\w.])${escaped}(?!\\w|\\.\\d)`).test(hint); // "is 1." counts, "1.5" doesn't
}
