/*---------------------------------------------------------------------------------------------
 *  The saved record of a session: what was asked, what the person predicted, what really happened.
 *  A plain JSON file in the project's .mentor/records folder, which ignores itself in git, so
 *  nothing is shared unless the person chooses to attach it.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';

export interface RecordedAnswer {
	file: string;
	line: number;
	variable: string;
	predicted: string;
	actual: string;
	correct: boolean;
	skipped: boolean;
}

export interface SessionRecord {
	version: 1;
	test: string;
	startedAt: string;
	commit: string;
	author: string;
	stepsRecorded: number;
	testFailed: boolean;
	/** Editor AI suggestions and chat were switched off while predicting. */
	aiSuggestionsOff: boolean;
	/** 1 for the first session on this test in this project by this person, 2 for the next, and so on. */
	attempt: number;
	/** The person had already watched this run without questions (a replay-only run, or record-again) before predicting. */
	sawRunBefore: boolean;
	/** Mentor's own AI help used during the session. */
	aiHelp: { hints: number; explanations: number; tours: number };
	/** sha256 of each recorded file when the test ran, so a record can be matched to the code it was about. */
	code: Record<string, string>;
	questions: number;
	answered: number;
	correct: number;
	skipped: number;
	answers: RecordedAnswer[];
}

export function recordsFolder(root: string): string {
	return path.join(root, '.mentor', 'records');
}

/** Starts a record. The file is written by `saveRecord` after each answer, so a crash loses nothing. */
export async function newRecord(root: string, test: string, files: string[], stepsRecorded: number, testFailed: boolean, questions: number, sawRunBefore: boolean): Promise<{ file: string; record: SessionRecord }> {
	const startedAt = new Date().toISOString();
	const [commit, author] = await Promise.all([git(root, 'rev-parse', '--short', 'HEAD'), git(root, 'config', 'user.name')]);
	const code: Record<string, string> = {};
	for (const file of files) {
		try {
			code[path.relative(root, file).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
		} catch {
			// a file that vanished since the run is simply not fingerprinted
		}
	}
	const attempt = loadRecords(root).filter(r => r.record.test === test && (r.record.author || '') === author).length + 1;
	const name = `${startedAt.replace(/[:.]/g, '-')}-${test.replace(/[^\w.-]+/g, '-')}.json`;
	return {
		file: path.join(recordsFolder(root), name),
		record: { version: 1, test, startedAt, commit, author, stepsRecorded, testFailed, aiSuggestionsOff: false, attempt, sawRunBefore, aiHelp: { hints: 0, explanations: 0, tours: 0 }, code, questions, answered: 0, correct: 0, skipped: 0, answers: [] },
	};
}

export function saveRecord(file: string, record: SessionRecord, answers: RecordedAnswer[]): void {
	record.answers = answers;
	record.answered = answers.length;
	record.correct = answers.filter(a => a.correct).length;
	record.skipped = answers.filter(a => a.skipped).length;
	const folder = path.dirname(file);
	// A cloned project could make .mentor a link elsewhere: records are only written into the project itself
	for (const dir of [path.dirname(folder), folder]) {
		if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) {
			throw new Error(`${dir} is a link to somewhere else, so records are not saved there`);
		}
	}
	fs.mkdirSync(folder, { recursive: true });
	// Records are private by default: the folder tells git to ignore it, unless the person removes this file
	const ignore = path.join(folder, '.gitignore');
	if (!fs.existsSync(ignore)) {
		fs.writeFileSync(ignore, '# Code Mentor records stay on this machine unless you choose to share them.\n*\n');
	}
	// Write then rename, so quitting mid-write never leaves a half-written record
	const temporary = `${file}.${process.pid}.tmp`;
	fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n');
	fs.renameSync(temporary, file);
}

