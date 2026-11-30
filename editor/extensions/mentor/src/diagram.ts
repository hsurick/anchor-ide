/*---------------------------------------------------------------------------------------------
 *  Stepped diagrams: Claude describes boxes, arrows and steps in a ```diagram block, and the editor draws them.
 *  Claude never writes the drawing itself (no HTML or SVG from the model): it sends data, checked here, and the
 *  layout is worked out here too, so the chat card and the bigger view draw the same thing. No vscode here.
 *--------------------------------------------------------------------------------------------*/

import type { Step } from './trace';

export type DiagramKind = 'flow' | 'memory' | 'sequence';

interface DiagramNode { id: string; label: string; lane?: 'stack' | 'heap'; /** Where this box lives in the code: clicking the box opens it. */ code?: DiagramCode }
interface DiagramArrow { from: string; to: string; label?: string }
export interface DiagramCode { file: string; start: number; end: number; anchor?: string }

interface DiagramStep {
	text: string;
	/** Boxes this step is about. */
	focus: string[];
	/** Something moving or calling, drawn as this step's arrow. */
	arrow?: DiagramArrow;
	/** Values boxes hold from this step on: "total": "3.5". */
	set: Record<string, string>;
	/** Boxes that go away at this step (a call returns, a variable goes out of scope). */
	drop: string[];
	/** The lines this step is about, highlighted in the editor. */
	code?: DiagramCode;
	/** Recorded runs only (never read from Claude): more arrows drawn at this step, as when two names swap objects. */
	more?: DiagramArrow[];
	/** Recorded runs only: variables that stop pointing at anything here (given a plain value). */
	unlink?: string[];
}

export interface Diagram {
	id: string;
	title: string;
	kind: DiagramKind;
	nodes: DiagramNode[];
	/** Connections that are always there. */
	edges: DiagramArrow[];
	steps: DiagramStep[];
	/** Set only by the editor, never from Claude: the values came from this recorded test run. */
	recorded?: string;
}

/** The JSON Claude writes for a diagram. */
export const DIAGRAM_SHAPE = '{"title": "at most 6 words", "kind": "flow" | "memory" | "sequence", "nodes": [{"id": "short-id", "label": "at most 4 words", "lane": "stack" | "heap" (memory only), "code": {"file", "start", "end", "anchor"} (optional: where this box lives)}], "edges": [{"from": "id", "to": "id", "label": "optional, 1 to 3 words"}], "steps": [{"text": "one or two plain sentences", "focus": ["ids this step is about"], "arrow": {"from": "id", "to": "id", "label": "what moves, 1 to 3 words"}, "set": {"id": "the value it holds now"}, "drop": ["ids that go away now"], "code": {"file": "path relative to the working folder", "start": 12, "end": 15, "anchor": "the exact text of line start, copied from the file"}}]}';

const KIND_GUIDE = '"flow": parts of a program or system and how data or a request moves between them. "memory": variables (lane "stack") and the objects they point to (lane "heap"); an arrow from a variable to an object is a reference; "set" shows values changing; boxes appear on the first step that mentions them. "sequence": who calls whom, in order, one arrow per step.';
const SIZE_GUIDE = '3 to 8 steps and at most 10 boxes. Every step has "text"; the rest is optional. Labels are short (at most 4 words; arrow labels 1 to 3). Values in a memory diagram are an example you chose, so pick small, realistic ones.';

/** What the show_diagram tool tells Claude about itself. */
export const DIAGRAM_TOOL_DESCRIPTION = [
	'Shows the person a stepped diagram in the chat: boxes and arrows they click through step by step, each step with a sentence, the boxes it is about outlined and its arrow drawn as it happens.',
	'Use it whenever a picture explains better than words: how data, a request or memory moves through their code, who calls whom, and general ideas too (how the stack and heap work, how a hash map finds a key, what happens in an HTTP request, how recursion unwinds).',
	KIND_GUIDE,
	SIZE_GUIDE,
	'About their code: put "code" on most steps (and on boxes that are a function or file), reading the file first so the lines are right; the editor highlights them as the person steps. About a general idea: leave "code" out.',
].join(' ');

const CODE_SCHEMA = { type: 'object', description: 'Lines in the project, read from the file', properties: { file: { type: 'string', description: 'Path relative to the working folder' }, start: { type: 'integer', minimum: 1 }, end: { type: 'integer', minimum: 1 }, anchor: { type: 'string', description: 'The exact text of line start, copied from the file' } }, required: ['file', 'start'] };
const ARROW_SCHEMA = { type: 'object', properties: { from: { type: 'string', description: 'A node id' }, to: { type: 'string', description: 'A node id' }, label: { type: 'string', description: '1 to 3 words: what moves' } }, required: ['from', 'to'] };

