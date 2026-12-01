/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Code Mentor: in-code visuals that extensions cannot draw. This file is the whole core patch for visuals.
// The built-in `mentor` extension decides what to show and calls the two commands below; nothing here
// knows about recordings or lessons. In plain VS Code the commands don't exist and the extension carries on.

import './media/mentor.css';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { URI, UriComponents } from '../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { ICodeEditorService } from '../../../../editor/browser/services/codeEditorService.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';

/** A small table shown between two lines of code. */
interface IMentorBlock {
	afterLine: number;
	title: string;
	header: string[];
	rows: string[][];
	/** Index into `rows` to highlight, e.g. the loop pass running now. */
	currentRow?: number;
	/** Text for a faint extra row above the others, e.g. "… 12 earlier passes". */
	more?: string;
}

/** A curved arrow in the indentation to the left of the code, from one line to another. */
interface IMentorArrow {
	fromLine: number;
	toLine: number;
	label?: string;
}

/** A command the extension wants run when something drawn here is clicked. */
interface IMentorAction {
	command: string;
	args?: unknown[];
}

/** An explanation pinned beside a line of code (or under it when there is no room beside). */
interface IMentorCallout {
	line: number;
	endLine: number;
	label: string;
	text: string;
}

/** A card under a line: a question with a box to answer in, or a note with buttons. */
interface IMentorCard {
	/** Cards with the same id keep what was typed when the visuals are drawn again. */
	id: string;
	afterLine: number;
	label: string;
	title: string;
	text?: string;
	tone?: 'question' | 'check' | 'done';
	input?: { placeholder: string; label: string };
	/** Each button runs its command with its args, then what was typed. */
	buttons?: (IMentorAction & { label: string; primary?: boolean })[];
}

/** The bar at the bottom of the editor during a walkthrough: where you are, back and next, the files visited. */
interface IMentorBar {
	label: string;
	index: number;
	total: number;
	prev?: IMentorAction;
	next?: IMentorAction & { label: string };
	close: IMentorAction;
	trail?: (Partial<IMentorAction> & { label: string; current?: boolean; visited?: boolean })[];
}

/** A chip in the top corner with a dashed line to it: "continues in auth/password.ts". */
interface IMentorFar extends IMentorAction {
	fromLine: number;
	label: string;
}

