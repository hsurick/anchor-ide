// Stepped diagrams: draws the layout the add-on worked out (src/diagram.ts) as SVG, with Back and Next.
// Used by the Ask chat (a card in the conversation) and by the bigger view in a tab beside the code.
// Everything from Claude is set with textContent or as numbers: never as HTML or as markup.
(function () {
	const NS = 'http://www.w3.org/2000/svg';
	const KIND = { flow: 'Flow', memory: 'Memory', sequence: 'Calls' };

	function el(tag, props, ...children) {
		const node = document.createElement(tag);
		for (const [k, v] of Object.entries(props || {})) {
			if (k === 'text') { node.textContent = v; }
			else if (k.startsWith('on')) { node.addEventListener(k.slice(2), v); }
			else if (v !== undefined && v !== false) { node.setAttribute(k, v === true ? '' : v); }
		}
		for (const child of children.flat()) { if (child) { node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child); } }
		return node;
	}

	function svg(tag, attrs, text) {
		const node = document.createElementNS(NS, tag);
		for (const [k, v] of Object.entries(attrs || {})) { if (v !== undefined) { node.setAttribute(k, v); } }
		if (text !== undefined) { node.textContent = text; }
		return node;
	}

	/** Bold, italic, inline code and [[file:12-15]] pointers (or [[file]], which opens it at the top) within one line. `onPoint` opens a pointer. */
	function inline(text, onPoint) {
		const out = [];
		const re = /\[\[(?:([^\]\n:]+):(\d+)(?:-(\d+))?|([\w@./-]+\.\w+))\]\]|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;
		let at = 0;
		for (const m of text.matchAll(re)) {
			if (m.index > at) { out.push(text.slice(at, m.index)); }
			if (m[1]) {
				const file = m[1].trim(), start = Number(m[2]), end = Number(m[3] || m[2]);
				out.push(pointer({ file, start, end }, onPoint));
			} else if (m[4]) { out.push(pointer({ file: m[4], start: 1, end: 1, whole: true }, onPoint)); }
			else if (m[5]) { out.push(el('code', { text: m[5] })); }
			// Bold or italic can hold a pointer or code: "**[[cart.py:4]]**: the total"
			else if (m[6]) { out.push(el('strong', {}, inline(m[6], onPoint))); }
			else if (m[7]) { out.push(el('em', {}, inline(m[7], onPoint))); }
			at = m.index + m[0].length;
		}
		if (at < text.length) { out.push(text.slice(at)); }
		return out;
	}

	function pointer(p, onPoint) {
		const name = p.file.split('/').pop();
		if (p.whole) {
			return el('button', { class: 'pointer', title: `Open ${p.file}`, onclick: () => onPoint({ file: p.file, start: 1, end: 1 }) }, name);
		}
		const range = `${p.start}${p.end > p.start ? `-${p.end}` : ''}`;
		return el('button', { class: 'pointer', title: `Show ${p.file}, line ${p.start}${p.end > p.start ? ` to ${p.end}` : ''}`, onclick: () => onPoint(p) }, `${name}:${range}`);
	}

	/**
	 * A diagram card. `opts`: step (where to start), onStep(i) (the person moved to step i), onPoint(p) (open code),
	 * onOpen() (show the bigger view; no button without it), big (drawn in its own tab).
	 */
	function card(view, opts) {
		let step = Math.min(Math.max(0, opts.step || 0), view.frames.length - 1);
		const id = view.id;
		const box = el('div', { class: `diagram-card${opts.big ? ' big' : ''}`, role: 'group', 'aria-label': `Diagram: ${view.title}`, tabindex: opts.big ? '0' : undefined });

		// ---- the drawing: boxes made once, then each step changes their state ----
		const pic = svg('svg', { viewBox: `0 0 ${view.width} ${view.height}`, class: 'diagram-svg', role: 'img' });
		for (const lane of view.lanes) {
			if (lane.label) {
				pic.appendChild(svg('text', { x: lane.x + lane.w / 2, y: lane.y + 10, class: 'dg-lane', 'text-anchor': 'middle' }, lane.label));
			} else {
				pic.appendChild(svg('line', { x1: lane.x, y1: lane.y, x2: lane.x, y2: lane.y + lane.h, class: 'dg-life' }));
			}
		}
		const edgeLayer = svg('g', { class: 'dg-edges' });
		const nodes = new Map();
		const nodeLayer = svg('g');
		for (const n of view.nodes) {
			const g = svg('g', { class: 'dg-node' });
			g.appendChild(svg('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: 5 }));
			// A box that lives somewhere in the code opens it when clicked; while guessing, a click is the guess
			if (n.code) {
				g.classList.add('dg-link');
				g.setAttribute('role', 'button');
				g.setAttribute('tabindex', '0');
				g.setAttribute('aria-label', `${n.lines.join(' ')}: open ${n.code.file}, line ${n.code.start}`);
				g.appendChild(svg('title', {}, `Open ${n.code.file}, line ${n.code.start}`));
			}
			const pick = () => guessing !== undefined ? answer(n.id) : n.code && opts.onPoint(n.code);
			g.addEventListener('click', pick);
			g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
			n.lines.forEach((line, i) => g.appendChild(svg('text', { x: n.x + n.w / 2, y: n.y + 15 + i * 14, 'text-anchor': 'middle', class: 'dg-label' }, line)));
			const value = svg('g', { class: 'dg-value' });
			g.appendChild(value);
			nodeLayer.appendChild(g);
			nodes.set(n.id, { g, value, n });
		}
		// Sequence arrows go over the lifelines but under nothing; flow arrows go under the boxes
		// Arrow labels go on top, so a box never covers one
		const labelLayer = svg('g');
		const topLayer = svg('g');
		pic.appendChild(edgeLayer);
		pic.appendChild(nodeLayer);
		pic.appendChild(topLayer);
		pic.appendChild(labelLayer);

		const counter = el('span', { class: 'dg-count' });
		const words = el('div', { class: 'dg-words' });
		const result = el('div', { class: 'dg-result' });
		// "Why?" asks Ask about this step, with the step and its lines as context
		const why = opts.onAsk ? el('button', { class: 'link dg-why', 'data-key': `${id}:why`, title: 'Ask Claude why this step happens', onclick: () => opts.onAsk(step) }, 'Why?') : undefined;
		const text = el('div', { class: 'dg-text', 'aria-live': 'polite' }, counter, words, result, why);

		// ---- guess first: before a step's arrow is drawn, the person clicks the box they think it goes to ----
		let predict = !!opts.predict;
		let guessing;
		const score = { right: 0, tried: 0 };
		const label = nid => (nodes.get(nid)?.n.lines || [nid]).join(' ');
		/** A step worth guessing: an arrow between boxes already on screen, not drawn yet, with more than one box it could go to. */
		const guessable = i => {
			const move = view.frames[i]?.move;
			const before = view.frames[i - 1];
			if (!move || !before || move.from === move.to) { return false; }
			const visible = Object.entries(before.nodes).filter(([, s]) => s.state !== 'hidden' && s.state !== 'gone').map(([n]) => n);
			return visible.includes(move.from) && visible.includes(move.to) && visible.length >= 3 && !before.edges.some(e => e.from === move.from && e.to === move.to);
		};
		const canGuess = i => predict && guessable(i);
		function ask(i) {
			guessing = i;
			const move = view.frames[i].move;
			box.classList.add('guessing');
			counter.textContent = `Step ${i + 1} of ${view.frames.length} · your guess first`;
			words.replaceChildren(`Where does ${move.label ? `“${move.label}”` : 'it'} go from ${label(move.from)}? Click the box you think.`);
			result.replaceChildren();
			next.textContent = 'Show Me';
			next.setAttribute('aria-label', 'Show the step without guessing');
			[...nodes.values()].forEach(({ g }) => { if (!g.classList.contains('hidden')) { g.setAttribute('tabindex', '0'); } });
		}
		function answer(nid) {
			const i = guessing;
			const move = view.frames[i].move;
			guessing = undefined;
			box.classList.remove('guessing');
			score.tried++;
			if (nid === move.to) { score.right++; }
			// The editor keeps the first outcome of each step; going back and guessing again doesn't change it
			opts.onMove && opts.onMove(i, nid === move.to ? 'right' : 'wrong');
			step = i;
			show(true);
			result.replaceChildren(nid === move.to ? `✓ Right: it goes to ${label(move.to)}.` : `Not quite: you picked ${label(nid)}; it goes to ${label(move.to)}.`);
			result.className = `dg-result ${nid === move.to ? 'right' : 'wrong'}`;
			opts.onStep && opts.onStep(step);
		}
		const back = el('button', { 'data-key': `${id}:back`, 'aria-label': 'Previous step', onclick: () => go(step - 1) }, '‹ Back');
		const next = el('button', { class: 'primary', 'data-key': `${id}:next`, 'aria-label': 'Next step', onclick: () => go(step + 1 < view.frames.length ? step + 1 : 0) }, 'Next ›');
		const dots = el('div', { class: 'dg-dots' }, view.frames.map((_, i) => el('button', { class: 'dg-dot', 'data-key': `${id}:dot${i}`, 'aria-label': `Step ${i + 1}`, title: `Step ${i + 1}`, onclick: () => go(i) })));

		let settle;
		function show(animate) {
			const f = view.frames[step];
			// Animations stop in a window that isn't on screen: whatever happened, each step ends looking finished
			clearTimeout(settle);
			if (animate) { settle = setTimeout(() => pic.querySelectorAll('.dg-node, .dg-edge').forEach(n => n.classList.add('still')), 800); }
			for (const [nid, s] of Object.entries(f.nodes)) {
				const node = nodes.get(nid);
				if (!node) { continue; }
				node.g.setAttribute('class', `dg-node${node.n.code ? ' dg-link' : ''} ${s.state}${animate ? '' : ' still'}`);
				if (node.n.code) { node.g.setAttribute('tabindex', s.state === 'hidden' ? '-1' : '0'); } else { node.g.removeAttribute('tabindex'); }
				node.value.replaceChildren(...(s.value || []).map((line, i) => svg('text', { x: node.n.x + node.n.w / 2, y: node.n.y + 15 + (node.n.lines.length + i) * 14, 'text-anchor': 'middle', class: 'dg-val' }, line)));
			}
			const edgeClass = e => `dg-edge ${e.state}${animate ? '' : ' still'}`;
			const arrow = e => {
				const g = svg('g', { class: edgeClass(e) });
				g.appendChild(svg('polyline', { points: e.points.map(p => p.join(',')).join(' '), pathLength: 1 }));
				g.appendChild(svg('polygon', { points: e.head.map(p => p.join(',')).join(' ') }));
				return g;
			};
			// The step's own arrow goes over the boxes, so it is never hidden behind one it passes
			edgeLayer.replaceChildren(...f.edges.filter(e => e.state !== 'new').map(arrow));
			topLayer.replaceChildren(...f.edges.filter(e => e.state === 'new').map(arrow));
			// In memory, arrows between the columns are short: only the step's own arrow is labelled
			labelLayer.replaceChildren(...f.edges.filter(e => e.label && (view.kind !== 'memory' || e.state === 'new')).map(e => {
				const g = svg('g', { class: edgeClass(e) });
				g.appendChild(svg('text', { x: e.lx, y: e.ly, 'text-anchor': e.side ? 'start' : 'middle', class: 'dg-elabel' }, e.label));
				return g;
			}));
			pic.setAttribute('aria-label', `${view.title}, step ${step + 1} of ${view.frames.length}: ${f.text}`);
			counter.textContent = `Step ${step + 1} of ${view.frames.length}`;
			// Recorded values are shown exactly as the run had them: no formatting, no pointers made from them
			words.replaceChildren(...(view.recorded ? [f.text] : inline(f.text, opts.onPoint)), f.code ? ' ' : '', f.code ? pointer(f.code, opts.onPoint) : '');
			result.replaceChildren(step + 1 === view.frames.length && score.tried ? `You guessed ${score.right} of ${score.tried} moves right.` : '');
			result.className = 'dg-result';
			// Not `disabled`: a disabled button drops the keyboard focus, and the arrow keys with it
			back.setAttribute('aria-disabled', String(step === 0));
			next.textContent = step + 1 < view.frames.length ? 'Next ›' : 'Start Over';
			next.setAttribute('aria-label', step + 1 < view.frames.length ? 'Next step' : 'Start over from step 1');
			[...dots.children].forEach((d, i) => { d.classList.toggle('on', i === step); d.classList.toggle('done', i < step); d.setAttribute('aria-current', i === step ? 'step' : 'false'); });
		}

		function go(i) {
			if (guessing !== undefined) {
				// Show Me (or any move) while guessing: no guess, just the step
				const target = guessing;
				guessing = undefined;
				box.classList.remove('guessing');
				i = i > step ? target : i;
			} else if (i === step + 1 && canGuess(i)) {
				ask(i);
				return;
			}
			if (i < 0 || i >= view.frames.length || i === step) { return; }
			step = i;
			// Shown without a guess: counted as seen, so a later guess at it doesn't score
			if (guessable(i)) { opts.onMove && opts.onMove(i, 'seen'); }
			show(true);
			opts.onStep && opts.onStep(step);
		}

		/** Moves to a step without telling anyone: the other view of the same diagram moved. */
		box.setStep = i => { if (i >= 0 && i < view.frames.length && i !== step) { guessing = undefined; box.classList.remove('guessing'); step = i; show(true); if (guessable(i)) { opts.onMove && opts.onMove(i, 'seen'); } } };

		box.addEventListener('keydown', e => {
			if (e.target.tagName === 'TEXTAREA' || e.altKey || e.metaKey || e.ctrlKey) { return; }
			if (e.key === 'ArrowRight') { e.preventDefault(); go(step + 1); }
			else if (e.key === 'ArrowLeft') { e.preventDefault(); go(step - 1); }
		});

		// Drawn near its natural size: a small diagram doesn't blow up to fill a wide view
		pic.style.maxWidth = `${Math.round(view.width * (opts.big ? 1.5 : 1.25))}px`;
		// ...and a wide one scrolls sideways in the narrow chat rather than shrinking past reading
		if (!opts.big) { pic.style.minWidth = `${Math.round(view.width * 0.8)}px`; }
		box.append(...[
			el('div', { class: 'dg-head' },
				el('span', { class: 'dg-kind' }, KIND[view.kind] || 'Diagram'),
				el('span', { class: 'dg-title', text: view.title }),
				view.frames.some((f, i) => guessable(i)) ? el('button', { class: 'icon dg-guess', 'data-key': `${id}:guess`, 'aria-pressed': String(predict), title: 'Guess first: before each arrow is drawn, click where you think it goes', onclick: e => { predict = !predict; e.currentTarget.setAttribute('aria-pressed', String(predict)); e.currentTarget.textContent = predict ? 'Guessing: On' : 'Guess First'; } }, predict ? 'Guessing: On' : 'Guess First') : undefined,
				opts.onOpen ? el('button', { class: 'icon dg-open', 'data-key': `${id}:open`, title: 'Open bigger, beside the code', 'aria-label': 'Open the diagram bigger, beside the code', onclick: () => opts.onOpen(step, predict) }, '⤢') : undefined),
			el('div', { class: 'dg-pic' }, pic),
			text,
			view.frames.length > 1 ? el('div', { class: 'dg-nav' }, back, dots, next) : undefined,
			view.recorded ? el('p', { class: 'dg-note' }, `The values were recorded when ${view.recorded} ran: what your code really did.`)
				: view.kind === 'memory' ? el('p', { class: 'dg-note' }, 'The values are an example Claude picked to explain it, not from running your code.') : undefined].filter(Boolean));
		show(false);
		// Too wide for the chat: say it scrolls, once it is on the page and can be measured
		// (a few pixels too wide just squeezes to fit)
		requestAnimationFrame(() => {
			const area = box.querySelector('.dg-pic');
			if (!area || area.scrollWidth <= area.clientWidth + 1) { return; }
			if (area.scrollWidth - area.clientWidth <= 32) { pic.style.minWidth = `${area.clientWidth}px`; return; }
			area.after(el('p', { class: 'dg-note dg-wide' }, opts.onOpen ? 'Scroll sideways to see all of it, or open it bigger with ⤢.' : 'Scroll sideways to see all of it.'));
		});
		return box;
	}

	window.MentorDiagram = { card, el, inline };

	// The bigger view: a tab of its own, sent one diagram at a time
	if (document.body.dataset.page === 'diagram') {
		const vscode = acquireVsCodeApi();
		const root = document.getElementById('root');
		let current;
		const draw = () => root.replaceChildren(card(current.view, {
			big: true, step: current.step, predict: current.predict,
			onMove: (s, outcome) => vscode.postMessage({ type: 'move', id: current.view.id, step: s, outcome }),
			onStep: s => { current.step = s; vscode.setState(current); vscode.postMessage({ type: 'step', id: current.view.id, step: s }); },
			onPoint: p => vscode.postMessage({ type: 'point', ...p }),
			// No "Why?" while Ask is paused (an understanding check is open)
			onAsk: current.canAsk === false ? undefined : s => vscode.postMessage({ type: 'why', id: current.view.id, step: s }),
		}));
		window.addEventListener('message', e => {
			if (e.data.type === 'show' && e.data.view) { current = { view: e.data.view, step: e.data.step, predict: e.data.predict, canAsk: e.data.canAsk }; vscode.setState(current); draw(); }
			else if (e.data.type === 'step' && current) { current.step = e.data.step; vscode.setState(current); const card = root.querySelector('.diagram-card'); if (card) { card.setStep(e.data.step); } }
		});
		current = vscode.getState();
		if (current) { draw(); }
		vscode.postMessage({ type: 'ready' });
	}
}());
