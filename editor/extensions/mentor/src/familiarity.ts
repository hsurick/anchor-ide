/*---------------------------------------------------------------------------------------------
 *  The familiarity map: the codebase as areas and the paths between them, colored by how well
 *  the person knows each part. Color is earned by what they have shown (answers, tours, code they
 *  wrote), never by opening a file, and it cools when an area goes unvisited.
 *  The log is a private file in the project's .mentor folder. No vscode here; unit tested.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { loadRecords } from './record';

export type EventKind = 'tour' | 'question' | 'predict' | 'check' | 'wrote' | 'trace' | 'hunt';

export interface FamEvent {
	/** Milliseconds since 1970. */
	t: number;
	/** Relative to the project folder, forward slashes. */
	file: string;
	kind: EventKind;
	/** For answers: 1 right, 0.5 partly, 0 wrong. */
	ok?: number;
}

/** 0 new to you, 1 seen it, 2 getting there, 3 know it well. */
export type Level = 0 | 1 | 2 | 3;
export const LEVEL_LABEL = ['New to you', 'Seen it', 'Getting there', 'Know it well'];
export const LEVEL_WORD = ['new to you', 'seen it', 'getting there', 'know it well'];

const DAY = 86_400_000;
/** Knowledge fades: an event counts half after this many days. */
const HALF_LIFE_DAYS = 45;
const FILE_CAP = 8;

function weight(e: FamEvent, now: number): number {
	const base = e.kind === 'tour' || e.kind === 'trace' ? 1
		: e.kind === 'wrote' ? 4
			: 0.5 + 2.5 * (e.ok ?? 0); // an answer: trying counts a little, being right counts most
	return base * Math.pow(0.5, Math.max(0, now - e.t) / DAY / HALF_LIFE_DAYS);
}

export interface FileScore { points: number; level: Level; shown: boolean }

/** A file's score. Looking alone (tours, traces) never gets past "seen it" plus a little: green needs something shown. */
export function fileScore(events: FamEvent[], now: number): FileScore {
	let looked = 0;
	let shownPoints = 0;
	for (const e of events) {
		if (e.kind === 'tour' || e.kind === 'trace') {
			looked += weight(e, now);
		} else {
			shownPoints += weight(e, now);
		}
	}
	// Looking alone tops out below "getting there": that needs an answer or code written
	const points = Math.min(FILE_CAP, Math.min(looked, 2) + shownPoints);
	const shown = shownPoints >= 1.5;
	const level: Level = points >= 6 && shown ? 3 : points >= 2.5 ? 2 : points >= 0.6 ? 1 : 0;
	return { points, level, shown };
}

export interface AreaScore {
	level: Level;
	/** 0 to 1: how much of the area is known. */
	fraction: number;
	why: string[];
	lastVisit?: number;
}

function ago(t: number, now: number): string {
	const days = Math.floor((now - t) / DAY);
	return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 14 ? `${days} days ago` : days < 60 ? `${Math.floor(days / 7)} weeks ago` : `${Math.floor(days / 30)} months ago`;
}