/** The tool's input, as JSON Schema: the same shape as a ```diagram block. */
export const DIAGRAM_TOOL_SCHEMA = {
	type: 'object',
	properties: {
		title: { type: 'string', description: 'At most 6 words' },
		kind: { type: 'string', enum: ['flow', 'memory', 'sequence'] },
		nodes: { type: 'array', maxItems: 12, items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string', description: 'At most 4 words' }, lane: { type: 'string', enum: ['stack', 'heap'], description: 'Memory diagrams only' }, code: CODE_SCHEMA }, required: ['id'] } },
		edges: { type: 'array', description: 'Connections that are always there', items: ARROW_SCHEMA },
		steps: {
			type: 'array', minItems: 1, maxItems: 12, items: {
				type: 'object', properties: {
					text: { type: 'string', description: 'One or two plain sentences' },
					focus: { type: 'array', items: { type: 'string' }, description: 'Node ids this step is about' },
					arrow: { ...ARROW_SCHEMA, description: 'What moves or calls at this step' },
					set: { type: 'object', additionalProperties: { type: 'string' }, description: 'Node id to the value it holds from now on' },
					drop: { type: 'array', items: { type: 'string' }, description: 'Node ids that go away now' },
					code: CODE_SCHEMA,
				}, required: ['text'],
			},
		},
	},
	required: ['title', 'nodes', 'steps'],
};

/** For Ask: how to show a diagram, so the editor can draw it. */
export const CHAT_DIAGRAM_RULE = [
	'Diagrams: you have a show_diagram tool that draws a stepped diagram in the chat. Use it when the person asks how data, a request or memory moves, what happens step by step, how parts call each other, or for a diagram or picture.',
	'Also use it on your own whenever you explain how something works over time, about their code or in general: memory (the stack and heap, references, copies), a request or event going through layers, a data structure (a hash map finding a key, a linked list), recursion, async code, an algorithm\'s steps. A junior developer understands these far better by stepping through a picture, so draw first and keep your prose to a sentence or two around it; don\'t repeat what it shows. Skip it only for a quick factual answer, or when they ask for words only.',
	'Use a walkthrough instead when they ask to be walked through, toured around, or shown the code itself stop by stop. Never send both in one reply.',
	'If the show_diagram tool is not available, put the same JSON in a fenced block that starts with ```diagram, shaped:',
	DIAGRAM_SHAPE,
	KIND_GUIDE,
	SIZE_GUIDE,
].join('\n');

/** What in a diagram's JSON will be left out or stops it being drawn, in words Claude can fix. */
export function diagramProblems(data: any): string[] {
	if (!data || typeof data !== 'object') {
		return ['The input must be an object.'];
	}
	const problems: string[] = [];
	const nodes: any[] = Array.isArray(data.nodes) ? data.nodes : [];
	const ids = new Set(nodes.flatMap(n => typeof n === 'string' ? [n] : [n?.id, n?.label]).filter(v => typeof v === 'string'));
	if (!nodes.length) {
		problems.push('"nodes" needs at least one box.');
	}
	if (nodes.length > MAX_NODES) {
		problems.push(`Only the first ${MAX_NODES} boxes are drawn.`);
	}
	if (!Array.isArray(data.steps) || !data.steps.some((s: any) => typeof s?.text === 'string' && s.text.trim())) {
		problems.push('"steps" needs at least one step with "text".');
	}
	(Array.isArray(data.steps) ? data.steps : []).forEach((s: any, i: number) => {
		if (!(typeof s?.text === 'string' && s.text.trim())) {
			problems.push(`Step ${i + 1} has no "text".`);
		}
		for (const id of [s?.arrow?.from, s?.arrow?.to, ...(Array.isArray(s?.focus) ? s.focus : []), ...(Array.isArray(s?.drop) ? s.drop : [])]) {
			if (id !== undefined && !ids.has(id) && !(data.kind === 'memory' && s?.set && typeof s.set === 'object' && Object.prototype.hasOwnProperty.call(s.set, String(id)))) {
				problems.push(`Step ${i + 1} names "${String(id).slice(0, 40)}", which isn't a node id.`);
			}
		}
		if (s?.code && !code(s.code)) {
			problems.push(`Step ${i + 1}'s "code" needs a relative "file" inside the project and a "start" line.`);
		}
	});
	return problems.slice(0, 8);
}

const KINDS: DiagramKind[] = ['flow', 'memory', 'sequence'];
const MAX_NODES = 12;
const MAX_STEPS = 12;

function str(v: unknown, max: number): string {
	return typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function int(v: unknown): number {
	const n = typeof v === 'string' ? Number(v) : v;
	return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0;
}

/** The body of the first ```diagram block, even while it is still arriving. */
function diagramBody(reply: string): string | undefined {
	// The closing fence starts a line: JSON strings can't hold a raw newline, so ``` inside one can't end the block
	return /```diagram\s*\n(?<body>[\s\S]*?)\n\s*```/.exec(reply)?.groups?.body;
}

/** A reply without its ```diagram blocks, for the chat, for a summary, and for reading file names out of a plan. */
export function withoutDiagrams(reply: string): string {
	return reply.replace(/```diagram\s*\n[\s\S]*?(\n\s*```|$)/g, '').trim();
}

export function hasDiagram(reply: string): boolean {
	return /```diagram\s*\n/.test(reply);
}

function code(v: any): DiagramCode | undefined {
	const file = str(v?.file, 300).replace(/\\/g, '/').replace(/^\.\//, '');
	const start = int(v?.start ?? v?.line);
	if (!file || !start || file.startsWith('/') || /^[a-z]:/i.test(file) || file.split('/').includes('..')) {
		return undefined;
	}
	return { file, start, end: Math.max(start, Math.min(int(v.end) || start, start + 39)), anchor: str(v.anchor, 300) || undefined };
}

/** Reads and checks a ```diagram block. Anything that doesn't fit is left out; too little left means no diagram. */
export function parseDiagram(reply: string, id: string): Diagram | undefined {
	try {
		return diagramFrom(JSON.parse(diagramBody(reply) ?? ''), id);
	} catch {
		return undefined;
	}
}

/** Checks a diagram's JSON, from a ```diagram block or from a walkthrough stop. */
export function diagramFrom(data: any, id: string): Diagram | undefined {
	if (!data || typeof data !== 'object' || !Array.isArray(data.steps)) {
		return undefined;
	}
	const kind: DiagramKind = KINDS.includes(data.kind) ? data.kind : 'flow';
	const nodes: DiagramNode[] = [];
	const add = (nodeId: string, label: string, lane?: unknown, where?: DiagramCode) => {
		if (nodeId && !nodes.some(n => n.id === nodeId) && nodes.length < MAX_NODES) {
			nodes.push({ id: nodeId, label: label || nodeId, lane: kind === 'memory' && (lane === 'stack' || lane === 'heap') ? lane : undefined, code: where });
		}
	};
	for (const n of Array.isArray(data.nodes) ? data.nodes : []) {
		typeof n === 'string' ? add(str(n, 48), str(n, 48)) : add(str(n?.id, 48), str(n?.label, 48), n?.lane, code(n?.code));
	}
	// Claude sometimes names a box by its label instead of its id
	const ref = (v: unknown): string | undefined => {
		const s = str(v, 48);
		return nodes.find(n => n.id === s)?.id ?? nodes.find(n => n.label.toLowerCase() === s.toLowerCase())?.id;
	};
	const arrow = (v: any): DiagramArrow | undefined => {
		const from = ref(v?.from), to = ref(v?.to);
		return from && to ? { from, to, label: str(v.label, 18) || undefined } : undefined;
	};
	const steps: DiagramStep[] = [];
	for (const s of data.steps.slice(0, MAX_STEPS)) {
		const text = str(s?.text, 400);
		if (!text) {
			continue;
		}
		// No prototype: a box called "constructor" or "toString" is just a name
		const set: Record<string, string> = Object.create(null);
		for (const [key, value] of Object.entries(s.set && typeof s.set === 'object' ? s.set : {}).slice(0, 8)) {
			// In a memory diagram a value can bring its variable into being
			if (kind === 'memory' && !ref(key)) {
				add(str(key, 48), str(key, 48), 'stack');
			}
			const target = ref(key);
			if (target) {
				set[target] = str(typeof value === 'object' && value !== null ? JSON.stringify(value) : value, 60);
			}
		}
		steps.push({
			text,
			focus: (Array.isArray(s.focus) ? s.focus : []).map(ref).filter((f: string | undefined): f is string => !!f),
			arrow: arrow(s.arrow),
			set,
			drop: (Array.isArray(s.drop) ? s.drop : []).map(ref).filter((f: string | undefined): f is string => !!f),
			code: code(s.code),
		});
	}
	if (!nodes.length || !steps.length) {
		return undefined;
	}
	const edges = (Array.isArray(data.edges) ? data.edges : []).slice(0, 24).map(arrow).filter((e: DiagramArrow | undefined): e is DiagramArrow => !!e);
	return { id, title: str(data.title, 60) || 'Diagram', kind, nodes, edges, steps };
}

/** Checks each step's lines against the real files (`snap`: see snapCode in walk.ts). A step whose lines aren't there keeps its words but loses its highlight. */
export function snapDiagram(d: Diagram, snap: (code: DiagramCode) => DiagramCode | undefined): Diagram {
	return { ...d, nodes: d.nodes.map(n => ({ ...n, code: n.code && snap(n.code) })), steps: d.steps.map(s => ({ ...s, code: s.code && snap(s.code) })) };
}

// ---- Layout: positions worked out once, then what each step shows ----

type NodeState = 'hidden' | 'on' | 'focus' | 'new' | 'gone';
type EdgeState = 'base' | 'on' | 'new';
type Point = [number, number];

interface PlacedNode { id: string; x: number; y: number; w: number; h: number; lines: string[]; code?: { file: string; start: number; end: number } }
interface PlacedEdge { from: string; to: string; points: Point[]; head: Point[]; label?: string; lx: number; ly: number; state: EdgeState; /** Label starts at lx instead of centring on it. */ side?: boolean }
interface Frame {
	text: string;
	code?: DiagramCode;
	/** This step's arrow, by box: what a guess is checked against. */
	move?: { from: string; to: string; label?: string };
	nodes: Record<string, { state: NodeState; value?: string[] }>;
	edges: PlacedEdge[];
}

export interface DiagramView {
	id: string;
	title: string;
	kind: DiagramKind;
	recorded?: string;
	width: number;
	height: number;
	/** Column headings (memory) and lifelines (sequence). */
	lanes: { label: string; x: number; y: number; w: number; h: number }[];
	nodes: PlacedNode[];
	frames: Frame[];
}

const CHAR = 6.3; // average width of a character at the card's 11px
const MONO = 6.7;
const LINE = 14;
const PAD = 10;

/** Splits text into lines that fit `width`, at most `max` of them, the last cut with "…". */
export function wrap(text: string, width: number, max: number, char = CHAR): string[] {
	const room = Math.max(4, Math.floor(width / char));
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(' ')) {
		for (let w = word; w;) {
			const piece = w.length > room ? w.slice(0, room) : w;
			w = w.slice(piece.length);
			if (line && (line + ' ' + piece).length > room) {
				lines.push(line);
				line = piece;
			} else {
				line = line ? `${line} ${piece}` : piece;
			}
		}
	}
	if (line) {
		lines.push(line);
	}
	if (lines.length > max) {
		lines.length = max;
		lines[max - 1] = lines[max - 1].slice(0, room - 1).trimEnd() + '…';
	}
	return lines;
}

/** Where a line from the middle of a box toward (tx, ty) leaves the box. */
function border(n: PlacedNode, tx: number, ty: number): Point {
	const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
	const dx = tx - cx, dy = ty - cy;
	const t = Math.min(dx ? (n.w / 2) / Math.abs(dx) : Infinity, dy ? (n.h / 2) / Math.abs(dy) : Infinity);
	return [cx + dx * (isFinite(t) ? t : 0), cy + dy * (isFinite(t) ? t : 0)];
}

function head(from: Point, to: Point): Point[] {
	const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
	const ux = (to[0] - from[0]) / len, uy = (to[1] - from[1]) / len;
	const r = (n: number) => Math.round(n * 10) / 10;
	return [[r(to[0]), r(to[1])], [r(to[0] - ux * 7 - uy * 4), r(to[1] - uy * 7 + ux * 4)], [r(to[0] - ux * 7 + uy * 4), r(to[1] - uy * 7 - ux * 4)]];
}

/**
 * An arrow between two boxes; `bend` moves it sideways, so arrows both ways between two boxes don't overlap.
 * One going straight up or down past other boxes (a reply going back up a flow) goes around them on the right.
 */
function between(a: PlacedNode, b: PlacedNode, bend: number, others: PlacedNode[]): Omit<PlacedEdge, 'label' | 'state' | 'from' | 'to'> {
	const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
	const inTheWay = others.filter(n => n !== a && n !== b && n.x < Math.max(ax, bx) && n.x + n.w > Math.min(ax, bx) && n.y + n.h > Math.min(ay, by) && n.y < Math.max(ay, by));
	if (Math.abs(ax - bx) < 1 && inTheWay.length) {
		// Going down and coming back up take different lanes, with their labels apart
		const up = ay > by;
		const side = Math.max(a.x + a.w, b.x + b.w, ...inTheWay.map(n => n.x + n.w)) + 10 + (up ? 10 : 0);
		const points: Point[] = [[a.x + a.w, ay + (up ? -4 : 4)], [side, ay + (up ? -4 : 4)], [side, by + (up ? 4 : -4)], [b.x + b.w + 1, by + (up ? 4 : -4)]];
		return { points, head: head(points[2], points[3]), lx: side + 4, ly: (ay + by) / 2 + (up ? 12 : -4), side: true };
	}
	const len = Math.hypot(bx - ax, by - ay) || 1;
	const ox = -(by - ay) / len * bend, oy = (bx - ax) / len * bend;
	const start = border({ ...a, x: a.x + ox, y: a.y + oy }, bx + ox, by + oy);
	const endFull = border({ ...b, x: b.x + ox, y: b.y + oy }, ax + ox, ay + oy);
	const r = (n: number) => Math.round(n * 10) / 10;
	return { points: [[r(start[0]), r(start[1])], [r(endFull[0]), r(endFull[1])]], head: head(start, endFull), lx: r((start[0] + endFull[0]) / 2), ly: r((start[1] + endFull[1]) / 2 - 4) };
}

/** Lays a checked diagram out and works out what each step shows. */
export function layoutDiagram(d: Diagram): DiagramView {
	const byId = new Map(d.nodes.map(n => [n.id, n]));
	// Values a box ever shows, to size it once for every step
	const valueLines = new Map<string, number>();
	// Sized for the narrow Ask panel, about 230px of room: the bigger view is there for more
	const W = d.kind === 'sequence' ? 84 : d.kind === 'memory' ? 96 : 120;
	for (const s of d.steps) {
		for (const [id, v] of Object.entries(s.set)) {
			valueLines.set(id, Math.max(valueLines.get(id) ?? 0, wrap(v, W - 12, 2, MONO).length));
		}
	}
	const sized = d.nodes.map(n => {
		const lines = wrap(n.label, W - 12, 2);
		return { id: n.id, x: 0, y: 0, w: W, h: PAD + LINE * (lines.length + (valueLines.get(n.id) ?? 0)) + 6, lines, code: n.code && { file: n.code.file, start: n.code.start, end: n.code.end } };
	});
	const placed = new Map(sized.map(n => [n.id, n]));
	const lanes: DiagramView['lanes'] = [];
	let width: number, height: number;
	// The order boxes come up in: the steps' order, then the rest
	const order: string[] = [];
	const mention = (id?: string) => id && !order.includes(id) && order.push(id);
	for (const s of d.steps) {
		s.focus.forEach(mention);
		mention(s.arrow?.from);
		mention(s.arrow?.to);
		Object.keys(s.set).forEach(mention);
	}
	d.nodes.forEach(n => mention(n.id));
	// A flow keeps the order Claude listed its boxes in: replies going back up don't reorder the column
	if (d.kind === 'flow') {
		order.splice(0, order.length, ...d.nodes.map(n => n.id));
	}
	const all = order.map(id => placed.get(id)!);
	// Memory: what is pointed at lives on the heap, unless Claude said otherwise
	const pointedAt = new Set([...d.edges, ...d.steps.map(s => s.arrow)].filter(Boolean).map(a => a!.to));
	const laneOf = (id: string) => byId.get(id)?.lane ?? (pointedAt.has(id) ? 'heap' : 'stack');

	if (d.kind === 'sequence') {
		// One column per box, arrows top to bottom in step order
		const gap = 6;
		all.forEach((n, i) => { n.x = PAD + i * (W + gap); n.y = PAD; });
		const top = PAD + Math.max(...all.map(n => n.h));
		const rows = d.steps.filter(s => s.arrow).length;
		height = top + 18 + rows * 34 + PAD;
		width = PAD * 2 + all.length * W + (all.length - 1) * gap;
		for (const n of all) {
			lanes.push({ label: '', x: n.x + W / 2, y: top, w: 0, h: height - top - PAD });
		}
	} else if (d.kind === 'memory') {
		// Variables on the left, the objects they point to on the right
		const columns = (['stack', 'heap'] as const).filter(l => all.some(n => laneOf(n.id) === l));
		const gap = 24;
		width = PAD * 2 + columns.length * W + (columns.length - 1) * gap;
		height = 0;
		columns.forEach((lane, c) => {
			const x = PAD + c * (W + gap);
			let y = PAD + 20;
			for (const n of all.filter(m => laneOf(m.id) === lane)) {
				n.x = x;
				n.y = y;
				y += n.h + 10;
			}
			lanes.push({ label: lane === 'stack' ? 'Variables (stack)' : 'Objects (heap)', x, y: PAD, w: W, h: y - PAD });
			height = Math.max(height, y + PAD - 10);
		});
	} else {
		// Flow: top to bottom, each box one row below the boxes that lead to it, at most 2 side by side
		const rank = new Map(order.map(id => [id, 0]));
		const at = new Map(order.map((id, i) => [id, i]));
		const links = [...d.edges, ...d.steps.flatMap(s => s.arrow ? [s.arrow] : [])].filter(e => at.get(e.from)! < at.get(e.to)!); // forward only: no loops
		for (let pass = 0; pass < order.length; pass++) {
			for (const e of links) {
				rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(e.from)! + 1));
			}
		}
		const rows: PlacedNode[][] = [];
		for (const n of all) {
			const r = rank.get(n.id)!;
			(rows[r] ??= []).push(n);
		}
		const split = rows.filter(Boolean).flatMap(row => Array.from({ length: Math.ceil(row.length / 2) }, (_, i) => row.slice(i * 2, i * 2 + 2)));
		const gapX = 14, gapY = 30;
		const across = Math.max(...split.map(r => r.length));
		width = PAD * 2 + across * W + (across - 1) * gapX;
		let y = PAD;
		for (const row of split) {
			const rowW = row.length * W + (row.length - 1) * gapX;
			row.forEach((n, i) => { n.x = (width - rowW) / 2 + i * (W + gapX); n.y = y; });
			y += Math.max(...row.map(n => n.h)) + gapY;
		}
		height = y - gapY + PAD;
	}

	// What each step shows
	const firstSeen = new Map<string, number>();
	d.steps.forEach((s, i) => [...s.focus, s.arrow?.from, s.arrow?.to, ...(s.more ?? []).flatMap(a => [a.from, a.to]), ...Object.keys(s.set)].forEach(id => id && !firstSeen.has(id) && firstSeen.set(id, i)));
	const unlinkedAt = new Map<string, number>();
	const values = new Map<string, string>();
	const droppedAt = new Map<string, number>();
	let arrows: { arrow: DiagramArrow; step: number }[] = [];
	const frames: Frame[] = d.steps.map((s, i) => {
		// A box that went away earlier comes back, if it does, without its old arrows and value
		for (const [id, at] of droppedAt) {
			if (at < i) {
				arrows = arrows.filter(a => a.arrow.from !== id && a.arrow.to !== id);
				values.delete(id);
			}
		}
		Object.entries(s.set).forEach(([id, v]) => values.set(id, v));
		// A box used again after it went away comes back (a function called a second time)
		[...Object.keys(s.set), ...s.focus, s.arrow?.from, s.arrow?.to].forEach(id => id && droppedAt.delete(id));
		s.drop.forEach(id => droppedAt.set(id, i));
		// ...without the references it had before it went away
		const dropped = new Set(s.drop.filter(id => droppedAt.get(id) === i));
		arrows = arrows.filter(a => !dropped.has(a.arrow.from) && !dropped.has(a.arrow.to));
		// A variable given a plain value points at nothing any more
		for (const n of s.unlink ?? []) {
			arrows = arrows.filter(a => a.arrow.from !== n);
			unlinkedAt.set(n, i);
		}
		for (const arrow of [s.arrow, ...(s.more ?? [])]) {
			if (!arrow) {
				continue;
			}
			// In memory, a variable points at one thing at a time (an object can point at several)
			const replaced = d.kind === 'memory' && laneOf(arrow.from) === 'stack' ? arrows.findIndex(a => a.arrow.from === arrow.from) : -1;
			replaced >= 0 ? arrows.splice(replaced, 1, { arrow, step: i }) : arrows.push({ arrow, step: i });
		}
		const nodes: Frame['nodes'] = Object.create(null);
		for (const n of d.nodes) {
			const appears = d.kind === 'memory' ? firstSeen.get(n.id) ?? 0 : 0;
			const gone = droppedAt.get(n.id);
			const state: NodeState = i < appears || (gone !== undefined && gone < i) ? 'hidden'
				: gone === i ? 'gone'
					: s.focus.includes(n.id) || s.arrow?.from === n.id || s.arrow?.to === n.id ? (appears === i && i > 0 ? 'new' : 'focus')
						: appears === i && i > 0 ? 'new' : 'on';
			const value = values.get(n.id);
			nodes[n.id] = { state, value: value !== undefined && state !== 'hidden' ? wrap(value, W - 12, 2, MONO) : undefined };
		}
		const shown = (id: string) => nodes[id].state !== 'hidden';
		const edges: PlacedEdge[] = [];
		if (d.kind === 'sequence') {
			let r = 0;
			const top = PAD + Math.max(...all.map(n => n.h)) + 18;
			for (const { arrow, step } of arrows.filter(a => shown(a.arrow.from) && shown(a.arrow.to))) {
				const a = placed.get(arrow.from)!, b = placed.get(arrow.to)!;
				const y = top + r++ * 34 + 10;
				const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2;
				const self = a === b;
				const points: Point[] = self ? [[x1, y - 6], [x1 + 26, y - 6], [x1 + 26, y + 8], [x1 + 4, y + 8]] : [[x1 + Math.sign(x2 - x1) * 3, y], [x2 - Math.sign(x2 - x1) * 3, y]];
				// A self call's label goes to its right; the drawing grows to fit it
				edges.push({ from: arrow.from, to: arrow.to, points, head: head(points[points.length - 2], points[points.length - 1]), label: arrow.label, lx: self ? x1 + 30 : (x1 + x2) / 2, ly: self ? y + 4 : y - 5, side: self || undefined, state: step === i ? 'new' : 'on' });
			}
		} else {
			const drawn = [...d.edges.map(e => ({ arrow: e, state: 'base' as EdgeState })), ...arrows.map(a => ({ arrow: a.arrow, state: (a.step === i ? 'new' : 'on') as EdgeState }))];
			for (const { arrow, state } of drawn) {
				if (!shown(arrow.from) || !shown(arrow.to) || arrow.from === arrow.to) {
					continue;
				}
				// A step's arrow drawn over a fixed connection replaces it; in memory a variable's new reference replaces its fixed one.
				// One a later step draws waits for that step, so the step shows something new (and Guess First has something to guess).
				// A variable points at one thing: it keeps its starting arrow unless its next move is to the same place
				const stackVar = d.kind === 'memory' && laneOf(arrow.from) === 'stack';
				const later = d.steps.slice(i + 1).filter(t => t.arrow?.from === arrow.from && (stackVar || t.arrow.to === arrow.to));
				if (state === 'base' && (arrows.some(a => a.arrow.from === arrow.from && (a.arrow.to === arrow.to || stackVar))
					|| (later[0]?.arrow?.to === arrow.to) || unlinkedAt.has(arrow.from))) {
					continue;
				}
				const back = drawn.some(o => o.arrow.from === arrow.to && o.arrow.to === arrow.from);
				edges.push({ ...between(placed.get(arrow.from)!, placed.get(arrow.to)!, back ? 5 : 0, all.filter(n => shown(n.id))), from: arrow.from, to: arrow.to, label: arrow.label, state });
			}
		}
		return { text: s.text, code: s.code && { file: s.code.file, start: s.code.start, end: s.code.end }, move: s.arrow, nodes, edges };
	});
	// Arrows routed around the side, and their labels, get room
	const reach = frames.flatMap(f => f.edges.flatMap(e => [...e.points.map(p => p[0]), e.label ? e.lx + e.label.length * (e.side ? 6 : 3) : 0]));
	width = Math.max(width, ...reach.map(x => x + 4));
	return { id: d.id, title: d.title, kind: d.kind, recorded: d.recorded, width: Math.round(width), height: Math.round(height), lanes, nodes: sized, frames };
}