interface IMentorVisuals {
	blocks?: IMentorBlock[];
	arrows?: IMentorArrow[];
	callout?: IMentorCallout;
	card?: IMentorCard;
	bar?: IMentorBar;
	far?: IMentorFar;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const active = new Map<ICodeEditor, DisposableStore>();
/** What is typed in a card, by card id: it survives the visuals being drawn again. */
const typed = new Map<string, string>();
/** Characters pasted or dropped into a card's answer box: the reviewer note says when an answer was mostly pasted in. */
const pasted = new Map<string, number>();

/** Text with `code` and **bold** in it, as nodes. Never innerHTML: the text comes from a model. */
function fillRich(node: HTMLElement, text: string): void {
	const doc = node.ownerDocument;
	let at = 0;
	for (const m of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)) {
		if (m.index > at) {
			node.appendChild(doc.createTextNode(text.slice(at, m.index)));
		}
		const part = doc.createElement(m[1] !== undefined ? 'code' : 'strong');
		part.textContent = m[1] ?? m[2];
		node.appendChild(part);
		at = m.index + m[0].length;
	}
	if (at < text.length) {
		node.appendChild(doc.createTextNode(text.slice(at)));
	}
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
	const node = doc.createElement(tag);
	node.className = className;
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

function buildCallout(doc: Document, callout: IMentorCallout): HTMLElement {
	const node = el(doc, 'div', 'mentor-callout');
	node.setAttribute('role', 'note');
	node.appendChild(el(doc, 'div', 'mentor-label', callout.label));
	for (const para of callout.text.split(/\n{2,}/)) {
		fillRich(node.appendChild(el(doc, 'p', '')), para.replace(/\n/g, ' '));
	}
	return node;
}

function buildCard(doc: Document, card: IMentorCard, run: (action: IMentorAction, value?: string, meta?: { pasted: number }) => void, backToCode: () => void): { node: HTMLElement; input?: HTMLTextAreaElement } {
	const node = el(doc, 'div', `mentor-card mentor-tone-${card.tone ?? 'question'}`);
	node.setAttribute('role', 'group');
	node.setAttribute('aria-label', `${card.label}: ${card.title}`);
	node.appendChild(el(doc, 'div', 'mentor-label', card.label));
	fillRich(node.appendChild(el(doc, 'div', 'mentor-card-title')), card.title);
	for (const para of (card.text ?? '').split(/\n{2,}/).filter(Boolean)) {
		fillRich(node.appendChild(el(doc, 'p', '')), para.replace(/\n/g, ' '));
	}
	let input: HTMLTextAreaElement | undefined;
	if (card.input) {
		input = el(doc, 'textarea', 'mentor-card-input');
		input.rows = 2;
		input.placeholder = card.input.placeholder;
		input.setAttribute('aria-label', card.input.label);
		input.value = typed.get(card.id) ?? '';
		const box = input;
		// Pasted text counts while it is still there: never more than the box holds, and nothing once it is emptied.
		// Text dragged within the box is the person's own
		let draggingOwn = false;
		box.addEventListener('input', () => {
			typed.set(card.id, box.value);
			pasted.set(card.id, box.value.trim() ? Math.min(pasted.get(card.id) ?? 0, box.value.length) : 0);
		});
		box.addEventListener('paste', e => pasted.set(card.id, (pasted.get(card.id) ?? 0) + (e.clipboardData?.getData('text/plain').length ?? 0)));
		box.addEventListener('dragstart', () => draggingOwn = true);
		box.addEventListener('dragend', () => draggingOwn = false);
		box.addEventListener('drop', e => {
			if (!draggingOwn) {
				pasted.set(card.id, (pasted.get(card.id) ?? 0) + (e.dataTransfer?.getData('text/plain').length ?? 0));
			}
		});
		// Enter sends, Shift+Enter makes a new line, Esc goes back to the code. Typing never reaches the code,
		// but Alt shortcuts (next and back stop), F1 and Cmd/Ctrl+P still work from here.
		box.addEventListener('keydown', e => {
			const shortcut = (e.altKey && !e.ctrlKey && !e.metaKey) || e.key === 'F1' || ((e.metaKey || e.ctrlKey) && /^[pP]$/.test(e.key));
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				backToCode();
				return;
			}
			if (!shortcut) {
				e.stopPropagation();
			}
			const primary = card.buttons?.find(b => b.primary);
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && primary && box.value.trim()) {
				e.preventDefault();
				typed.delete(card.id);
				run(primary, box.value, { pasted: pasted.get(card.id) ?? 0 });
				pasted.delete(card.id);
			}
		});
		for (const type of ['keyup', 'keypress', 'paste', 'cut', 'copy', 'mousedown', 'contextmenu']) {
			box.addEventListener(type, e => e.stopPropagation());
		}
		node.appendChild(box);
	}
	if (card.buttons?.length) {
		const row = node.appendChild(el(doc, 'div', 'mentor-card-buttons'));
		for (const b of card.buttons) {
			const button = row.appendChild(el(doc, 'button', b.primary ? 'mentor-button mentor-primary' : 'mentor-button', b.label));
			button.type = 'button';
			button.addEventListener('click', () => {
				const value = input?.value;
				// A button that sends the answer needs one; the others (Show me, Skip) don't
				if (b.primary && input && !value?.trim()) {
					input.focus();
					return;
				}
				typed.delete(card.id);
				run(b, value, input ? { pasted: pasted.get(card.id) ?? 0 } : undefined);
				pasted.delete(card.id);
			});
		}
	}
	return { node, input };
}