/** An area's color, and the reasons for it in plain words. An area counts its best-known files, so one big folder isn't red forever. */
export function areaScore(files: string[], events: FamEvent[], now: number): AreaScore {
	const mine = new Set(files);
	const here = events.filter(e => mine.has(e.file));
	const byFile = new Map<string, FamEvent[]>();
	for (const e of here) {
		byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
	}
	const scores = [...byFile.values()].map(es => fileScore(es, now));
	// Knowing an area means knowing a fair share of it: 4 files of a small folder, more of a big one
	const need = Math.max(1, Math.min(files.length, Math.max(4, Math.ceil(files.length * 0.25))));
	const fraction = Math.min(1, scores.map(s => s.points).sort((a, b) => b - a).slice(0, need).reduce((a, b) => a + b, 0) / (FILE_CAP * need) * 1.25);
	const shown = scores.some(s => s.shown);
	// Any file seen makes the area "seen it": one walkthrough stop there is a first visit
	const level: Level = fraction >= 0.7 && shown ? 3 : fraction >= 0.3 ? 2 : fraction > 0 && scores.some(x => x.level >= 1) ? 1 : 0;
	// Predictions are checked against a recording; free-text answers only have an AI's read: counted apart
	const predictions = here.filter(e => e.kind === 'predict');
	const right = predictions.filter(e => (e.ok ?? 0) >= 1).length;
	const answers = here.filter(e => e.kind === 'question' || e.kind === 'check');
	const readWell = answers.filter(e => (e.ok ?? 0) >= 1).length;
	const tours = new Set(here.filter(e => e.kind === 'tour' || e.kind === 'trace').map(e => `${Math.floor(e.t / 600_000)}`)).size; // stops within 10 minutes are one tour
	const wrote = here.filter(e => e.kind === 'wrote').length;
	const hunts = here.filter(e => e.kind === 'hunt');
	const lastVisit = here.length ? Math.max(...here.map(e => e.t)) : undefined;
	const why = here.length ? [
		tours ? `${tours} walkthrough${tours > 1 ? 's' : ''} here` : 'No walkthrough here yet',
		...(predictions.length ? [`${right} of ${predictions.length} predictions right`] : []),
		answers.length ? `${answers.length} question${answers.length > 1 ? 's' : ''} answered; an AI read ${readWell} as explained well` : predictions.length ? '' : 'No questions answered here yet',
		wrote ? `${wrote} function${wrote > 1 ? 's' : ''} written yourself` : 'No code written here yet',
		...(hunts.length ? [`${hunts.length} bug${hunts.length > 1 ? 's' : ''} hunted; ${hunts.filter(e => (e.ok ?? 0) >= 1).length} found without hints`] : []),
		`Last visit ${ago(lastVisit!, now)}`,
	].filter(Boolean) : ['You have not been here yet'];
	return { level, fraction, why, lastVisit };
}

// ---- The log ----

/** The project's private .mentor folder (or a folder inside it). Never written through a link; git ignores it. */
export function privateFolder(root: string, ...sub: string[]): string {
	const base = path.join(root, '.mentor');
	const folder = path.join(base, ...sub);
	for (const dir of [base, folder]) {
		if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) {
			throw new Error(`${dir} is a link to somewhere else, so nothing is saved there`);
		}
	}
	fs.mkdirSync(folder, { recursive: true });
	const ignore = path.join(base, '.gitignore');
	if (!fs.existsSync(ignore)) {
		fs.writeFileSync(ignore, '# Code Mentor files stay on this machine unless you choose to share them.\n*\n');
	}
	return folder;
}

const logFile = (root: string) => path.join(root, '.mentor', 'familiarity.jsonl');

/** Writes or appends a file under .mentor, never through a link (a cloned project could plant one). */
export function writePrivate(file: string, text: string, append = false): void {
	if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
		throw new Error(`${file} is a link to somewhere else, so it was not written`);
	}
	// 'wx'-style safety for a new file: O_NOFOLLOW refuses a link created in between
	const flags = (append ? fs.constants.O_APPEND : fs.constants.O_TRUNC) | fs.constants.O_WRONLY | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0);
	const fd = fs.openSync(file, flags, 0o600);
	try {
		fs.writeSync(fd, text);
	} finally {
		fs.closeSync(fd);
	}
}

export function logEvents(root: string, events: Omit<FamEvent, 't'>[], now = Date.now()): void {
	if (!events.length) {
		return;
	}
	try {
		privateFolder(root);
		writePrivate(logFile(root), events.map(e => JSON.stringify({ t: now, ...e })).join('\n') + '\n', true);
	} catch {
		// the map is a nicety: a read-only project just doesn't get colors
	}
}

