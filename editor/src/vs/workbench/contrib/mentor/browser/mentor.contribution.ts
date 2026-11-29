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
import { CommandsRegistry } from '../../../../platform/commands/common/commands.js';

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

interface IMentorVisuals {
	blocks?: IMentorBlock[];
	arrows?: IMentorArrow[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const active = new Map<ICodeEditor, DisposableStore>();

function clear(editor: ICodeEditor): void {
	active.get(editor)?.dispose();
	active.delete(editor);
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

function apply(editor: ICodeEditor, visuals: IMentorVisuals): number {
	clear(editor);
	const container = editor.getDomNode();
	if (!container || !editor.hasModel()) {
		return 0;
	}
	const store = new DisposableStore();
	active.set(editor, store);
	const lineHeight = editor.getOption(EditorOption.lineHeight);
	const lineCount = editor.getModel().getLineCount();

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
	});
	store.add({ dispose: () => editor.changeViewZones(accessor => zoneIds.forEach(id => accessor.removeZone(id))) });

	// Arrows: one SVG laid over the editor, redrawn whenever the code moves
	let arrowsDrawn = 0;
	const arrows = (visuals.arrows ?? []).filter(a => a.fromLine >= 1 && a.toLine >= 1 && a.fromLine <= lineCount && a.toLine <= lineCount && a.fromLine !== a.toLine);
	if (arrows.length) {
		const doc = container.ownerDocument;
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
		container.appendChild(svg);
		arrowsDrawn = drawn.length;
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
		};
		render();
		store.add(editor.onDidScrollChange(render));
		store.add(editor.onDidLayoutChange(render));
		store.add(editor.onDidChangeViewZones(render));
		store.add(editor.onDidChangeModelContent(render));
	}

	store.add(editor.onDidChangeModel(() => clear(editor)));
	store.add(editor.onDidDispose(() => clear(editor)));
	return zoneIds.length + arrowsDrawn;
}

// Returns how many visuals were drawn, so the extension (and its tests) can tell it worked.
CommandsRegistry.registerCommand('_mentor.setVisuals', (accessor, resource: UriComponents, visuals: IMentorVisuals): number => {
	const target = URI.revive(resource).toString();
	let drawn = 0;
	for (const editor of accessor.get(ICodeEditorService).listCodeEditors()) {
		if (editor.getModel()?.uri.toString() === target) {
			drawn += apply(editor, visuals ?? {});
		} else if (active.has(editor)) {
			clear(editor); // visuals belong to the file on screen only
		}
	}
	return drawn;
});

CommandsRegistry.registerCommand('_mentor.clearVisuals', () => {
	[...active.keys()].forEach(clear);
});