function buildBar(doc: Document, bar: IMentorBar, run: (action: IMentorAction) => void): HTMLElement {
	const node = el(doc, 'div', 'mentor-bar');
	node.setAttribute('role', 'toolbar');
	node.setAttribute('aria-label', 'Walkthrough');
	const button = (className: string, label: string, title: string, action?: IMentorAction) => {
		const b = el(doc, 'button', className, label);
		b.type = 'button';
		b.title = title;
		b.setAttribute('aria-label', title);
		if (action) {
			b.addEventListener('click', () => run(action));
		} else {
			b.disabled = true;
		}
		return b;
	};
	node.appendChild(button('mentor-button mentor-bar-prev', '\u2039', 'Previous stop (Alt+[)', bar.prev));
	const middle = node.appendChild(el(doc, 'div', 'mentor-bar-middle'));
	const label = middle.appendChild(el(doc, 'div', 'mentor-bar-label', bar.label));
	label.setAttribute('aria-live', 'polite');
	const progress = middle.appendChild(el(doc, 'div', 'mentor-bar-progress'));
	progress.setAttribute('aria-hidden', 'true');
	for (let i = 0; i < bar.total; i++) {
		progress.appendChild(el(doc, 'span', i < bar.index ? 'mentor-seg mentor-seg-done' : i === bar.index ? 'mentor-seg mentor-seg-now' : 'mentor-seg'));
	}
	if (bar.trail && bar.trail.length > 1) {
		const trail = node.appendChild(el(doc, 'div', 'mentor-trail'));
		trail.setAttribute('aria-label', 'Files visited');
		bar.trail.forEach((t, i) => {
			if (i) {
				trail.appendChild(el(doc, 'span', 'mentor-trail-arrow', '\u2192'));
			}
			const chip = button(`mentor-trail-chip${t.current ? ' mentor-trail-current' : t.visited ? '' : ' mentor-trail-ahead'}`, t.label, t.current ? `${t.label} (you are here)` : t.label, t.command ? { command: t.command, args: t.args } : undefined);
			trail.appendChild(chip);
		});
	}
	if (bar.next) {
		node.appendChild(button('mentor-button mentor-primary mentor-bar-next', bar.next.label, `${bar.next.label} (Alt+])`, bar.next));
	}
	node.appendChild(button('mentor-button mentor-bar-close', '\u00d7', 'End the walkthrough (Esc)', bar.close));
	return node;
}

function clear(editor: ICodeEditor): void {
	active.get(editor)?.dispose();
	active.delete(editor);
}

/**
 * Editors hidden while a walkthrough jumps to another file. Without this the new file shows for a frame or two at full
 * brightness, before its spotlight and callout arrive, which reads as a flicker. Drawing the stop (apply) shows it again
 * with a short fade; if no stop is drawn, it shows again on its own.
 */
const held = new Set<ICodeEditor>();
let holdTimer: ReturnType<typeof setTimeout> | undefined;

function release(fade?: ICodeEditor): void {
	for (const editor of held) {
		editor.getDomNode()?.parentElement?.classList.remove('mentor-hold');
	}
	held.clear();
	clearTimeout(holdTimer);
	// On the editor's parent: the editor rewrites its own class list when the file changes
	const node = fade?.getDomNode()?.parentElement;
	if (node) {
		node.classList.remove('mentor-fade-in');
		void node.offsetWidth; // restarts the animation
		node.classList.add('mentor-fade-in');
	}
}

function indentLeft(editor: ICodeEditor, line: number): number {
	const model = editor.getModel()!;
	const safeLine = Math.min(Math.max(1, line), model.getLineCount());
	return editor.getOffsetForColumn(safeLine, model.getLineFirstNonWhitespaceColumn(safeLine) || 1);
}