/**
 * A memory diagram of one call in a recorded test run, built from the recording alone (no AI): each step is a line
 * that changed a variable, with the values it really had. Loops are cut short so it stays a dozen steps.
 * `rel` turns a recorded file path into one relative to the project.
 */
export function diagramFromRun(steps: Step[], index: number, test: string, rel: (file: string) => string, id: string): Diagram | undefined {
	const frame = steps[index]?.frame;
	const own = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.frame === frame);
	if (own.length < 2) {
		return undefined;
	}
	const func = own[0].s.func;
	const clip = (v: string) => v.length > 60 ? v.slice(0, 59) + '…' : v;
	const made: DiagramStep[] = [];
	const names: string[] = [];
	const name = (n: string) => !names.includes(n) && names.push(n);
	// Lists, dicts and objects live on the heap: a box of their own, with an arrow from each name that holds one.
	// Two names with the same object point at the same box, so a change made through one shows through the other.
	const refsOf = (s: Step) => s.refs ?? {};
	const box = (ref: string) => `obj${ref.replace(/\W/g, '_')}`;
	const heaps = new Map<string, string>(); // box id -> its type, in order of appearance
	const heap = (ref: string) => { if (!heaps.has(box(ref))) { heaps.set(box(ref), ref.split('#')[0]); } return box(ref); };
	// What the call starts with is drawn from the start; an object a name gets later is that step's new arrow
	const edges: DiagramArrow[] = Object.entries(refsOf(own[0].s)).map(([n, ref]) => ({ from: n, to: heap(ref) }));
	const shownValue = new Map<string, string>(Object.entries(refsOf(own[0].s)).map(([n, ref]) => [box(ref), own[0].s.locals[n]])); // box id -> the value it shows now
	// Per step, what each name holding an object points at and its value: if its box doesn't fit, the name shows the value
	const holding = new Map<DiagramStep, Record<string, [string, string]>>();
	const boxesOf = new Map<string, string[]>();
	const sharers = (s: Step, ref: string, not: string) => Object.entries(refsOf(s)).filter(([n, r]) => r === ref && n !== not).map(([n]) => n);
	// The arguments first, as the call starts with them
	Object.keys(own[0].s.locals).forEach(name);
	// Values are recorded before a line runs, so a line's effect shows in the next step of the same call
	for (let k = 0; k + 1 < own.length; k++) {
		const { s: before, i } = own[k];
		const { s: after, i: j } = own[k + 1];
		const set: Record<string, string> = Object.create(null);
		const focus: string[] = [];
		const changed: string[] = [];
		const moved: DiagramArrow[] = [];
		const unlink: string[] = [];
		const held: Record<string, [string, string]> = Object.create(null);
		const was = refsOf(before), now = refsOf(after);
		for (const [n, v] of Object.entries(after.locals)) {
			if (n === 'return') {
				continue;
			}
			const ref = now[n];
			if (!ref) {
				if (before.locals[n] !== v || was[n]) {
					set[n] = clip(v);
					changed.push(`${n} becomes ${clip(v)}`);
					name(n);
					if (was[n]) {
						unlink.push(n);
					}
				}
				continue;
			}
			name(n);
			const target = heap(ref);
			held[n] = [target, clip(v)];
			const others = sharers(after, ref, n);
			if (!was[n] && before.locals[n] !== undefined) {
				set[n] = ''; // it held a plain value; now it points at an object instead
			}
			if (was[n] !== ref) {
				// A name gets an object: a new one, or one another name already holds
				focus.push(n, target);
				changed.push(others.length ? `${n} now points at the same ${heaps.get(target)} as ${others.join(' and ')}` : `${n} points at a ${heaps.get(target)} ${clip(v)}`);
				moved.push({ from: n, to: target });
			}
			if (shownValue.get(target) !== v) {
				// The object itself changed: whoever holds it sees the change
				if (shownValue.has(target) && was[n] === ref) {
					changed.push(`the ${heaps.get(target)} ${[n, ...others].join(' and ')} point${others.length ? '' : 's'} at becomes ${clip(v)}`);
					focus.push(target);
				}
				set[target] = clip(v);
				shownValue.set(target, v);
			}
		}
		// A call in between: what the callee handed back
		const callees = j > i + 1 ? steps.slice(i + 1, j).filter(c => c.event === 'return' && c.depth === before.depth + 1).slice(0, 3) : [];
		const handsBack = (c: Step) => c.raised ? `raises ${clip(c.raised)}` : c.yielded ? `yields ${clip(c.locals.return ?? 'None')}` : c.awaiting ? 'pauses to wait' : `returns ${clip(c.locals.return ?? 'None')}`;
		const called = callees.map(c => `${c.func}(), which ${handsBack(c)}`).join(', then ');
		if (after.event === 'return' && after.locals.return !== undefined && !after.raised && !after.awaiting) {
			set.return = clip(after.locals.return);
			name('return');
		}
		const said = [called && `it calls ${called}`, ...changed, set.return !== undefined ? `${func}() ${after.yielded ? 'yields' : 'returns'} ${set.return}` : '', after.raised ? `it raises ${clip(after.raised)}` : ''].filter(Boolean);
		if (said.length) {
			const step: DiagramStep = { text: `Line ${before.line}: ${said.join('; ')}.`, focus: [...new Set([...Object.keys(set), ...focus])], set, drop: [], arrow: moved[0], more: moved.length > 1 ? moved.slice(1) : undefined, unlink: unlink.length ? unlink : undefined, code: { file: rel(before.file), start: before.line, end: before.line } };
			holding.set(step, held);
			made.push(step);
		}
	}
	if (!made.length) {
		return undefined;
	}
	// A long loop: the first steps, then the last, saying how many were skipped
	// (the skipped steps' values carry into the last one, so the boxes end with what the run really ended with)
	const room = MAX_STEPS - 1;
	const merged = (): DiagramStep => {
		const rest = made.slice(room - 1);
		// Each name ends pointing at its latest object; one that ended with a plain value points at nothing
		const latest = new Map<string, DiagramArrow | null>();
		for (const m of rest) {
			(m.unlink ?? []).forEach(n => latest.set(n, null));
			[m.arrow, ...(m.more ?? [])].forEach(a => a && latest.set(a.from, a));
		}
		const moves = [...latest.values()].filter((a): a is DiagramArrow => !!a);
		const last = rest[rest.length - 1];
		const step: DiagramStep = {
			...last,
			text: `…${made.length - room + 1} more steps like these, then ${last.text.replace(/^Line \d+: /, '')}`,
			set: Object.assign(Object.create(null), ...rest.map(m => m.set)),
			focus: [...new Set(rest.flatMap(m => m.focus))],
			arrow: moves[0], more: moves.length > 1 ? moves.slice(1) : undefined,
			unlink: [...latest.entries()].filter(([, a]) => a === null).map(([n]) => n),
		};
		holding.set(step, Object.assign(Object.create(null), ...rest.map(m => holding.get(m) ?? {})));
		return step;
	};
	const kept = made.length > room ? [...made.slice(0, room - 1), merged()] : made;
	// Starting values (the arguments) on the first step, so nothing appears out of nowhere
	const first = own[0].s;
	// A generator picking up after a yield is a new frame of the same function: it carries on rather than starts
	const resumed = steps.slice(0, own[0].i).some(p => p.yielded && p.func === func && p.file === first.file && p.def_line === first.def_line);
	const start: DiagramStep = { text: `${func}() ${resumed ? 'carries on' : 'starts'}${Object.keys(first.locals).length ? ` with ${Object.entries(first.locals).slice(0, 4).map(([n, v]) => `${n} = ${clip(v)}`).join(', ')}` : ''}.`, focus: [], set: Object.create(null), drop: [], code: { file: rel(first.file), start: first.def_line || first.line, end: first.def_line || first.line } };
	holding.set(start, Object.create(null));
	for (const [n, v] of Object.entries(first.locals)) {
		const ref = refsOf(first)[n];
		if (ref) {
			start.set[heap(ref)] = clip(v);
			start.focus.push(n);
			holding.get(start)![n] = [heap(ref), clip(v)];
		} else {
			start.set[n] = clip(v);
		}
		name(n);
	}
	if (!names.length) {
		return undefined;
	}
	// Each variable, then the objects it points at, as many as fit: an object comes right after the first name holding it
	for (const h of holding.values()) {
		for (const [n, [b]] of Object.entries(h)) {
			boxesOf.set(n, [...new Set([...boxesOf.get(n) ?? [], b])]);
		}
	}
	const order: string[] = [];
	for (const n of names) {
		[n, ...boxesOf.get(n) ?? []].forEach(id => !order.includes(id) && order.push(id));
	}
	const shownNames = order.slice(0, MAX_NODES);
	const fits = (a?: DiagramArrow) => !!a && shownNames.includes(a.from) && shownNames.includes(a.to);
	const keep = (st: DiagramStep): DiagramStep => {
		const set = Object.fromEntries(Object.entries(st.set).filter(([n]) => shownNames.includes(n)));
		// A name whose object didn't fit shows the object's value as its own
		for (const [n, [b, v]] of Object.entries(holding.get(st) ?? {})) {
			if (shownNames.includes(n) && !shownNames.includes(b)) {
				set[n] = v;
			}
		}
		const moves = [st.arrow, ...(st.more ?? [])].filter(fits) as DiagramArrow[];
		return {
			...st, set,
			focus: st.focus.filter(n => shownNames.includes(n)),
			arrow: moves[0], more: moves.length > 1 ? moves.slice(1) : undefined,
			unlink: st.unlink?.filter(n => shownNames.includes(n)),
		};
	};
	return {
		id, title: `${func}() in this run`, kind: 'memory', recorded: test,
		nodes: shownNames.map(n => heaps.has(n) ? { id: n, label: heaps.get(n)!, lane: 'heap' as const } : { id: n, label: n === 'return' ? 'returned' : n, lane: 'stack' as const }),
		edges: edges.filter(e => shownNames.includes(e.from) && shownNames.includes(e.to)),
		steps: [start, ...kept].slice(0, MAX_STEPS).map(keep),
	};
}