/** Everything the person has shown in this project: the log, plus the predictions in their saved replay sessions. */
export function loadEvents(root: string): FamEvent[] {
	const events: FamEvent[] = [];
	try {
		for (const line of fs.readFileSync(logFile(root), 'utf8').split('\n')) {
			try {
				const e = JSON.parse(line);
				if (typeof e?.t === 'number' && typeof e.file === 'string' && typeof e.kind === 'string') {
					events.push(e);
				}
			} catch {
				// a half-written line
			}
		}
	} catch {
		// no log yet
	}
	for (const { record } of loadRecords(root)) {
		const t = Date.parse(record.startedAt);
		for (const a of record.answers ?? []) {
			if (!a.skipped && Number.isFinite(t)) {
				events.push({ t, file: a.file.split(path.sep).join('/'), kind: 'predict', ok: a.correct ? 1 : 0 });
			}
		}
	}
	return events;
}

// ---- The map: areas, and which area uses which ----

export interface Area { id: string; name: string; files: string[] }

const title = (folder: string) => folder.replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase());

/**
 * Sorts files into areas by folder. A wrapper folder that holds everything (src/, app/, lib/) is looked
 * through, so the areas are the folders a person would name: auth, billing, routes.
 */
export function areasOf(files: string[], rootName = 'Top level'): Area[] {
	let prefix = '';
	for (; ;) {
		const tops = new Set(files.filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split('/')[0]));
		const inside = files.filter(f => f.startsWith(prefix) && f.slice(prefix.length).includes('/'));
		// One folder holding (nearly) everything is a wrapper, not an area
		const only = [...tops].find(t => inside.filter(f => f.slice(prefix.length).startsWith(t + '/')).length >= files.length * 0.8);
		if (only && files.some(f => f.slice(prefix.length + only.length + 1).includes('/'))) {
			prefix += only + '/';
		} else {
			break;
		}
	}
	const groups = new Map<string, string[]>();
	for (const f of files) {
		const rest = f.startsWith(prefix) ? f.slice(prefix.length) : f;
		const top = f.startsWith(prefix) && rest.includes('/') ? rest.split('/')[0] : '';
		groups.set(top, [...(groups.get(top) ?? []), f]);
	}
	const all = [...groups.entries()].map(([folder, list]) => ({
		id: folder ? prefix + folder : '.',
		name: folder ? title(folder) : rootName,
		files: list.sort(),
	})).sort((a, b) => b.files.length - a.files.length);
	// A map with more than 14 boxes is unreadable: the smallest folders share one, and nothing goes missing
	if (all.length <= 14) {
		return all;
	}
	const rest = all.slice(13);
	return [...all.slice(0, 13), { id: '*other', name: `Other (${rest.length} folders)`, files: rest.flatMap(a => a.files).sort() }];
}

