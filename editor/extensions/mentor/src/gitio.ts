/*---------------------------------------------------------------------------------------------
 *  Reading changes from git, and the log of which agent session wrote which file.
 *  Git is only ever read here: nothing is staged, committed or changed.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AgentWrite, Hunk, parseDiff, wholeFileHunk } from './diff';
import { privateFolder, writePrivate } from './familiarity';

export function git(cwd: string, ...args: string[]): Promise<string | undefined> {
	return new Promise(resolve => {
		execFile('git', args, { cwd, timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? undefined : stdout));
	});
}

const DIFF = ['--no-color', '--no-ext-diff', '--unified=3', '--no-renames'];
/** Non-English file names as they are, not quoted and escaped. */
const PLAIN = ['-c', 'core.quotepath=false'];

export type Scope = 'working' | 'last' | 'branch';

export interface Changes {
	hunks: Hunk[];
	/** In words, for the person: "your uncommitted changes". */
	what: string;
	scope: Scope;
}

/** Files git doesn't track yet, as hunks of added lines. */
async function untracked(root: string, top: string, firstId: number): Promise<Hunk[]> {
	const listed = await git(root, ...PLAIN, 'ls-files', '--others', '--exclude-standard', '--full-name', '--', '.') ?? '';
	const hunks: Hunk[] = [];
	for (const file of listed.split('\n').filter(Boolean).slice(0, 30)) {
		try {
			const full = path.join(top, file);
			if (fs.statSync(full).size < 200_000) {
				const hunk = wholeFileHunk(file, fs.readFileSync(full, 'utf8'), firstId + hunks.length);
				if (hunk) {
					hunks.push(hunk);
				}
			}
		} catch {
			// unreadable: leave it out
		}
	}
	return hunks;
}

/**
 * The changes to explain or ask about. `working`: uncommitted work. `last`: the last commit.
 * `branch`: everything on this branch that the main branch doesn't have, uncommitted work included.
 * With no scope: uncommitted work if there is any, else the last commit.
 * Hunk files are relative to the repository's top folder, which is returned as `top`.
 */
export async function changes(root: string, scope?: Scope): Promise<(Changes & { top: string }) | { error: string }> {
	const top = (await git(root, 'rev-parse', '--show-toplevel'))?.trim();
	if (!top) {
		return { error: 'This folder isn\'t a git repository, so there are no changes to read.' };
	}
	const hasHead = !!(await git(root, 'rev-parse', '--verify', 'HEAD'));
	const working = async (): Promise<Hunk[]> => {
		const tracked = parseDiff(await git(root, ...PLAIN, 'diff', ...(hasHead ? ['HEAD'] : ['--cached']), ...DIFF) ?? '');
		return [...tracked, ...await untracked(root, top, tracked.length + 1)];
	};
	if (scope === 'branch' && hasHead) {
		const current = (await git(root, 'rev-parse', '--abbrev-ref', 'HEAD'))?.trim();
		for (const main of ['origin/HEAD', 'main', 'master', 'origin/main', 'origin/master']) {
			const base = main !== current ? (await git(root, 'merge-base', 'HEAD', main))?.trim() : undefined;
			const head = (await git(root, 'rev-parse', 'HEAD'))?.trim();
			if (base && base !== head) {
				const tracked = parseDiff(await git(root, ...PLAIN, 'diff', base, ...DIFF) ?? '');
				const hunks = [...tracked, ...await untracked(root, top, tracked.length + 1)];
				if (hunks.length) {
					return { hunks, what: `this branch's changes since ${main.replace('origin/HEAD', 'the main branch')}`, scope: 'branch', top };
				}
			}
		}
	}
	if (scope !== 'last') {
		const hunks = await working();
		if (hunks.length || scope === 'working' || !hasHead) {
			return { hunks, what: 'your uncommitted changes', scope: 'working', top };
		}
	}
	const hunks = parseDiff(await git(root, ...PLAIN, 'show', 'HEAD', '--format=', ...DIFF) ?? '');
	const subject = (await git(root, 'log', '-1', '--format=%s'))?.trim();
	return { hunks, what: `the last commit${subject ? ` ("${subject.slice(0, 60)}")` : ''}`, scope: 'last', top };
}

// ---- Who wrote what ----

const writesFile = (root: string) => path.join(root, '.mentor', 'agent-writes.jsonl');

/** Notes that an agent session wrote these files (an approved write in Ask knows the text it wrote too). */
export function logWrites(root: string, writes: AgentWrite[]): void {
	if (!writes.length) {
		return;
	}
	try {
		privateFolder(root);
		writePrivate(writesFile(root), writes.map(w => JSON.stringify({ ...w, text: w.text?.slice(0, 20_000) })).join('\n') + '\n', true);
	} catch {
		// without the log, reasoning cards say "best guess"
	}
}

/** Every agent write we know of in this project: approved writes in Ask, and those Claude Code's edit hook noted. Files are absolute. */
export function loadWrites(root: string): AgentWrite[] {
	const out: AgentWrite[] = [];
	const read = (file: string, each: (e: any) => void) => {
		try {
			for (const line of fs.readFileSync(file, 'utf8').split('\n').slice(-2000)) {
				try {
					each(JSON.parse(line));
				} catch {
					// a half-written line
				}
			}
		} catch {
			// no log
		}
	};
	read(writesFile(root), e => typeof e?.file === 'string' && typeof e.session === 'string' ? out.push({ file: path.join(root, relativeTo(root, e.file)), session: e.session, time: Number(e.time) || 0, text: typeof e.text === 'string' ? e.text : undefined }) : undefined);
	// The hook writes seconds; it knows the file and the session, not the text
	read(path.join(root, '.mentor', 'agent-edits.jsonl'), e => typeof e?.file === 'string' && typeof e.session === 'string' && e.session ? out.push({ file: path.join(root, relativeTo(root, e.file)), session: e.session, time: (Number(e.time) || 0) * 1000 }) : undefined);
	return out;
}

function real(file: string): string {
	try {
		return fs.realpathSync(file);
	} catch {
		// a file not written yet: resolve its folder instead
		try {
			return path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
		} catch {
			return file;
		}
	}
}

/**
 * `file` relative to `root`, with forward slashes, comparing real paths: a link in either one
 * (/tmp is /private/tmp on a Mac) otherwise makes a file inside the project look outside it.
 */
export function relativeTo(root: string, file: string): string {
	return path.relative(real(root), real(path.resolve(root, file))).split(path.sep).join('/');
}

/** True when a relative path leads out of its folder ("../x"), not for a folder named like "..cache". */
export function outside(rel: string): boolean {
	return rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || path.isAbsolute(rel);
}

/** Reads a project file's lines for checking a model's line numbers: only files inside the project, never through a link that leads out of it. */
export function projectLines(root: string): (file: string) => string[] | undefined {
	const real = fs.realpathSync(root);
	return file => {
		try {
			const full = fs.realpathSync(path.join(root, file));
			return full.startsWith(real + path.sep) && fs.statSync(full).size < 2_000_000 ? fs.readFileSync(full, 'utf8').split('\n') : undefined;
		} catch {
			return undefined;
		}
	};
}
