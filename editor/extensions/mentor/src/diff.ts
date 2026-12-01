/*---------------------------------------------------------------------------------------------
 *  Changes: reading a git diff into hunks, asking Claude to sort them by intent, and turning its
 *  groups into the stops of a change tour or the questions of an understanding check.
 *  Pure: no vscode, no git. Unit tested.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'crypto';
import { DIAGRAM_SHAPE, diagramFrom } from './diagram';
import { DIAGRAM_ON_A_STOP, Reasoning, Stop, Verdict, VERDICT_LABEL, Walkthrough, jsonIn, parseReasoning } from './walk';

export interface Hunk {
	/** 1-based, in the order of the diff. */
	id: number;
	file: string;
	/** Where the hunk sits in the file as it is now. */
	start: number;
	end: number;
	/** Runs of added or changed lines, in the file as it is now. */
	added: [number, number][];
	removed: number;
	/** The hunk's text, with + and - markers. */
	text: string;
	newFile?: boolean;
}

const SKIP = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|.*\.min\.(js|css)|.*\.(png|jpe?g|gif|ico|pdf|zip|woff2?|ttf|lockb?))$/i;
/** Files that usually hold secrets: never read into a change, so never sent to an AI. */
const SECRET_FILE = /(^|\/)(\.env(\..*)?|\.envrc|\.npmrc|\.pypirc|\.netrc|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.\w+)?|secrets?(\.\w+)?|.*\.secret(s)?(\.\w+)?)$/i;

export function isSecretFile(file: string): boolean {
	return SECRET_FILE.test(file);
}

/** Reads `git diff` output. Binary files, lock files and deleted files are left out. */
export function parseDiff(diff: string): Hunk[] {
	const hunks: Hunk[] = [];
	let file: string | undefined;
	let newFile = false;
	let current: { start: number; lines: string[] } | undefined;
	const close = () => {
		if (!file || !current) {
			current = undefined;
			return;
		}
		const added: [number, number][] = [];
		let line = current.start;
		let removed = 0;
		for (const l of current.lines) {
			if (l.startsWith('+')) {
				const last = added[added.length - 1];
				if (last && last[1] === line - 1) {
					last[1] = line;
				} else {
					added.push([line, line]);
				}
				line++;
			} else if (l.startsWith('-')) {
				removed++;
			} else {
				line++;
			}
		}
		const first = added[0]?.[0] ?? current.start;
		const last = added[added.length - 1]?.[1] ?? Math.max(current.start, line - 1);
		hunks.push({ id: hunks.length + 1, file, start: first, end: Math.max(first, last), added, removed, text: current.lines.join('\n'), newFile: newFile || undefined });
		current = undefined;
	};
	for (const line of diff.split('\n')) {
		if (line.startsWith('diff --git ')) {
			close();
			file = undefined;
			newFile = false;
		} else if (line.startsWith('new file mode')) {
			newFile = true;
		} else if (line.startsWith('+++ ')) {
			const name = line.slice(4).trim().replace(/^"|"$/g, '');
			file = name === '/dev/null' || SKIP.test(name) || SECRET_FILE.test(name) ? undefined : name.replace(/^b\//, '');
		} else if (line.startsWith('@@')) {
			close();
			const m = /^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,(?<count>\d+))? @@/.exec(line);
			current = m && file ? { start: Number(m.groups!.start) || 1, lines: [] } : undefined;
		} else if (current && /^[ +-]/.test(line)) {
			current.lines.push(line);
		}
	}
	close();
	return hunks;
}

/** A file git doesn't track yet, as one hunk of added lines. */
export function wholeFileHunk(file: string, content: string, id: number): Hunk | undefined {
	if (SKIP.test(file) || SECRET_FILE.test(file) || content.includes('\u0000')) {
		return undefined;
	}
	const lines = content.replace(/\n$/, '').split('\n').slice(0, 400);
	return { id, file, start: 1, end: lines.length, added: [[1, lines.length]], removed: 0, text: lines.map(l => '+' + l).join('\n'), newFile: true };
}