/** What a file imports, as written: './session', 'billing.checkout', '../auth/login'. */
export function importsOf(text: string, file: string): string[] {
	const found: string[] = [];
	const head = text.slice(0, 20_000);
	if (/\.py$/.test(file)) {
		for (const m of head.matchAll(/^\s*(?:from\s+(?<from>[.\w]+)\s+import\s+(?<names>[\w, ]+)|import\s+(?<mods>[\w., ]+))/gm)) {
			if (m.groups!.from) {
				found.push(m.groups!.from);
				// "from . import x" and "from pkg import module" name modules too
				for (const n of m.groups!.names.split(',')) {
					found.push(`${m.groups!.from}${m.groups!.from.endsWith('.') ? '' : '.'}${n.trim().split(' ')[0]}`);
				}
			} else {
				found.push(...m.groups!.mods.split(',').map(s => s.trim().split(' ')[0]));
			}
		}
	} else {
		for (const m of head.matchAll(/(?:\bfrom\s+|\brequire\(\s*|\bimport\(\s*|^\s*import\s+)["'](?<spec>[^"'\n]+)["']/gm)) {
			found.push(m.groups!.spec);
		}
		for (const m of head.matchAll(/^\s*(?:use|mod)\s+(?:crate::)?(?<spec>[\w:]+)/gm)) {
			found.push(m.groups!.spec.replace(/::/g, '/'));
		}
	}
	return [...new Set(found.filter(Boolean))];
}

/** The project file an import means, if it is one of ours. */
export function resolveImport(spec: string, from: string, files: Set<string>): string | undefined {
	const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
	const exts = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.rs', '.rb', '.java', '/index.ts', '/index.tsx', '/index.js', '/__init__.py', '/mod.rs'];
	const tryPath = (p: string) => {
		const clean = path.posix.normalize(p).replace(/^\.\//, '').replace(/\.(js|mjs)$/, '');
		return exts.map(e => clean + e).find(c => files.has(c)) ?? (files.has(path.posix.normalize(p)) ? path.posix.normalize(p) : undefined);
	};
	if (/\.py$/.test(from)) {
		const dots = /^\.+/.exec(spec)?.[0].length ?? 0;
		const parts = spec.slice(dots).split('.').filter(Boolean).join('/');
		if (dots) {
			let base = dir;
			for (let i = 1; i < dots; i++) {
				base = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : '';
			}
			return tryPath(parts ? (base ? `${base}/${parts}` : parts) : base);
		}
		// Absolute: from the project root, from a source root, or beside the importing file
		const hit = tryPath(parts) ?? (dir ? tryPath(`${dir}/${parts}`) : undefined);
		if (hit) {
			return hit;
		}
		return [...files].find(f => f.endsWith(`/${parts}.py`) || f.endsWith(`/${parts}/__init__.py`));
	}
	if (spec.startsWith('.')) {
		return tryPath(dir ? `${dir}/${spec}` : spec);
	}
	if (spec.startsWith('@/') || spec.startsWith('~/')) {
		return tryPath(spec.slice(2)) ?? tryPath(`src/${spec.slice(2)}`);
	}
	return tryPath(spec) ?? tryPath(`src/${spec}`);
}

export interface Edge { from: string; to: string; count: number }

/** Which area uses which, from the imports between their files. */
export function edgesOf(areas: Area[], imports: Map<string, string[]>): Edge[] {
	const areaOf = new Map<string, string>();
	areas.forEach(a => a.files.forEach(f => areaOf.set(f, a.id)));
	const files = new Set(areaOf.keys());
	const counts = new Map<string, number>();
	for (const [file, specs] of imports) {
		const from = areaOf.get(file);
		for (const spec of specs) {
			const target = resolveImport(spec, file, files);
			const to = target && areaOf.get(target);
			if (from && to && from !== to) {
				counts.set(`${from}\u0000${to}`, (counts.get(`${from}\u0000${to}`) ?? 0) + 1);
			}
		}
	}
	return [...counts.entries()].map(([key, count]) => ({ from: key.split('\u0000')[0], to: key.split('\u0000')[1], count }));
}

export interface Placed { id: string; x: number; y: number }

/**
 * Lays the areas out left to right in the order code flows: areas nothing else uses (entry points) on the
 * left, what they use to their right. The same input always gives the same picture. Positions are 0 to 1.
 */
export function layout(areas: Area[], edges: Edge[]): Placed[] {
	const ids = areas.map(a => a.id);
	const out = new Map<string, string[]>(ids.map(id => [id, []]));
	const indeg = new Map<string, number>(ids.map(id => [id, 0]));
	for (const e of edges) {
		if (out.has(e.from) && indeg.has(e.to)) {
			out.get(e.from)!.push(e.to);
			indeg.set(e.to, indeg.get(e.to)! + 1);
		}
	}
	// Columns: the longest path to each area from an entry point, ignoring edges that would loop back
	const rank = new Map<string, number>();
	const visit = (id: string, depth: number, seen: Set<string>) => {
		if (seen.has(id) || depth > 6) {
			return;
		}
		rank.set(id, Math.max(rank.get(id) ?? 0, depth));
		seen.add(id);
		for (const next of out.get(id)!) {
			visit(next, depth + 1, seen);
		}
		seen.delete(id);
	};
	const connected = ids.filter(id => out.get(id)!.length || indeg.get(id)! > 0);
	const starts = connected.filter(id => indeg.get(id) === 0);
	(starts.length ? starts : connected.slice(0, 1)).forEach(id => visit(id, 0, new Set()));
	connected.filter(id => !rank.has(id)).forEach(id => visit(id, 0, new Set()));
	const maxRank = Math.max(0, ...rank.values());
	// Areas with no imports either way sit in a row along the bottom
	const loose = ids.filter(id => !rank.has(id));
	const columns: string[][] = Array.from({ length: maxRank + 1 }, () => []);
	ids.filter(id => rank.has(id)).forEach(id => columns[rank.get(id)!].push(id));
	const placed: Placed[] = [];
	const height = loose.length && connected.length ? 0.74 : 1;
	columns.forEach((col, c) => col.forEach((id, r) => placed.push({
		id,
		x: columns.length === 1 ? 0.5 : 0.08 + 0.84 * c / (columns.length - 1),
		// Neighbouring columns are offset so edges don't run through boxes
		y: height * (r + 0.5 + (c % 2 ? 0.18 : -0.18) * (col.length === 1 ? 1 : 0.4)) / col.length,
	})));
	loose.forEach((id, i) => placed.push({
		id,
		x: loose.length === 1 ? 0.5 : 0.08 + 0.84 * (i % 5) / Math.max(1, Math.min(loose.length, 5) - 1),
		y: connected.length ? 0.9 : (Math.floor(i / 5) + 0.5) / Math.ceil(loose.length / 5),
	}));
	return placed.map(p => ({ ...p, y: Math.min(0.94, Math.max(0.06, p.y)) }));
}

/** The area worth learning next: the least known, weighted by how much other code leans on it and how big it is. */
export function suggestNext(areas: Area[], edges: Edge[], scores: Map<string, AreaScore>, here?: string): Area | undefined {
	const used = new Map<string, number>();
	edges.forEach(e => used.set(e.to, (used.get(e.to) ?? 0) + e.count));
	const near = new Set(edges.filter(e => e.from === here || e.to === here).flatMap(e => [e.from, e.to]));
	return areas
		.filter(a => (scores.get(a.id)?.level ?? 0) < 2 && a.files.length > 0)
		.map(a => ({ a, value: (1 - (scores.get(a.id)?.fraction ?? 0)) * (1 + Math.log2(1 + a.files.length) + (used.get(a.id) ?? 0) * 0.5 + (near.has(a.id) ? 2 : 0)) }))
		.sort((x, y) => y.value - x.value || x.a.id.localeCompare(y.a.id))[0]?.a;
}

/** Areas whose color changed lately, for the map's "Recent" list. */
export function recentChanges(areas: Area[], events: FamEvent[], now: number, days = 14): string[] {
	const before = now - days * DAY;
	const out: string[] = [];
	for (const a of areas) {
		const then = areaScore(a.files, events.filter(e => e.t <= before), before).level;
		const current = areaScore(a.files, events, now).level;
		const cooled = areaScore(a.files, events.filter(e => e.t <= before), now).level;
		if (current > then) {
			out.push(`${a.name}: ${LEVEL_WORD[then]} → ${LEVEL_WORD[current]}`);
		} else if (cooled < then && current <= cooled) {
			out.push(`${a.name}: cooled from ${LEVEL_WORD[then]} to ${LEVEL_WORD[current]} (not visited lately)`);
		}
	}
	return out.slice(0, 6);
}

/** What Ask is told about how well the person knows the file they have open. */
export function chatNote(areaName: string | undefined, level: Level | undefined): string {
	if (areaName === undefined || level === undefined) {
		return '';
	}
	return [
		`The file they have open is in the "${areaName}" area, which is ${LEVEL_WORD[level]} for them (from what they have answered and toured, not from opening files).`,
		level === 0 ? 'Go step by step, define terms, and explain before you ask anything.'
			: level === 1 ? 'They have seen it once: explain, then check one thing they have already seen.'
				: level === 2 ? 'They are getting there: keep explanations short and ask them first about the parts they have seen.'
					: 'They know it well: answer briefly, skip the basics, and question assumptions.',
	].join(' ');
}
