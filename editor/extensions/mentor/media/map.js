// The familiarity map: areas as boxes, the imports between them as lines, colored by how well you know each.
// Everything is drawn with textContent; names come from the project's own folders.
(function () {
	const vscode = acquireVsCodeApi();
	const root = document.getElementById('root');
	const send = (type, extra) => vscode.postMessage({ type, ...extra });
	const LEVELS = ['new', 'seen', 'getting', 'well'];
	const LABELS = ['New to you', 'Seen it', 'Getting there', 'Know it well'];
	let data;
	let zoom = (vscode.getState() || {}).zoom || 1;
	let open = (vscode.getState() || {}).open;
	const save = () => vscode.setState({ zoom, open });

	function el(tag, props, ...children) {
		const node = document.createElement(tag);
		for (const [k, v] of Object.entries(props || {})) {
			if (k === 'text') { node.textContent = v; }
			else if (k === 'style') { Object.assign(node.style, v); }
			else if (k.startsWith('on')) { node.addEventListener(k.slice(2), v); }
			else if (v !== undefined && v !== false) { node.setAttribute(k, v === true ? '' : v); }
		}
		for (const child of children.flat()) { if (child) { node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child); } }
		return node;
	}
	const svg = (tag, attrs) => {
		const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
		for (const [k, v] of Object.entries(attrs)) { node.setAttribute(k, v); }
		return node;
	};

	let W = 190, H = 96;

	function canvas(d) {
		// Fits the space it has; zooming in (or many areas) makes it scroll
		const scroll = document.querySelector('.scroll');
		const roomW = Math.max(480, (scroll ? scroll.clientWidth : window.innerWidth - 340) - 36);
		const roomH = Math.max(360, (scroll ? scroll.clientHeight : window.innerHeight - 120) - 24);
		const columns = new Set(d.areas.map(a => a.x)).size;
		const tallest = Math.max(...Object.values(d.areas.reduce((m, a) => (m[a.x] = (m[a.x] || 0) + 1, m), {})));
		// Boxes shrink to fit before the map scrolls
		W = Math.round(Math.max(132, Math.min(190, roomW * zoom / columns - 46)));
		H = W < 160 ? 88 : 96;
		const width = Math.max(roomW, (W + 50) * columns) * zoom;
		const height = Math.max(roomH, (H + 44) * (tallest + (d.areas.some(a => a.y > 0.85) ? 1 : 0))) * zoom;
		const at = a => ({ x: 20 + a.x * (width - W - 40), y: 16 + a.y * (height - H - 32) });
		const box = el('div', { class: 'canvas', style: { width: `${width}px`, height: `${height}px` } });
		const lines = svg('svg', { class: 'edges', width, height, 'aria-hidden': 'true' });
		const byId = Object.fromEntries(d.areas.map(a => [a.id, a]));
		for (const e of d.edges) {
			const from = byId[e.from], to = byId[e.to];
			if (!from || !to) { continue; }
			const a = at(from), b = at(to);
			const onPath = d.here && (e.from === d.here || e.to === d.here);
			let path;
			if (Math.abs(b.x - a.x) < W + 20) {
				// Boxes above one another: bottom to top, so the line doesn't loop back on itself
				const down = b.y >= a.y;
				const x1 = a.x + W / 2, y1 = a.y + (down ? H : 0), x2 = b.x + W / 2, y2 = b.y + (down ? 0 : H);
				const bend = Math.max(30, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
				path = `M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}`;
			} else {
				const forward = b.x >= a.x;
				const x1 = a.x + (forward ? W : 0), y1 = a.y + H / 2, x2 = b.x + (forward ? 0 : W), y2 = b.y + H / 2;
				// Half the gap: a fixed minimum overshoots a small gap and makes the line loop
				const bend = Math.max(12, Math.abs(x2 - x1) / 2) * (forward ? 1 : -1);
				path = `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
			}
			lines.appendChild(svg('path', { d: path, class: onPath ? 'edge here' : 'edge' }));
		}
		box.appendChild(lines);
		for (const a of d.areas) {
			const p = at(a);
			const tip = el('div', { class: 'tip', role: 'tooltip' }, el('div', { class: `tip-title ${LEVELS[a.level]}`, text: `${a.name} is ${a.label.toLowerCase()} because` }), ...a.why.map(w => el('div', { text: w })));
			box.appendChild(el('button', {
				class: `area ${LEVELS[a.level]}${a.id === open ? ' open' : ''}`, style: { left: `${p.x}px`, top: `${p.y}px`, width: `${W}px`, minHeight: `${H}px` },
				'aria-label': `${a.name}: ${a.label}. ${a.count} files. ${a.why.join('. ')}. Press to see its files.`,
				'aria-expanded': String(a.id === open),
				onclick: () => { open = open === a.id ? undefined : a.id; save(); render(); },
			},
				a.id === d.here ? el('span', { class: 'here-badge', text: 'You are here' }) : undefined,
				el('span', { class: 'area-name', text: a.name }),
				el('span', { class: `area-level ${LEVELS[a.level]}`, text: a.label }),
				el('span', { class: 'area-meta', text: a.folder }),
				el('span', { class: 'area-meta', text: `${a.count} file${a.count === 1 ? '' : 's'}` }),
				tip));
		}
		return box;
	}

	function side(d) {
		const total = d.counts.reduce((a, b) => a + b, 0) || 1;
		const known = Math.round(100 * d.counts[3] / total);
		const area = d.areas.find(a => a.id === open);
		return el('div', { class: 'side' },
			el('div', { class: 'section-label', text: 'Your codebase' }),
			el('div', { class: 'bar', role: 'img', 'aria-label': `${d.counts[3]} files in areas you know well, ${d.counts[2]} getting there, ${d.counts[1]} seen, ${d.counts[0]} new` },
				[3, 2, 1, 0].map(l => d.counts[l] ? el('span', { class: LEVELS[l], style: { flexGrow: String(d.counts[l]) } }) : undefined)),
			el('p', { class: 'muted', text: d.empty ? `${d.files} files in ${d.areas.length} areas. Nothing is colored yet: colors are earned by answering questions and finishing walkthroughs, not by opening files.` : `${known}% of the files are in areas you know well. Colors are earned by answers, not by opening files, and cool when an area goes unvisited.` }),
			d.next ? el('div', { class: 'next' },
				el('div', { class: 'section-label amber', text: 'Suggested next' }),
				el('div', { class: 'next-title', text: `${d.next.name}: how it works` }),
				el('p', { text: `${d.next.never ? `You've never been in ${d.next.name}` : `${d.next.name} is the area you know least`}, and ${d.next.files} file${d.next.files === 1 ? ' is' : 's are'} in it.` }),
				el('button', { class: 'primary', onclick: () => send('tour', { area: d.next.id }) }, 'Start Walkthrough')) : el('p', { class: 'muted', text: 'Every area is at least "getting there". Nothing to suggest.' }),
			area ? el('div', { class: 'files' },
				el('div', { class: 'section-label', text: `${area.name} · ${area.count} file${area.count === 1 ? '' : 's'}` }),
				el('div', { class: 'file-list' }, area.files.map(f => el('button', { class: 'file', title: `${f.path}: ${LABELS[f.level].toLowerCase()}`, onclick: () => send('open', { file: f.path }) }, el('span', { class: `dot ${LEVELS[f.level]}` }), f.name))),
				area.count > area.files.length ? el('p', { class: 'muted', text: `and ${area.count - area.files.length} more` }) : undefined,
				el('button', { onclick: () => send('tour', { area: area.id }) }, `Walk Me Through ${area.name}`)) : el('p', { class: 'muted', text: 'Click an area to see its files.' }),
			d.recent.length ? el('div', {}, el('div', { class: 'section-label', text: 'Recent' }), ...d.recent.map(r => el('div', { class: 'recent', text: r }))) : undefined,
			d.truncated ? el('p', { class: 'muted', text: 'This project is large: the map shows its first 3,000 code files.' }) : undefined);
	}

	function render() {
		if (!data) { return; }
		if (!data.areas.length) {
			root.replaceChildren(el('div', { class: 'none' }, el('h1', { text: 'No code files found' }), el('p', { class: 'muted', text: 'The map draws the code in this folder as areas. Open a folder with source files in it.' })));
			return;
		}
		const scroll = document.querySelector('.scroll');
		const pos = scroll ? [scroll.scrollLeft, scroll.scrollTop] : [0, 0];
		const focusLabel = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('aria-label');
		root.replaceChildren(el('div', { class: 'map' },
			el('div', { class: 'main' },
				el('div', { class: 'top' }, el('h1', { text: data.project }), el('span', { class: 'muted', text: 'how well you know it' }),
					el('div', { class: 'zoom' }, el('button', { title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => { zoom = Math.min(1.8, zoom + 0.2); save(); render(); } }, '+'), el('button', { title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => { zoom = Math.max(0.6, zoom - 0.2); save(); render(); } }, '−'))),
				el('div', { class: 'scroll' }, canvas(data)),
				el('div', { class: 'legend' }, [3, 2, 1, 0].map(l => el('span', {}, el('span', { class: `dot ${LEVELS[l]}` }), LABELS[l])), el('span', { class: 'muted', text: 'Lines: which area uses which' }))),
			side(data)));
		const again = document.querySelector('.scroll');
		again.scrollLeft = pos[0]; again.scrollTop = pos[1];
		if (focusLabel) { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === focusLabel); if (b) { b.focus(); } }
	}

	let resizeTimer;
	window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 120); });
	window.addEventListener('message', e => { if (e.data.type === 'map') { data = e.data; if (open && !data.areas.some(a => a.id === open)) { open = undefined; } render(); } });
	send('ready');
}());