/** Hides values that look like credentials before a diff is sent anywhere. */
export function redactDiff(text: string): string {
	return text
		.replace(/((?:api[_-]?key|secret|token|passw(?:or)?d|credential|private[_-]?key|auth)\w*["']?\s*[:=]\s*)(["'`])[^"'`\n]{6,}\2/gi, '$1$2<hidden>$2')
		.replace(/\b(sk|pk|ghp|gho|github_pat|glpat|xox[abp]|AKIA|AIza)[-_A-Za-z0-9]{12,}\b/g, '<hidden>')
		.replace(/\b(Bearer|Basic)\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{12,}/g, '$1 <hidden>')
		// user:password inside a URL
		.replace(/(\w+:\/\/[^\s:/@"']+):[^\s@"']+@/g, '$1:<hidden>@')
		// KEY=value and key: value lines, quoted or not, when the name says it is a secret
		.replace(/^([+ -]?\s*(?:export\s+)?[\w.-]*(?:key|secret|token|passw(?:or)?d|pwd|credential|auth|private)[\w.-]*\s*[:=]\s*)(?!["'`]?<hidden>)[^\s#]{4,}/gim, '$1<hidden>')
		.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<hidden private key>');
}

/** The hunks as text for a prompt, each under a heading the model can refer to. Long diffs are cut, and say so. */
export function hunksForPrompt(hunks: Hunk[], maxChars = 48_000): { text: string; sent: number } {
	let out = '';
	let sent = 0;
	for (const h of hunks) {
		const body = redactDiff(h.text.split('\n').slice(0, 120).join('\n'));
		const part = `### H${h.id} ${h.file} lines ${h.start}-${h.end}${h.newFile ? ' (new file)' : ''}\n${body}\n\n`;
		if (out.length + part.length > maxChars && sent > 0) {
			break;
		}
		out += part;
		sent++;
	}
	return { text: out, sent };
}

const REASONING_SHAPE = '"why": "why this change was made, 1 to 3 plain sentences", "options": [{"name": "the approach taken", "chosen": true}, {"name": "another approach", "note": "why not, a few words"}], "practice": "the good-practice point, one sentence", "needed": "was it needed, or could it be simpler? one sentence"';

export function groupPrompt(hunks: string, level: string, fromAgent: boolean, total: number, sent: number, fresh = false): string {
	return [
		`A ${level} developer needs to understand this change before they ship it. Sort it into a few groups by intent, in the order that makes the story easiest to follow, not file by file.`,
		fromAgent
			? 'You wrote these changes earlier in this conversation. Explain each from what was decided there: the design choices agreed with the developer, the plan, and the alternatives discussed or turned down. If a hunk is not yours or the conversation does not say why, set "unknown": true on its group instead of guessing.'
			: 'You did not write these changes and nobody recorded why they were made. Give your best reading of why, and write it as a reading ("This looks like...").',
		sent < total ? `Only the first ${sent} of ${total} changed places are shown.` : '',
		'You may read the surrounding files to understand them.',
		'Reply with only one JSON object. No prose before or after it, no code fence.',
		`Shape: {"title": "what the whole change does, at most 8 words", "groups": [{"title": "at most 6 words", "hunks": [1, 3], "text": "what this group does, 1 or 2 sentences", ${REASONING_SHAPE}, "question": {"text": "a question to answer before reading why", "covers": "what a good answer says"}}]}`,
		'Rules: 1 to 6 groups. Every hunk number appears in exactly one group. 2 or 3 options at most, one of them chosen. "question" is optional, on at most half the groups.',
		// Explain the new, ask about the known (the Product doc's approach)
		fresh
			? 'This code is new to them: no "question" on the first group; at most one question in all, on a later group, about something an earlier group showed.'
			: 'They have worked in this code before: a question before the reasoning is right on groups they can reason about.',
		`${DIAGRAM_ON_A_STOP.replace('at most one stop', 'at most one group').replace('from that stop', 'from that group')} For a change, it often helps to show how data moves now, with the step where it differs from before saying so.`,
		'', hunks,
	].filter(l => l !== '').join('\n');
}

export function whyPrompt(hunk: string, fromAgent: boolean): string {
	return [
		fromAgent
			? 'You wrote this change earlier in this conversation. Explain it from what was decided there: the design choice, the plan, and the alternatives discussed. If it is not yours or the conversation does not say why, reply {"unknown": true}.'
			: 'Nobody recorded why this change was made. Read the surrounding code and give your best reading of why, written as a reading ("This looks like...").',
		'Reply with only one JSON object. No prose before or after it, no code fence.',
		`Shape: {"title": "at most 6 words", "text": "what the change does, 1 or 2 sentences", ${REASONING_SHAPE}}`,
		'', hunk,
	].join('\n');
}

export function checkPrompt(hunks: string, level: string, total: number, sent: number): string {
	return [
		`A ${level} developer is about to open a pull request with this change. Write questions that show whether they understand it, for them to answer in their own words.`,
		sent < total ? `Only the first ${sent} of ${total} changed places are shown.` : '',
		'You may read the surrounding files.',
		'Reply with only one JSON object. No prose before or after it, no code fence.',
		'Shape: {"title": "what the change does, at most 8 words", "questions": [{"hunk": 2, "line": 14, "text": "the question", "covers": "what a good answer says, one sentence"}]}',
		`Optional on at most one question: "diagram", a stepped picture shaped ${DIAGRAM_SHAPE}, of how data moves through the changed code. The person guesses where each arrow goes before it is drawn, so make each arrow a move worth predicting, and keep the step texts from answering the questions.`,
		'Rules: 3 to 5 questions (fewer if the change is tiny, at least 1). Each is about one specific place: "hunk" is its number and "line" a changed line in it. Ask why a choice was made, what would break if a line moved or went away, what calls it, or how it was tested. No questions a generic answer fits, none answerable by reading one line aloud, and none about style.',
		'', hunks,
	].filter(l => l !== '').join('\n');
}

/** Turns Claude's groups into the stops of a change tour: one stop per changed place, grouped. Unknown hunks get a group of their own. */
export function changeTour(reply: string, hunks: Hunk[], source: 'agent' | 'guess'): Walkthrough | undefined {
	const data = jsonIn(reply) as any;
	if (!data || !Array.isArray(data.groups)) {
		return undefined;
	}
	const byId = new Map(hunks.map(h => [h.id, h]));
	const used = new Set<number>();
	const stops: Stop[] = [];
	let group = 0;
	let anyKnown = false;
	const str = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
	for (const g of data.groups.slice(0, 8)) {
		const ids = [...new Set<number>((Array.isArray(g?.hunks) ? g.hunks : []).map(Number))];
		const mine = ids.map(n => byId.get(n)).filter((h): h is Hunk => !!h && !used.has(h.id));
		if (!mine.length) {
			continue;
		}
		const reasoning: Reasoning | undefined = g.unknown === true ? undefined : parseReasoning(g);
		anyKnown = anyKnown || !!reasoning;
		const title = str(g.title, 90) || `Group ${group + 1}`;
		mine.forEach((h, i) => {
			used.add(h.id);
			stops.push({
				file: h.file, start: h.start, end: Math.min(h.end, h.start + 39), title, groupTitle: title, group,
				text: str(g.text, 600) || title,
				reasoning,
				source: reasoning ? source : undefined,
				diagram: i === 0 ? diagramFrom(g.diagram, randomUUID()) : undefined,
				question: i === 0 && typeof g.question?.text === 'string' && str(g.question.text, 300) ? { text: str(g.question.text, 300), covers: str(g.question.covers, 400) || undefined } : undefined,
				added: h.added,
			});
		});
		group++;
	}
	const rest = hunks.filter(h => !used.has(h.id));
	rest.forEach(h => stops.push({ file: h.file, start: h.start, end: Math.min(h.end, h.start + 39), title: 'Other changes', groupTitle: 'Other changes', group, text: 'Claude did not sort this change into a group.', added: h.added }));
	// "agent" only when the session that wrote it actually explained something
	return stops.length ? { kind: 'change', title: str(data.title, 90) || 'What changed', stops, source: source === 'agent' && anyKnown ? 'agent' : 'guess' } : undefined;
}

/** One changed place explained: a single stop with its reasoning card. Undefined when the writing session says it isn't its change. */
export function whyStop(reply: string, hunk: Hunk): Stop | undefined {
	const data = jsonIn(reply) as any;
	const reasoning = data?.unknown === true ? undefined : parseReasoning(data);
	if (!reasoning) {
		return undefined;
	}
	const str = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
	return { file: hunk.file, start: hunk.start, end: Math.min(hunk.end, hunk.start + 39), title: str(data.title, 90) || 'Why this change', text: str(data.text, 600) || reasoning.why, reasoning, added: hunk.added };
}

/** The questions of an understanding check, each pinned to a changed line. */
export function checkStops(reply: string, hunks: Hunk[]): Walkthrough | undefined {
	const data = jsonIn(reply) as any;
	if (!data || !Array.isArray(data.questions)) {
		return undefined;
	}
	const byId = new Map(hunks.map(h => [h.id, h]));
	const stops: Stop[] = [];
	for (const q of data.questions.slice(0, 5)) {
		const h = byId.get(Number(q?.hunk));
		const question = typeof q?.text === 'string' ? q.text.trim().slice(0, 300) : '';
		if (!h || !question) {
			continue;
		}
		const line = Number(q.line) >= h.start && Number(q.line) <= h.end ? Number(q.line) : h.start;
		const run = h.added.find(([a, b]) => line >= a && line <= b) ?? [line, line];
		// The lines the question is about: around its line, inside the changed run (a new file is one long run)
		const start = Math.max(run[0], line - 2);
		stops.push({
			file: h.file, start, end: Math.min(run[1], Math.max(line, start) + 4),
			title: question, text: '', added: h.added,
			question: { text: question, covers: typeof q.covers === 'string' ? q.covers.trim().slice(0, 400) : undefined },
			diagram: diagramFrom(q.diagram, randomUUID()),
		});
	}
	const title = typeof data.title === 'string' ? data.title.trim().slice(0, 90) : '';
	return stops.length ? { kind: 'check', title: title || 'Your change', stops } : undefined;
}

/** A record of who wrote what: one line per file an agent session changed. */
export interface AgentWrite { file: string; session: string; time: number; /** The text it wrote, when known (an approved write). */ text?: string }

/**
 * Which session wrote a changed place, if we can tell: the latest write to that file, and when the written
 * text is known, only if the hunk's added lines are among it. Otherwise the reasoning is a best guess.
 */
export function writerOf(hunk: Hunk, writes: AgentWrite[], norm: (file: string) => string = f => f): string | undefined {
	const added = hunk.text.split('\n').filter(l => l.startsWith('+')).map(l => l.slice(1).trim()).filter(l => l.length > 3);
	const candidates = writes.filter(w => norm(w.file) === norm(hunk.file)).sort((a, b) => b.time - a.time);
	for (const w of candidates) {
		if (w.text === undefined) {
			return w.session; // from the edit hook: it knows the file, not the text
		}
		const written = new Set(w.text.split('\n').map(l => l.trim()));
		// Most of the hunk, or two of its lines: git merges a small write with an earlier change next to it into one hunk
		const mine = added.filter(l => written.has(l)).length;
		if (added.length && (mine >= Math.ceil(added.length / 2) || mine >= 2)) {
			return w.session;
		}
	}
	return undefined;
}

// ---- The reviewer note ----

export interface CheckAnswer {
	question: string;
	file: string;
	line: number;
	/** The person's words, exactly as typed. */
	answer: string;
	/** An AI's read of the answer. Not a grade. */
	read?: { verdict: Verdict; why: string };
	/** They asked for a tour of this part before answering. */
	neededTour?: boolean;
	skipped?: boolean;
	/** This question's diagram: opened before answering, moves guessed right of those tried, and moves seen without a guess. */
	guesses?: { right: number; tried: number; seen: number; beforeAnswer: boolean };
	/** Characters of the answer pasted or dropped into the box rather than typed, as the editor saw it. */
	pasted?: number;
}

/** Most of an answer (at least 20 characters, and at least half of it) arrived by paste, not typing. */
export function mostlyPasted(answer: string, pasted = 0): boolean {
	return pasted >= 20 && pasted >= answer.length * 0.5;
}

/** How an answer got into the box, when some of it was pasted: a fact for the reviewer, not a verdict. */
function pasteLine(a: CheckAnswer): string {
	if (!a.pasted || a.pasted < 20) {
		return '';
	}
	return ` **${mostlyPasted(a.answer, a.pasted) ? 'Mostly pasted in' : 'Partly pasted in'}** (${a.pasted} of its ${a.answer.length} characters arrived by paste; noted by the editor, not AI).`;
}

export interface CheckRecord {
	kind: 'check';
	title: string;
	startedAt: string;
	author?: string;
	branch?: string;
	commit?: string;
	files: string[];
	answers: CheckAnswer[];
	/** Editor AI (chat, suggestions) was paused while answering. */
	aiPaused: boolean;
	/** Closed before the last question. */
	endedEarly?: boolean;
	/** Walkthroughs of these files earlier the same day. */
	touredBefore?: boolean;
}

const weakness = (a: CheckAnswer) => a.skipped ? 4 : a.read?.verdict === 'missed' ? 3 : a.neededTour || mostlyPasted(a.answer, a.pasted) ? 2 : a.read?.verdict === 'partly' ? 1 : 0;

/** What the person did with a question's diagram, said plainly: seeing it first can help answer. */
function diagramLine(g: NonNullable<CheckAnswer['guesses']>): string {
	const parts = [
		g.beforeAnswer ? 'Opened the diagram before answering.' : 'Opened the diagram after answering.',
		g.tried ? `Guessed ${g.right} of ${g.tried} moves before seeing them.` : '',
		g.seen ? `Saw ${g.seen} move${g.seen === 1 ? '' : 's'} without guessing.` : '',
	];
	return `${parts.filter(Boolean).join(' ')} (Checked by the editor, not AI.)`;
}

/** The Markdown a reviewer sees on the pull request: the person's own words, weak spots first. */
export function reviewerNote(r: CheckRecord): string {
	const answered = r.answers.filter(a => !a.skipped);
	const well = answered.filter(a => a.read?.verdict === 'well' && !a.neededTour && !mostlyPasted(a.answer, a.pasted)).length;
	const sorted = [...r.answers].sort((a, b) => weakness(b) - weakness(a));
	const weakest = sorted[0] && weakness(sorted[0]) > 0 ? sorted[0] : undefined;
	const quote = (s: string) => s.split('\n').map(l => `> ${l}`).join('\n');
	const how = (a: CheckAnswer) => a.skipped ? '**Skipped**'
		: `${a.neededTour ? '**Needed a tour, then answered.** ' : ''}${a.read ? `AI's read: **${VERDICT_LABEL[a.read.verdict]}**${a.read.why ? ` (${a.read.why})` : ''}` : 'No AI read (AI was off or failed)'}${pasteLine(a)}${a.guesses ? ` ${diagramLine(a.guesses)}` : ''}`;
	return [
		`### Understanding check: ${r.title}`,
		'',
		`${r.author ? `${r.author} answered` : 'Answered'} ${answered.length} of ${r.answers.length} questions about this change in their own words${r.answers.some(a => a.read) ? `; an AI read ${well} of them as explained well without help` : ''}.`,
		...(r.endedEarly ? ['**The check was ended before the last question.**'] : []),
		...(r.touredBefore ? ['Before the check, the author took a walkthrough of some of these files the same day.'] : []),
		weakest ? `**Start your review at \`${weakest.file}\` line ${weakest.line}:** ${weakest.skipped ? 'this question was skipped' : weakest.neededTour ? 'the author needed a tour to explain this part' : mostlyPasted(weakest.answer, weakest.pasted) && weakest.read?.verdict !== 'missed' ? 'this answer was mostly pasted in' : 'this answer was the weakest'}.` : '',
		'',
		...sorted.flatMap((a, i) => [
			`**${i + 1}. ${a.question}** (\`${a.file}\` line ${a.line})`,
			a.skipped ? '' : quote(a.answer),
			'',
			how(a),
			'',
		]),
		`_Made with Code Mentor's understanding check. The answers are the author's own words; the "AI's read" lines are an AI's opinion of them, not a grade.${r.aiPaused ? ' Code Mentor\'s own chat was paused while they answered; it cannot see other tools.' : ''}_`,
	].filter((l, i, all) => !(l === '' && all[i - 1] === '')).join('\n');
}
