// The questions Mentor picks for every test in test-projects/, compared with a saved snapshot.
// The projects are written the way agents write code (classes, fixtures, generators, try/except, closures...).
// A change to the question picker shows up here as a diff to read: is each question still fair for a junior?
// Run: node out/test/questions.js        (compare; exits 1 on a difference)
//      node out/test/questions.js --update  (save the new snapshot after reading the diff)

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findQuestions, parseSteps, testSelectors } from '../trace';

const addon = path.join(__dirname, '..', '..');
const projects = path.join(addon, 'test-projects');
const snapshot = path.join(projects, 'questions.txt');
const python = process.env.MENTOR_PYTHON ?? path.join(addon, '.venv', 'bin', 'python');

function testFiles(dir: string): string[] {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? (entry.name.startsWith('.') || entry.name === '__pycache__' ? [] : testFiles(full)) : /^test_.*\.py$/.test(entry.name) ? [full] : [];
	});
}

const lines: string[] = [];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-questions-'));
for (const project of fs.readdirSync(projects).filter(name => fs.statSync(path.join(projects, name)).isDirectory()).sort()) {
	const root = path.join(projects, project);
	for (const file of testFiles(root).sort()) {
		for (const { selector } of testSelectors(fs.readFileSync(file, 'utf8'))) {
			const nodeId = `${path.relative(root, file).split(path.sep).join('/')}::${selector}`;
			const out = path.join(scratch, 'trace.jsonl');
			try {
				execFileSync(python, [path.join(addon, 'tracer', 'record.py'), out, nodeId], { cwd: root, stdio: 'ignore' });
			} catch {
				// a failing or parametrized test still leaves its steps
			}
			const steps = fs.existsSync(out) ? parseSteps(fs.readFileSync(out, 'utf8')) : [];
			fs.rmSync(out, { force: true });
			const source = new Map<string, string[]>();
			const lineOf = (f: string, n: number) => {
				if (!source.has(f)) {
					source.set(f, fs.readFileSync(f, 'utf8').split('\n'));
				}
				return source.get(f)![n - 1];
			};
			lines.push(`${project}/${nodeId} (${steps.length} steps)`);
			for (const q of findQuestions(steps, 5, lineOf, 1, selector.split('::').pop())) {
				lines.push(`  ${path.basename(q.file)}:${q.line} ${q.func}: ${q.variable} -> ${q.actual}    | ${String(lineOf(q.file, q.line)).trim()}`);
			}
		}
	}
}
fs.rmSync(scratch, { recursive: true, force: true });
for (const dir of ['__pycache__', '.pytest_cache']) {
	// keep the projects clean in git
	for (const project of fs.readdirSync(projects)) {
		fs.rmSync(path.join(projects, project, dir), { recursive: true, force: true });
	}
}
const text = lines.join('\n') + '\n';
if (process.argv.includes('--update') || !fs.existsSync(snapshot)) {
	fs.writeFileSync(snapshot, text);
	console.log(`questions: snapshot saved (${lines.length} lines)`);
} else if (fs.readFileSync(snapshot, 'utf8') !== text) {
	const old = fs.readFileSync(snapshot, 'utf8').split('\n');
	const now = text.split('\n');
	console.log('questions: the picked questions changed. Read the difference, then run with --update if it is better:');
	now.forEach((line, i) => line !== old[i] && console.log(`  - ${old[i] ?? ''}\n  + ${line}`));
	process.exitCode = 1;
} else {
	console.log(`questions: same as the snapshot (${lines.filter(l => l.startsWith('  ')).length} questions)`);
}
