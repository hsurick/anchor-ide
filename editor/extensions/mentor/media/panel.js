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
				el('div', { class: 'recent' }, ...data.recent.map(r => el('div', { class: 'stack', title: 'Replay this test again, with new questions' },
					el('div', { onclick: () => send('command', { command: 'mentor.replayRecord', args: [r.file] }) },
						document.createTextNode(`↻ ${r.test.split('::').pop()} `), el('span', { class: 'muted', text: `${r.score} · ${r.when}` }))))),
				el('div', { class: 'controls' }, button('All Sessions', 'mentor.history')))) : []),
			...(data && data.extra ? data.extra.map(line => el('p', { class: 'muted', text: line })) : []),
		));
	}

	function table(rows, cells) {
		if (!rows.length) { return undefined; }
		const t = el('table');
		for (const row of rows) { t.appendChild(el('tr', {}, ...cells(row))); }
		return t;
	}

	function render(s) {
		if (!s || !s.test) { idle(s); return; }
		const parts = [];
		parts.push(el('div', { class: 'position', text: s.test }));
		parts.push(el('div', { class: 'muted', text: `Step ${s.index + 1} of ${s.total} · ${s.func}() · ${s.file}:${s.line}${s.event === 'return' ? ' · returning' : ''}` }));
		const slider = el('input', { type: 'range', min: '0', max: String(s.total - 1), value: String(s.index), 'aria-label': 'Step' });
		slider.addEventListener('change', () => send('goto', { index: Number(slider.value) }));
		parts.push(slider);
		parts.push(el('div', { class: 'controls' },
			button('◀', 'mentor.prev', 'Back one step (Alt+[)'),
			button('Next ▶', 'mentor.next', 'Next step (Alt+])', true),
			button('Over', 'mentor.over', 'Next line in this call (Alt+\\)'),
			button('Out', 'mentor.out', 'Finish this call (Alt+Shift+\\)'),
			button('Stop', 'mentor.stop', 'Stop (Esc)')));
		if (s.failure) {
			parts.push(el('div', { class: 'failure' },
				el('div', { class: 'q', text: 'This test failed' }),
				...s.failure.errors.map(line => el('div', { class: 'mono', text: line })),
				s.failure.at >= 0 && s.index !== s.failure.at ? el('div', { class: 'controls' }, button('Jump to the Failure', 'mentor.toFailure')) : undefined));
		}
		if (s.score) {
			parts.push(el('div', { class: 'score muted', text: s.score }));
		}
		if (s.question) {
			parts.push(el('div', { class: 'question' }, el('div', { class: 'q', text: s.question }), button('Answer', 'mentor.next', 'Type your prediction', true)));
		}
		if (s.verdict) {
			parts.push(el('div', { class: s.verdict.correct ? 'right' : 'wrong', text: s.verdict.text }));
		}
		if (s.canExplain) {
			parts.push(el('div', { class: 'controls' },
				s.verdict && !s.verdict.correct ? button('Why?', 'mentor.explain', 'Explain with AI why the real value is what it is', false, [s.verdict.index]) : undefined,
				button(s.question ? 'Hint' : 'Explain', 'mentor.explain', s.question ? 'A hint from AI that does not give the answer away' : 'Explain this line with AI'),
				button('Tour', 'mentor.tour', 'Narrate the key moments of this run with AI')));
		}
		parts.push(el('div', { class: 'controls' },
			button('Dim Unrun Lines', 'mentor.toggleUnrun', 'Fade the lines this test never ran (after your predictions)'),
			button('Record Again', 'mentor.recordAgain', 'Record the test again after an edit and compare')));
		if (s.narration) {
			parts.push(...section('What is happening', el('div', { class: 'narration', text: s.narration })));
		}
		parts.push(...section('Values now', table(s.values, v => [el('th', { class: 'mono', text: v.name }), el('td', { class: 'mono', text: v.value })]) || el('div', { class: 'muted', text: 'No variables yet.' })));
		parts.push(...section('What the last line changed', table(s.changes, c => [el('th', { class: 'mono', text: c.name }), el('td', { class: 'mono', text: c.before }), el('td', { class: 'arrow', text: '→' }), el('td', { class: 'mono', text: c.after })]) || el('div', { class: 'muted', text: 'Nothing yet.' })));
		if (s.history && s.history.length) {
			parts.push(...section('How each value got here', table(s.history, h => [el('th', { class: 'mono', text: h.name }), el('td', { class: 'mono history' }, ...h.values.map((v, i) => el('span', { class: i === h.values.length - 1 ? 'now' : 'past', title: `line ${v.line}`, text: (i ? ' → ' : '') + v.value })))])));
		}
		parts.push(...section('Calls in progress', el('div', { class: 'stack' }, ...s.stack.map((c, i) => el('div', {
			class: i === s.stack.length - 1 ? 'current' : '',
			title: `Go to step ${c.index + 1}`,
			onclick: () => send('goto', { index: c.index }),
		}, document.createTextNode(`${'\u00a0\u00a0'.repeat(i)}${i ? '└ ' : ''}${c.func}() `), el('span', { class: 'muted', text: `${c.file}:${c.line}` }))))));
		if (s.comparison) {
			parts.push(...section('Since your edit', el('div', { text: s.comparison })));
		}
		root.replaceChildren(...parts);
	}

	window.addEventListener('message', event => render(event.data));
	send('ready');
}());