/** Every saved record in the project, newest first. Files that can't be read are skipped. */
export function loadRecords(root: string): { file: string; record: SessionRecord }[] {
	const folder = recordsFolder(root);
	if (!fs.existsSync(folder)) {
		return [];
	}
	return fs.readdirSync(folder).filter(f => f.endsWith('.json')).sort().reverse().flatMap(f => {
		try {
			return [{ file: path.join(folder, f), record: JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')) as SessionRecord }];
		} catch {
			return [];
		}
	});
}

function git(cwd: string, ...args: string[]): Promise<string> {
	return new Promise(resolve => execFile('git', args, { cwd, timeout: 5000 }, (err, stdout) => resolve(err ? '' : stdout.trim())));
}

/** What a reader of the summary should know about how the score came about. */
function honesty(r: SessionRecord): string[] {
	const notes: string[] = [];
	if ((r.attempt ?? 1) > 1) {
		notes.push(`attempt ${r.attempt} at this test`);
	}
	if (r.sawRunBefore) {
		notes.push('had already watched this run before predicting');
	}
	const help = r.aiHelp ?? { hints: 0, explanations: 0, tours: 0 };
	const used = [[help.hints, 'AI hint'], [help.explanations, 'AI explanation'], [help.tours, 'AI tour']].filter(([n]) => n).map(([n, what]) => `${n} ${what}${n === 1 ? '' : 's'}`);
	if (used.length) {
		notes.push(`used ${used.join(', ')}`);
	}
	return notes.length ? [`Note: ${notes.join('; ')}.`] : [];
}

/** A record as Markdown for a pull request description or comment. */
export function recordMarkdown(r: SessionRecord): string {
	const cell = (text: string) => String(text).replace(/\|/g, '\\|').replace(/`/g, '\'').replace(/\n/g, ' ');
	const result = (a: RecordedAnswer) => a.correct ? '✅ right' : a.skipped ? '⏭️ skipped' : '❌ wrong';
	const rows = r.answers.map(a =>
		`| \`${cell(a.file)}:${a.line}\` | ${a.variable === 'next line' ? 'which line runs next' : `\`${cell(a.variable === 'return' ? 'return value' : a.variable)}\``} | ${a.skipped ? '–' : `\`${cell(a.predicted)}\``} | \`${cell(a.actual)}\` | ${result(a)} |`);
	const files = Object.entries(r.code).map(([file, hash]) => `\`${cell(file)}\` (\`${hash.slice(0, 8)}\`)`).join(', ');
	return [
		'### Code Mentor: comprehension check',
		'',
		`Replayed \`${cell(r.test)}\`${r.commit ? ` at \`${r.commit}\`` : ''} on ${r.startedAt.slice(0, 10)}${r.author ? ` by ${cell(r.author)}` : ''}.`,
		`Predicted **${r.correct} of ${r.questions}** correctly before seeing them${r.answered < r.questions ? ` (${r.answered} answered)` : ''}${r.aiSuggestionsOff ? ', with editor AI suggestions switched off' : ''}. Answers were checked against a recording of the test run, not by AI.`,
		...honesty(r),
		'',
		'| Line | Asked about | Predicted | Actual | Result |',
		'|---|---|---|---|---|',
		...rows,
		'',
		`<sub>Code checked: ${files || 'unknown'}. ${r.testFailed ? 'The test failed on this run.' : ''}</sub>`,
		'',
	].join('\n');
}

/** Totals over saved records: overall, and per person (records can come from teammates who chose to share theirs). */
export function totals(records: SessionRecord[]): { sessions: number; correct: number; answered: number; people: Map<string, { sessions: number; correct: number; answered: number }> } {
	const people = new Map<string, { sessions: number; correct: number; answered: number }>();
	for (const r of records) {
		const who = r.author || 'unknown';
		const t = people.get(who) ?? { sessions: 0, correct: 0, answered: 0 };
		people.set(who, { sessions: t.sessions + 1, correct: t.correct + r.correct, answered: t.answered + r.answered });
	}
	return {
		sessions: records.length,
		correct: records.reduce((n, r) => n + r.correct, 0),
		answered: records.reduce((n, r) => n + r.answered, 0),
		people,
	};
}

/** A readable report of every saved session in a project. */
export function historyMarkdown(records: SessionRecord[]): string {
	const t = totals(records);
	const pct = (correct: number, answered: number) => answered ? ` (${Math.round(100 * correct / answered)}%)` : '';
	const cell = (text: string) => String(text).replace(/\|/g, '\\|');
	return [
		'# Code Mentor sessions in this folder',
		'',
		`${t.sessions} sessions, ${t.correct} of ${t.answered} predictions right${pct(t.correct, t.answered)}.`,
		'',
		'## By person',
		'',
		'| Who | Sessions | Predictions right |',
		'|---|---|---|',
		...[...t.people].map(([who, p]) => `| ${cell(who)} | ${p.sessions} | ${p.correct} of ${p.answered}${pct(p.correct, p.answered)} |`),
		'',
		'## Every session, newest first',
		'',
		'| When | Who | Test | Right | Skipped | Editor AI | Commit |',
		'|---|---|---|---|---|---|---|',
		...records.map(r => `| ${r.startedAt.slice(0, 16).replace('T', ' ')} | ${cell(r.author || 'unknown')} | \`${cell(r.test)}\` | ${r.correct} of ${r.answered} | ${r.skipped} | ${r.aiSuggestionsOff ? 'off' : 'on'} | ${r.commit} |`),
		'',
	].join('\n');
}
