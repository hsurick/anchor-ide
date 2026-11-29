// The Mentor side panel. Gets the replay's state from the add-on and draws it; buttons send commands back.
// Every value is inserted with textContent: values come from the user's running program.
(function () {
	const vscode = acquireVsCodeApi();
	const root = document.getElementById('root');
	const send = (type, extra) => vscode.postMessage({ type, ...extra });

	function el(tag, props, ...children) {
		const node = document.createElement(tag);
		for (const [k, v] of Object.entries(props || {})) {
			if (k === 'text') { node.textContent = v; }
			else if (k.startsWith('on')) { node.addEventListener(k.slice(2), v); }
			else { node.setAttribute(k, v); }
		}
		for (const child of children) { if (child) { node.appendChild(child); } }
		return node;
	}
	const button = (label, command, title, primary, args) => el('button', { class: primary ? 'primary' : '', title: title || label, onclick: () => send('command', { command, args }) }, document.createTextNode(label));
	const section = (title, body) => body ? [el('h2', { text: title }), body] : [];

	function idle(data) {
		root.replaceChildren(el('div', { class: 'idle' },
			el('p', { text: 'Replay a test to see what your code really does, line by line, and predict values before they are revealed.' }),
			el('p', { class: 'muted', text: 'Open a test file and click "Replay with Mentor" above a test, or:' }),
			el('div', { class: 'controls' }, button('Replay Test at Cursor', 'mentor.record', undefined, true), button('Tests for This File', 'mentor.sessionForFile')),
			...(data && data.summary ? section('Your sessions in this folder', el('div', {},
				el('div', { text: data.summary }),
				el('div', { class: 'recent stack' }, ...data.recent.map(r => el('button', {
					class: 'link', title: 'Replay this test for another attempt',
					'aria-label': `Replay ${r.test.split('::').pop()} again. Last time ${r.score} right, ${r.when}`,
					onclick: () => send('command', { command: 'mentor.replayRecord', args: [r.file] }),
				}, document.createTextNode(`↻ ${r.test.split('::').pop()} `), el('span', { class: 'muted', text: `${r.score} · ${r.when}` })))),
				el('div', { class: 'controls' }, button('All Sessions', 'mentor.history')))) : []),
			...(data && data.extra ? data.extra.map(line => el('p', { class: 'muted', text: line })) : []),
		));
	}

	function table(rows, cells, label) {
		if (!rows.length) { return undefined; }
		const t = el('table', label ? { 'aria-label': label } : {});
		for (const row of rows) { t.appendChild(el('tr', {}, ...cells(row))); }
		return t;
	}

	// The shape of the run: call depth across it, with questions, answers and the failure marked. Click to jump.
	function timeline(s) {
		const NS = 'http://www.w3.org/2000/svg';
		const { depths, marks } = s.timeline;
		const width = 300, rowHeight = 6, maxDepth = Math.max(1, ...depths), height = (maxDepth + 1) * rowHeight + 10;
		const svg = document.createElementNS(NS, 'svg');
		svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
		svg.setAttribute('class', 'timeline');
		svg.setAttribute('aria-hidden', 'true'); // the slider below is the keyboard and screen reader control for the same thing
		const x = index => (index / Math.max(1, s.total - 1)) * (width - 4) + 2;
		const columnWidth = (width - 4) / depths.length;
		depths.forEach((depth, i) => {
			const bar = document.createElementNS(NS, 'rect');
			bar.setAttribute('x', String(2 + i * columnWidth));
			bar.setAttribute('width', String(Math.max(1, columnWidth)));
			bar.setAttribute('y', String(height - 4 - (depth + 1) * rowHeight));
			bar.setAttribute('height', String((depth + 1) * rowHeight));
			bar.setAttribute('class', 'depth');
			svg.appendChild(bar);
		});
		for (const mark of marks) {
			const dot = document.createElementNS(NS, 'circle');
			dot.setAttribute('cx', String(x(mark.index)));
			dot.setAttribute('cy', '4');
			dot.setAttribute('r', '2.5');
			dot.setAttribute('class', `mark ${mark.kind}`);
			svg.appendChild(dot);
		}
		const now = document.createElementNS(NS, 'line');
		now.setAttribute('x1', String(x(s.index)));
		now.setAttribute('x2', String(x(s.index)));
		now.setAttribute('y1', '0');
		now.setAttribute('y2', String(height));
		now.setAttribute('class', 'now');
		svg.appendChild(now);
		svg.addEventListener('click', event => {
			const box = svg.getBoundingClientRect();
			send('goto', { index: Math.round(((event.clientX - box.left) / box.width) * (s.total - 1)) });
		});
		return svg;
	}

	function render(s) {
		if (!s || !s.test) { idle(s); return; }
		const parts = [];
		parts.push(el('div', { class: 'position', text: s.test }));
		parts.push(el('div', { class: 'muted', text: `Step ${s.index + 1}${s.totalKnown ? ` of ${s.total}` : ''} · ${s.func} · ${s.file}:${s.line}${s.event === 'return' ? ' · returning' : ''}` }));
		if (s.timeline) {
			parts.push(timeline(s));
		}
		const slider = el('input', { type: 'range', min: '0', max: String(s.total - 1), value: String(s.index), 'aria-label': 'Step' });
		slider.addEventListener('change', () => send('goto', { index: Number(slider.value) }));
		parts.push(slider);
		parts.push(el('div', { class: 'controls' },
			button('◀', 'mentor.prev', 'Back one step (Alt+[)'),
			button('Next ▶', 'mentor.next', 'Next step (Alt+])', true),
			button('Skip calls', 'mentor.over', 'Run the functions this line calls, then stop at the next line here (Alt+\\)'),
			button('Finish function', 'mentor.out', 'Finish this function and go back to the code that called it (Alt+Shift+\\)'),
			button('Stop', 'mentor.stop', 'Stop (Esc)')));
		if (s.failure) {
			parts.push(el('div', { class: 'failure' },
				el('div', { class: 'q', text: 'This test failed' }),
				...s.failure.errors.map(line => el('div', { class: 'mono', text: line })),
				s.failure.at >= 0 ? el('div', { class: 'controls' },
					s.index !== s.failure.at ? button('Jump to the Failure', 'mentor.toFailure') : undefined,
					s.canExplain ? button('Explain the Failure', 'mentor.explainFailure', 'Ask AI why the test failed') : undefined) : undefined));
		}
		if (s.score) {
			parts.push(el('div', { class: 'score muted', text: s.score }));
		}
		if (s.question) {
			const input = el('input', { type: 'text', class: 'answer mono', placeholder: s.questionHint || 'Your prediction', 'aria-label': s.question, spellcheck: 'false' });
			const submit = () => send('command', { command: 'mentor.next', args: [input.value] });
			input.addEventListener('keydown', event => {
				if (event.key === 'Enter') {
					submit();
				}
			});
			parts.push(el('div', { class: 'question' },
				el('div', { class: 'q', role: 'status', text: s.question }),
				input,
				el('div', { class: 'controls' }, el('button', { class: 'primary', onclick: submit }, document.createTextNode('Check')), el('button', { title: 'Skip this question and see the answer', onclick: () => send('command', { command: 'mentor.next', args: [''] }) }, document.createTextNode('Skip')))));
		}
		if (s.verdict) {
			// role=status: screen readers announce the verdict without moving focus
			parts.push(el('div', { class: s.verdict.correct ? 'right' : 'wrong', role: 'status', text: s.verdict.sentence }));
		}
		if (s.canExplain) {
			parts.push(el('div', { class: 'controls' },
				s.verdict && !s.verdict.correct ? button('Why?', 'mentor.explain', 'Explain with AI why the real value is what it is', false, [s.verdict.index]) : undefined,
				button(s.question ? 'Hint' : 'Explain', 'mentor.explain', s.question ? 'A hint from AI that does not give the answer away' : 'Explain this line with AI'),
				s.totalKnown ? button('Tour', 'mentor.tour', 'Narrate the key moments of this run with AI') : undefined));
		}
		if (s.totalKnown) { // these show the run ahead, so they wait until the predictions are made
			parts.push(el('div', { class: 'controls' },
				button(s.unrun ? 'Show All Lines' : 'Dim Unrun Lines', 'mentor.toggleUnrun', s.unrun ? 'Stop fading the lines this test never ran' : 'Fade the lines this test never ran'),
				button('Record Again', 'mentor.recordAgain', 'Record the test again after an edit and compare')));
		}
		if (s.narration) {
			parts.push(...section('What is happening', el('div', { class: 'narration', text: s.narration })));
		}
		parts.push(...section('Values now', table(s.values, v => [el('th', { class: 'mono', scope: 'row', text: v.name }), el('td', { class: 'mono', text: v.value })], 'Variables and their values now') || el('div', { class: 'muted', text: 'No variables yet.' })));
		parts.push(...section('What the last line changed', table(s.changes, c => [el('th', { class: 'mono', scope: 'row', text: c.name }), el('td', { class: 'mono', text: c.before }), el('td', { class: 'arrow', 'aria-hidden': 'true', text: '→' }), el('td', { class: 'mono', text: c.after })], 'Variables the last line changed: before, then after') || el('div', { class: 'muted', text: 'Nothing yet.' })));
		if (s.history && s.history.length) {
			parts.push(...section('How each value got here', table(s.history, h => [el('th', { class: 'mono', text: h.name }), el('td', { class: 'mono history' }, ...h.values.map((v, i) => el('span', { class: i === h.values.length - 1 ? 'now' : 'past', title: `line ${v.line}`, text: (i ? ' → ' : '') + v.value })))], 'Each value a variable has held in this call, oldest first')));
		}
		parts.push(...section('Functions running', el('div', { class: 'stack' }, ...s.stack.map((c, i) => el('button', {
			class: 'link' + (i === s.stack.length - 1 ? ' current' : ''),
			title: `Go to step ${c.index + 1}`,
			'aria-label': `${c.func} at ${c.file} line ${c.line}${i === s.stack.length - 1 ? ', running now' : ''}. Go to step ${c.index + 1}`,
			onclick: () => send('goto', { index: c.index }),
		}, document.createTextNode(`${'\u00a0\u00a0'.repeat(i)}${i ? '└ ' : ''}${c.func} `), el('span', { class: 'muted', text: `${c.file}:${c.line}` }))))));
		if (s.comparison) {
			parts.push(...section('Since your edit', el('div', { text: s.comparison })));
		}
		root.replaceChildren(...parts);
	}

	// Re-rendering replaces the page: keep focus (and a half-typed answer) on the same control
	window.addEventListener('message', event => {
		const active = document.activeElement;
		const key = active && active !== document.body ? (active.getAttribute('aria-label') || active.textContent) + '|' + active.tagName : undefined;
		const typed = active && active.tagName === 'INPUT' && active.type === 'text' ? { value: active.value, start: active.selectionStart, end: active.selectionEnd } : undefined;
		render(event.data);
		if (key) {
			const again = [...document.querySelectorAll('button, input')].find(e => (e.getAttribute('aria-label') || e.textContent) + '|' + e.tagName === key);
			if (again) {
				again.focus();
				if (typed) {
					again.value = typed.value;
					again.setSelectionRange(typed.start, typed.end);
				}
			}
		}
	});
	send('ready');
}());
