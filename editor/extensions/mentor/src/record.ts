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
export async function newRecord(root: string, test: string, files: string[], stepsRecorded: number, testFailed: boolean, questions: number): Promise<{ file: string; record: SessionRecord }> {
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
	const name = `${startedAt.replace(/[:.]/g, '-')}-${test.replace(/[^\w.-]+/g, '-')}.json`;
	return {
		file: path.join(recordsFolder(root), name),
		record: { version: 1, test, startedAt, commit, author, stepsRecorded, testFailed, aiSuggestionsOff: false, code, questions, answered: 0, correct: 0, skipped: 0, answers: [] },
	};
}

export function saveRecord(file: string, record: SessionRecord, answers: RecordedAnswer[]): void {
	record.answers = answers;
	record.answered = answers.length;
	record.correct = answers.filter(a => a.correct).length;
	record.skipped = answers.filter(a => a.skipped).length;
	const folder = path.dirname(file);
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

/** A record as Markdown for a pull request description or comment. */
export function recordMarkdown(r: SessionRecord): string {
	const cell = (text: string) => String(text).replace(/\|/g, '\\|').replace(/`/g, '\'').replace(/\n/g, ' ');
	const result = (a: RecordedAnswer) => a.correct ? '✅ right' : a.skipped ? '⏭️ skipped' : '❌ wrong';
	const rows = r.answers.map(a =>
		`| \`${cell(a.file)}:${a.line}\` | \`${cell(a.variable === 'return' ? 'return value' : a.variable)}\` | ${a.skipped ? '–' : `\`${cell(a.predicted)}\``} | \`${cell(a.actual)}\` | ${result(a)} |`);
	const files = Object.entries(r.code).map(([file, hash]) => `\`${cell(file)}\` (\`${hash.slice(0, 8)}\`)`).join(', ');
	return [
		'### Code Mentor: comprehension check',
		'',
		`Replayed \`${cell(r.test)}\`${r.commit ? ` at \`${r.commit}\`` : ''} on ${r.startedAt.slice(0, 10)}${r.author ? ` by ${cell(r.author)}` : ''}.`,
		`Predicted **${r.correct} of ${r.questions}** values correctly before seeing them${r.answered < r.questions ? ` (${r.answered} answered)` : ''}${r.aiSuggestionsOff ? ', with editor AI switched off' : ''}. Answers were checked against a recording of the test run, not by AI.`,
		'',
		'| Line | Asked about | Predicted | Actual | Result |',
		'|---|---|---|---|---|',
		...rows,
		'',
		`<sub>Code checked: ${files || 'unknown'}. ${r.testFailed ? 'The test failed on this run.' : ''}</sub>`,
		'',
	].join('\n');
}