function buildBlock(editor: ICodeEditor, block: IMentorBlock): HTMLElement {
	const doc = editor.getDomNode()!.ownerDocument;
	const fontInfo = editor.getOption(EditorOption.fontInfo);
	const node = doc.createElement('div');
	node.className = 'mentor-block';
	node.style.paddingLeft = `${indentLeft(editor, block.afterLine + 1 <= editor.getModel()!.getLineCount() ? block.afterLine + 1 : block.afterLine)}px`;
	node.style.fontFamily = fontInfo.fontFamily;
	node.style.fontSize = `${fontInfo.fontSize}px`;
	node.style.lineHeight = `${fontInfo.lineHeight}px`;

	const title = doc.createElement('div');
	title.className = 'mentor-block-title';
	title.textContent = block.title;
	node.appendChild(title);

	if (block.header.length) {
		const table = doc.createElement('table');
		table.setAttribute('aria-label', block.title);
		const addRow = (cells: string[], tag: 'th' | 'td', className?: string) => {
			const tr = doc.createElement('tr');
			if (className) {
				tr.className = className;
			}
			for (const text of cells) {
				const cell = doc.createElement(tag);
				if (tag === 'th') {
					cell.scope = 'col';
				}
				cell.textContent = text; // textContent, never innerHTML: values come from the user's running program
				cell.title = text;
				tr.appendChild(cell);
			}
			table.appendChild(tr);
		};
		addRow(block.header, 'th');
		if (block.more) {
			const tr = doc.createElement('tr');
			tr.className = 'mentor-more';
			const cell = doc.createElement('td');
			cell.colSpan = block.header.length;
			cell.textContent = block.more;
			tr.appendChild(cell);
			table.appendChild(tr);
		}
		block.rows.forEach((row, i) => addRow(row, 'td', i === block.currentRow ? 'mentor-current' : undefined));
		node.appendChild(table);
	}
	return node;
}

function blockHeight(block: IMentorBlock, lineHeight: number): number {
	if (!block.header.length) {
		return lineHeight;
	}
	const rows = 1 + 1 + block.rows.length + (block.more ? 1 : 0); // title, header, rows, "more"
	return rows * (lineHeight + 2) + 4; // cell borders
}

let nextArrowId = 0;

function apply(editor: ICodeEditor, visuals: IMentorVisuals, commands: ICommandService): number {
	// Focus moves back into a card's box after a redraw only if it was there before
	const hadFocus = !!editor.getDomNode()?.querySelector('.mentor-card-input:focus');
	const wasHeld = held.has(editor);
	clear(editor);
	const container = editor.getDomNode();
	if (!container || !editor.hasModel()) {
		return 0;
	}
	const store = new DisposableStore();
	active.set(editor, store);
	const lineHeight = editor.getOption(EditorOption.lineHeight);
	const lineCount = editor.getModel().getLineCount();

	const doc = container.ownerDocument;
	const run = (action: IMentorAction, value?: string, meta?: { pasted: number }) => {
		void commands.executeCommand(action.command, ...(action.args ?? []), ...(value !== undefined ? [value] : []), ...(value !== undefined && meta ? [meta] : [])).then(undefined, () => undefined);
	};
	// One layer over the code for everything that can be clicked: callout, card, bar.
	// In the page from the start, so everything in it can be measured; taken out again if it stays empty.
	const layer = el(doc, 'div', 'mentor-layer');
	container.appendChild(layer);
	store.add({ dispose: () => layer.remove() });
	let extras = 0;
	const info = editor.getLayoutInfo();
	const rightEdge = info.width - info.minimap.minimapWidth - info.verticalScrollbarWidth;
	const clampLine = (line: number) => Math.min(Math.max(1, line), lineCount);

	// Things placed under a line: each gets a view zone of its own height, and follows it as the code scrolls
	const placed: { node: HTMLElement; afterLine: number }[] = [];
	let calloutBeside: { node: HTMLElement; line: number } | undefined;
	if (visuals.callout) {
		const c = visuals.callout;
		const node = buildCallout(doc, c);
		const model = editor.getModel();
		let lineEnd = 0;
		for (let l = clampLine(c.line); l <= clampLine(c.endLine); l++) {
			lineEnd = Math.max(lineEnd, editor.getOffsetForColumn(l, model.getLineMaxColumn(l)));
		}
		const left = info.contentLeft + lineEnd + 28;
		const room = rightEdge - left - 16;
		if (room >= 280) {
			node.style.left = `${left}px`;
			node.style.width = `${Math.min(400, room)}px`;
			node.classList.add('mentor-callout-beside');
			calloutBeside = { node, line: clampLine(c.line) };
			layer.appendChild(node);
		} else {
			placed.push({ node, afterLine: clampLine(c.endLine) });
		}
		extras++;
	}
	let cardInput: HTMLTextAreaElement | undefined;
	if (visuals.card) {
		const built = buildCard(doc, visuals.card, run, () => editor.focus());
		cardInput = built.input;
		placed.push({ node: built.node, afterLine: clampLine(visuals.card.afterLine) });
		extras++;
	}
	// A callout taller than the lines beside it would cover the code below (or the question card): put it under them
	if (calloutBeside) {
		const room = (clampLine(visuals.callout!.endLine) - calloutBeside.line + 1 + (visuals.card ? 0 : 2)) * lineHeight;
		if (calloutBeside.node.offsetHeight > room) {
			calloutBeside.node.classList.remove('mentor-callout-beside');
			calloutBeside.node.style.left = '';
			placed.unshift({ node: calloutBeside.node, afterLine: clampLine(visuals.callout!.endLine) });
			calloutBeside = undefined;
		}
	}
	for (const p of placed) {
		const indent = Math.min(indentLeft(editor, p.afterLine), 160);
		p.node.style.left = `${info.contentLeft + indent}px`;
		p.node.style.width = `${Math.max(240, Math.min(640, rightEdge - info.contentLeft - indent - 24))}px`;
		p.node.classList.add('mentor-placed');
		layer.appendChild(p.node);
	}
	if (visuals.bar) {
		const bar = buildBar(doc, visuals.bar, run);
		bar.style.left = '0';
		bar.style.right = `${info.width - rightEdge}px`;
		bar.style.bottom = `${info.horizontalScrollbarHeight}px`;
		layer.appendChild(bar);
		extras++;
	}
	if (layer.childElementCount) {
		// The wheel over a card scrolls the code, as it would anywhere else in the editor
		layer.addEventListener('wheel', e => {
			const target = e.target as HTMLElement;
			if (!(target instanceof doc.defaultView!.HTMLTextAreaElement && target.scrollHeight > target.clientHeight)) {
				editor.setScrollTop(editor.getScrollTop() + e.deltaY);
			}
		}, { passive: true });
	}

	// Blocks between lines (view zones)
	const zoneIds: string[] = [];
	editor.changeViewZones(accessor => {
		for (const block of visuals.blocks ?? []) {
			zoneIds.push(accessor.addZone({
				afterLineNumber: Math.min(Math.max(0, block.afterLine), lineCount),
				heightInPx: blockHeight(block, lineHeight),
				domNode: buildBlock(editor, block),
			}));
		}
		const barNode = layer.querySelector<HTMLElement>('.mentor-bar');
		if (barNode) {
			// Room after the last line, so the step bar never covers code
			zoneIds.push(accessor.addZone({ afterLineNumber: lineCount, heightInPx: barNode.offsetHeight + 16, domNode: doc.createElement('div') }));
		}
		for (const p of placed) {
			// Measured now that it is in the page at its real width
			zoneIds.push(accessor.addZone({
				afterLineNumber: p.afterLine,
				heightInPx: p.node.offsetHeight + 12,
				domNode: doc.createElement('div'),
				onDomNodeTop: top => p.node.style.top = `${top + 6}px`,
			}));
		}
	});
	store.add({ dispose: () => editor.changeViewZones(accessor => zoneIds.forEach(id => accessor.removeZone(id))) });
	if (calloutBeside) {
		const beside = calloutBeside;
		const left = parseFloat(beside.node.style.left);
		const place = () => {
			beside.node.style.top = `${editor.getTopForLineNumber(beside.line) - editor.getScrollTop()}px`;
			beside.node.style.left = `${left - editor.getScrollLeft()}px`;
		};
		place();
		store.add(editor.onDidScrollChange(place));
		store.add(editor.onDidChangeViewZones(place));
	}
	if (cardInput && hadFocus) {
		cardInput.focus();
		cardInput.setSelectionRange(cardInput.value.length, cardInput.value.length);
	}

	// Arrows: one SVG laid over the editor, redrawn whenever the code moves
	let arrowsDrawn = 0;
	const arrows = (visuals.arrows ?? []).filter(a => a.fromLine >= 1 && a.toLine >= 1 && a.fromLine <= lineCount && a.toLine <= lineCount && a.fromLine !== a.toLine);
	const far = visuals.far && visuals.far.fromLine >= 1 && visuals.far.fromLine <= lineCount ? visuals.far : undefined;
	if (arrows.length || far) {
		const svg = doc.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', 'mentor-arrows');
		svg.setAttribute('aria-hidden', 'true'); // the Mentor panel lists the calls in progress as text
		const markerId = `mentor-arrow-head-${nextArrowId++}`; // one per editor: ids are shared across the window
		const defs = doc.createElementNS(SVG_NS, 'defs');
		const marker = doc.createElementNS(SVG_NS, 'marker');
		for (const [k, v] of Object.entries({ id: markerId, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto' })) {
			marker.setAttribute(k, v);
		}
		const head = doc.createElementNS(SVG_NS, 'path');
		head.setAttribute('d', 'M0,0 L10,5 L0,10 z');
		head.setAttribute('class', 'mentor-arrow-head');
		marker.appendChild(head);
		defs.appendChild(marker);
		svg.appendChild(defs);
		const drawn = arrows.map(arrow => {
			const path = doc.createElementNS(SVG_NS, 'path');
			path.setAttribute('class', 'mentor-arrow-line');
			path.setAttribute('marker-end', `url(#${markerId})`);
			svg.appendChild(path);
			const label = arrow.label ? doc.createElementNS(SVG_NS, 'text') : undefined;
			if (label) {
				label.textContent = arrow.label!;
				svg.appendChild(label);
			}
			return { arrow, path, label };
		});
		// "Continues in another file": a chip in the top corner, with a dashed line from the call to it
		let farPath: SVGPathElement | undefined;
		let farChip: HTMLButtonElement | undefined;
		if (far) {
			farPath = doc.createElementNS(SVG_NS, 'path');
			farPath.setAttribute('class', 'mentor-arrow-line');
			farPath.setAttribute('marker-end', `url(#${markerId})`);
			svg.appendChild(farPath);
			farChip = el(doc, 'button', 'mentor-far-chip', far.label);
			farChip.type = 'button';
			farChip.style.right = `${info.width - rightEdge + 16}px`;
			farChip.addEventListener('click', () => run(far));
			layer.appendChild(farChip);
		}
		container.appendChild(svg);
		arrowsDrawn = drawn.length + (far ? 1 : 0);
		store.add({ dispose: () => svg.remove() });

		const render = () => {
			if (!editor.hasModel()) {
				return;
			}
			const { contentLeft } = editor.getLayoutInfo();
			const scrollTop = editor.getScrollTop();
			const scrollLeft = editor.getScrollLeft();
			for (const { arrow, path, label } of drawn) {
				const point = (line: number) => ({
					x: Math.max(contentLeft + 4, contentLeft + indentLeft(editor, line) - scrollLeft - 6), // stop short of the first character
					y: editor.getTopForLineNumber(line) - scrollTop + lineHeight / 2,
				});
				const from = point(arrow.fromLine);
				const to = point(arrow.toLine);
				// Bulge to the left of both ends so the curve runs through the indentation, not over code
				const bulge = Math.max(contentLeft - 30, Math.min(from.x, to.x) - 40);
				path.setAttribute('d', `M${from.x},${from.y} C${bulge},${from.y} ${bulge},${to.y} ${to.x},${to.y}`);
				if (label) {
					label.setAttribute('x', String(bulge + 14));
					label.setAttribute('y', String((from.y + to.y) / 2));
				}
			}
			if (far && farPath && farChip) {
				const model = editor.getModel();
				const from = {
					x: contentLeft + editor.getOffsetForColumn(far.fromLine, model.getLineMaxColumn(far.fromLine)) - scrollLeft + 8,
					y: editor.getTopForLineNumber(far.fromLine) - scrollTop + lineHeight / 2,
				};
				const to = { x: farChip.offsetLeft - 4, y: farChip.offsetTop + farChip.offsetHeight / 2 };
				// Rises straight away, so it clears a callout sitting beside the line
				farPath.setAttribute('d', `M${from.x},${from.y} C${from.x + 14},${Math.min(from.y, to.y) - 4} ${to.x - 90},${to.y} ${to.x},${to.y}`);
			}
		};
		render();
		store.add(editor.onDidScrollChange(render));
		store.add(editor.onDidLayoutChange(render));
		store.add(editor.onDidChangeViewZones(render));
		store.add(editor.onDidChangeModelContent(render));
	}

	// Resizing (a side bar opening, the window) lays everything out again at the new width
	const width = editor.getLayoutInfo().width;
	store.add(editor.onDidLayoutChange(info => {
		if (Math.abs(info.width - width) > 2) {
			setTimeout(() => active.get(editor) === store && apply(editor, visuals, commands), 0);
		}
	}));
	store.add(editor.onDidChangeModel(() => clear(editor)));
	store.add(editor.onDidDispose(() => clear(editor)));
	if (!layer.childElementCount) {
		layer.remove();
	}
	if (held.size) {
		release(wasHeld ? editor : undefined);
	}
	return zoneIds.length - placed.length + arrowsDrawn + extras;
}

// Returns how many visuals were drawn, so the extension (and its tests) can tell it worked.
CommandsRegistry.registerCommand('_mentor.setVisuals', (accessor, resource: UriComponents, visuals: IMentorVisuals): number => {
	const target = URI.revive(resource).toString();
	const commands = accessor.get(ICommandService);
	let drawn = 0;
	for (const editor of accessor.get(ICodeEditorService).listCodeEditors()) {
		if (editor.getModel()?.uri.toString() === target) {
			drawn += apply(editor, visuals ?? {}, commands);
		} else if (active.has(editor)) {
			clear(editor); // visuals belong to the file on screen only
		}
	}
	return drawn;
});

// Before a walkthrough opens another file: hide the code on screen until the next stop is drawn (see release)
CommandsRegistry.registerCommand('_mentor.hold', accessor => {
	const editor = accessor.get(ICodeEditorService).getActiveCodeEditor();
	const host = editor?.getDomNode()?.parentElement;
	if (editor && host) {
		host.classList.add('mentor-hold');
		held.add(editor);
		clearTimeout(holdTimer);
		holdTimer = setTimeout(() => release(), 800);
	}
});

CommandsRegistry.registerCommand('_mentor.clearVisuals', () => {
	[...active.keys()].forEach(clear);
	typed.clear();
});

// What is typed in the card's answer box but not sent yet: "Next" sends it rather than dropping it
CommandsRegistry.registerCommand('_mentor.typedText', (): string => {
	for (const editor of active.keys()) {
		const input = editor.getDomNode()?.querySelector<HTMLTextAreaElement>('.mentor-card-input');
		if (input) {
			return input.value;
		}
	}
	return '';
});

// Puts the cursor in the card's answer box, for the keyboard
CommandsRegistry.registerCommand('_mentor.focusCard', (): boolean => {
	for (const editor of active.keys()) {
		const input = editor.getDomNode()?.querySelector<HTMLTextAreaElement>('.mentor-card-input');
		if (input) {
			input.focus();
			return true;
		}
	}
	return false;
});
