// Ask: the chat panel. Gets the conversation from the add-on and draws it; everything typed or clicked goes back.
// Text from Claude is drawn with textContent through a small Markdown reader: never as HTML.
(function () {
	const vscode = acquireVsCodeApi();
	const root = document.getElementById('root');
	const send = (type, extra) => vscode.postMessage({ type, ...extra });
	let state;
	let draft = (vscode.getState() || {}).draft || '';

	// Shared with the diagram card (diagram.js): building elements, and bold, code and [[file:12]] pointers in a line
	const el = window.MentorDiagram.el;
	const inline = text => window.MentorDiagram.inline(text, p => send('point', p));
	/** The step each diagram is on, kept across redraws and restarts. */
	const steps = (vscode.getState() || {}).steps || {};
	const save = () => vscode.setState({ draft, steps });
	/** Cards kept across redraws, so a redraw doesn't cut a step's animation or lose a wide diagram's scroll. */
	const cards = new Map();

	// ---- Markdown: the parts Claude uses in short answers ----

	function markdown(text) {
		const blocks = [];
		const lines = text.replace(/\r/g, '').split('\n');
		for (let i = 0; i < lines.length;) {
			const line = lines[i];
			const fence = /^(\s*)(```|~~~)/.exec(line);
			if (fence) {
				// A fence may be indented under a list item: its lines lose that indent, and it ends at the same fence
				const [, indent, mark] = fence;
				const code = [];
				for (i++; i < lines.length && !lines[i].trimStart().startsWith(mark); i++) { code.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i].trimStart()); }
				i++;
				blocks.push(el('pre', {}, el('code', { text: code.join('\n') })));
			} else if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
				const ordered = /^\s*\d+\./.test(line);
				const list = el(ordered ? 'ol' : 'ul');
				// A numbered list split by a code block goes on from its own number, not from 1
				if (ordered && parseInt(line.trim(), 10) > 1) { list.start = parseInt(line.trim(), 10); }
				for (; i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]); i++) { list.appendChild(el('li', {}, inline(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '')))); }
				blocks.push(list);
			} else if (/^\s*\|.*\|\s*$/.test(line)) {
				const table = el('table');
				for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
					if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) { continue; }
					const cells = lines[i].trim().slice(1, -1).split('|');
					table.appendChild(el('tr', {}, cells.map(c => el(table.childElementCount ? 'td' : 'th', {}, inline(c.trim())))));
				}
				blocks.push(table);
			} else if (/^#{1,4}\s/.test(line)) {
				blocks.push(el('p', { class: 'heading' }, inline(line.replace(/^#+\s/, ''))));
				i++;
			} else if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
				blocks.push(el('hr'));
				i++;
			} else if (!line.trim()) {
				i++;
			} else {
				const para = [];
				for (; i < lines.length && lines[i].trim() && !/^(\s*(```|~~~)|\s*([-*]|\d+\.)\s+|\s*\||#{1,4}\s|\s*---\s*$)/.test(lines[i]); i++) { para.push(lines[i]); }
				const p = el('p', { class: /✦/.test(para[0]) ? 'checkpoint-title' : '' });
				para.forEach((l, n) => { if (n) { p.appendChild(el('br')); } p.append(...inline(l)); });
				blocks.push(p);
			}
		}
		return blocks;
	}

	// ---- The panel ----

	function chips(s) {
		const c = s.context || {};
		return el('div', { class: 'chips' },
			c.file ? el('span', { class: 'chip', title: 'Ask knows which file you have open' }, c.file.split('/').pop()) : el('span', { class: 'chip muted' }, 'no file open'),
			c.selection ? el('span', { class: 'chip' }, c.selection[0] === c.selection[1] ? `line ${c.selection[0]} selected` : `lines ${c.selection[0]} to ${c.selection[1]} selected`) : undefined,
			s.familiarity ? el('button', { class: `chip fam fam${s.familiarity.level}`, title: 'How well you know this area, from what you have answered and toured. Ask adapts to it. Click to open the map.', onclick: () => send('command', { command: 'mentor.map' }) }, `${s.familiarity.area}: ${s.familiarity.label}`) : undefined,
			el('button', { class: 'chip level', title: 'How much Ask explains. Click to change.', onclick: () => send('level') }, `Level: ${s.level}`),
		);
	}

	function header(s) {
		return el('div', { class: 'header' },
			el('div', { class: 'row' },
				// Building: a plan is being agreed, checkpoint by checkpoint; Claude writes only after Approve and Write
				s.building ? el('span', { class: 'chip building', title: 'Building with Claude: you decide the design; nothing is written until you click Approve and Write' }, '✦ Building') : el('span'),
				el('span', { class: 'header-actions' },
					el('button', { class: 'icon', title: 'Recent chats in this folder', 'aria-label': 'Recent chats', onclick: () => send('history') }, 'Recent'),
					el('button', { class: 'icon', title: 'New chat (this one is kept in Recent)', 'aria-label': 'New chat', onclick: () => send('new') }, '+ New'))),
			chips(s));
	}

	function starters(s) {
		const c = s.context || {};
		const file = c.file ? c.file.split('/').pop() : undefined;
		const ask = text => () => send('send', { text });
		const run = (command, ...args) => () => send('command', { command, args });
		// Walkthroughs and tours run in the code itself; the rest are chat
		const items = [file && ['Walk me through this file', run('mentor.walkthrough', `How ${c.file} works`)],
			c.selection && ['Explain the selected lines', ask(`Explain lines ${c.selection[0]} to ${c.selection[1]} of ${c.file}.`)],
			['Build something with me', run('mentor.ask.build')],
			['Tour my changes', run('mentor.changeTour')],
			file && ['Quiz me on this file', run('mentor.quiz')],
			file && ['Bug hunt in this function', run('mentor.bugHunt')],
			['Check my change before a pull request', run('mentor.check')],
			['Show me the map', run('mentor.map')]];
		return el('div', { class: 'empty' },
			el('p', { class: 'muted' }, 'Ask anything about this code, or build something the VibeWise way: you decide how it works, and Claude writes it only after you approve the plan.'),
			el('div', { class: 'section-label' }, 'Start something'),
			el('div', { class: 'starters' }, items.filter(Boolean).map(([label, action]) => el('button', { onclick: action }, label))),
			el('label', { class: 'askfirst' },
				el('input', { type: 'checkbox', checked: s.askFirst, onchange: () => send('askFirst') }),
				'Ask me first',
				el('span', { class: 'muted' }, ': on learning questions, Ask asks what you think before answering, and diagrams ask you to guess each step')));
	}

	function message(m, last, s, index) {
		if (m.role === 'user') { return el('div', { class: 'msg user' }, m.text); }
		const body = el('div', { class: 'msg assistant' });
		if (m.steps && m.steps.length) {
			body.appendChild(el('details', { class: 'steps', open: last && s.busy && !m.text },
				el('summary', {}, last && s.busy && !m.text ? m.steps[m.steps.length - 1] + '…' : `${m.steps.length} step${m.steps.length > 1 ? 's' : ''}`),
				el('ul', {}, m.steps.map(t => el('li', { text: t })))));
		}
		if (m.text) { body.append(...markdown(m.text)); }
		else if (last && s.busy && !(m.steps && m.steps.length)) { body.appendChild(el('p', { class: 'muted thinking' }, 'Thinking…')); }
		if (m.files && m.files.length) {
			body.appendChild(el('div', { class: 'files' }, 'Changed: ', m.files.map(f => el('button', { class: 'pointer', onclick: () => send('point', { file: f, start: 1, end: 1 }) }, f.split(/[\\/]/).pop()))));
		}
		if (m.preparing) { body.appendChild(el('p', { class: 'muted thinking' }, 'Preparing a walkthrough in the code…')); }
		for (const diagram of m.diagrams || []) {
			const id = diagram.id;
			if (!cards.has(id)) {
				cards.set(id, window.MentorDiagram.card(diagram, {
					step: steps[id] || 0,
					onStep: step => { steps[id] = step; save(); send('diagramStep', { id, step }); },
					onPoint: p => send('point', p),
					onOpen: (step, predict) => send('diagramOpen', { id, step, predict }),
					onAsk: step => send('diagramWhy', { id, step }),
					// Ask me first also means: guess before each arrow is drawn
					predict: !!(state && state.askFirst),
				}));
			}
			body.appendChild(cards.get(id));
		}
		if (m.drawing) { body.appendChild(el('p', { class: 'muted thinking' }, 'Drawing a diagram…')); }
		if (m.notice) { body.appendChild(el('p', { class: 'muted' }, m.notice)); }
		if (m.walk) {
			body.appendChild(el('div', { class: 'walk-card' },
				el('div', { class: 'walk-title' }, `Walkthrough: ${m.walk.title}`),
				el('div', { class: 'muted small' }, `${m.walk.stops} stops in ${m.walk.files} file${m.walk.files === 1 ? '' : 's'}, shown in the code itself`),
				m.walk.running ? el('p', { class: 'muted small' }, 'Running in the code now. Use the bar under the code to move through it.') : el('button', { class: 'primary', onclick: () => send('walk', { index }) }, 'Start the Walkthrough')));
		}
		if (m.canTour && !(last && s.busy)) {
			body.appendChild(el('button', { class: 'tour', title: 'A change tour of what Claude just wrote: grouped by intent, with its reasoning for each part', onclick: () => send('tourOfChange', { index }) }, 'Walk Me Through What Claude Wrote'));
		}
		if (m.suggest) { body.appendChild(runSuggestion(m.suggest, index, s)); }
		if (m.run) { body.appendChild(runCard(m.run, index, s)); }
		if (m.error) { body.appendChild(el('p', { class: 'error' }, m.error)); }
		return body;
	}

	/** Claude suggested a test command: the person sees exactly what would run, and runs it (once) or not. */
	function runSuggestion(sg, index, s) {
		return el('div', { class: 'card run' },
			el('div', { class: 'card-title' }, 'Run the tests?'),
			el('p', { class: 'muted' }, 'Claude suggests this command. The editor runs it once in your project folder if you click Run; Claude can\'t run it.'),
			el('pre', { class: 'command', text: sg.command }),
			sg.warning ? el('p', { class: 'warn' }, `Read it carefully: ${sg.warning}`) : undefined,
			el('div', { class: 'row' },
				el('button', { class: 'primary', disabled: s.locked || undefined, onclick: () => send('runTests', { index, text: sg.command }) }, 'Run It Once'),
				el('button', { onclick: () => send('runDismiss', { index }) }, 'Not Now')));
	}

	/** A run: going, or its result. A failure's output is for the person to read first; Claude sees it only if they ask. */
	function runCard(r, index, s) {
		if (r.running) {
			return el('div', { class: 'card run' },
				el('div', { class: 'card-title' }, 'Running the tests…'),
				el('pre', { class: 'command', text: r.command }));
		}
		const secs = r.ms !== undefined ? ` in ${(r.ms / 1000).toFixed(1)}s` : '';
		const verdict = r.timedOut ? 'Stopped after 5 minutes' : r.stopped ? 'Stopped' : r.code === 0 ? `Passed${secs}` : `Failed${secs} (exit code ${r.code})`;
		return el('div', { class: `card run ${r.failed ? 'failed' : 'passed'}` },
			el('div', { class: 'card-title' }, verdict),
			el('pre', { class: 'command', text: r.command }),
			el('details', { open: r.failed || undefined },
				el('summary', {}, 'Output'),
				el('pre', { class: 'output', text: r.output || '(no output)' })),
			r.failed && !s.busy ? el('div', { class: 'row' },
				el('span', { class: 'muted small' }, r.code === 127 ? 'The command wasn\'t found on this computer: is it installed, or does the project need its environment set up?' : 'Read it first: which test failed, and on which line?'),
				el('button', { disabled: s.locked || undefined, onclick: () => send('runAsk', { index }) }, 'Ask Claude Why It Failed')) : undefined);
	}

	function checkpointCard(kind) {
		const act = action => () => send('checkpoint', { action });
		const discuss = () => { const box = document.querySelector('textarea'); box.focus(); };
		if (kind === 'implementation') {
			return el('div', { class: 'card' },
				el('div', { class: 'card-title' }, 'Implementation checkpoint'),
				el('p', { class: 'muted' }, 'Nothing is written yet. Approve to let Claude write the changes above. Files it changes are listed afterwards.'),
				el('div', { class: 'row' },
					el('button', { class: 'primary', onclick: act('approve') }, 'Approve and Write'),
					el('button', { onclick: discuss }, 'Discuss'),
					el('button', { class: 'link', title: 'Writes this plan now, like Approve and Write, and tells Claude not to stop at checkpoints for the rest of this task', onclick: act('skip') }, 'Approve, and Don\'t Stop Again')));
		}
		if (kind === 'design') {
			return el('div', { class: 'card' },
				el('div', { class: 'card-title' }, 'Design checkpoint'),
				el('div', { class: 'row' },
					el('button', { class: 'primary', onclick: act('confirm') }, 'Confirm and Continue'),
					el('button', { onclick: discuss }, 'Discuss')));
		}
		return el('div', { class: 'card hint' }, el('span', { class: 'muted' }, 'Your turn: say how you would approach it, in your own words.'));
	}

	function composer(s) {
		const disabled = s.busy || s.locked || s.noFolder || s.off;
		const box = el('textarea', {
			rows: 3, 'aria-label': 'Message to Ask',
			placeholder: s.locked === 'check' ? 'Finish the understanding check first' : s.locked ? 'Answer the waiting prediction first' : s.noFolder ? 'Open a folder to ask about its code' : s.off ? 'AI is switched off (mentor.ai.provider)' : s.building ? 'Answer the checkpoint, or ask about it' : 'Ask anything, or describe what to build',
			oninput: e => { draft = e.target.value; save(); },
			onkeydown: e => {
				if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
					e.preventDefault();
					if (!disabled && draft.trim()) { send('send', { text: draft }); draft = ''; save(); }
				}
			},
		});
		box.value = draft;
		if (disabled) { box.setAttribute('disabled', ''); }
		return el('div', { class: 'composer' },
			s.locked ? el('p', { class: 'lock' }, s.locked === 'check' ? 'An understanding check is open. Ask is paused so the answers are your own.' : 'A replay is waiting for your prediction. Ask is paused so it can\'t give the answer away.') : undefined,
			// A way forward, not just a greyed-out box
			s.noFolder ? el('p', { class: 'lock' }, 'Ask works on the code in a folder. ', el('button', { class: 'link', onclick: () => send('command', { command: 'workbench.action.files.openFolder' }) }, 'Open Folder'))
				: s.off ? el('p', { class: 'lock' }, 'AI is switched off. ', el('button', { class: 'link', onclick: () => send('command', { command: 'mentor.chooseAi' }) }, 'Choose an AI Tool')) : undefined,
			box,
			el('div', { class: 'row' },
				el('span', { class: 'muted small' }, 'Reads files · writes only after you approve a plan'),
				s.busy
					? el('button', { onclick: () => send('stop') }, 'Stop')
					: el('button', { class: 'primary', disabled: disabled || undefined, onclick: () => { if (draft.trim()) { send('send', { text: draft }); draft = ''; save(); } } }, 'Send')));
	}

	// Following the newest message unless the person scrolled up. Kept here, not measured, while the view is hidden (it has no height then)
	let pinned = true;
	new ResizeObserver(() => { const m = document.querySelector('.messages'); if (m && pinned) { m.scrollTop = m.scrollHeight; } }).observe(document.body);

	function render(s) {
		const list = document.querySelector('.messages');
		const before = list ? list.scrollTop : 0;
		const atBottom = list && list.clientHeight ? list.scrollHeight - list.scrollTop - list.clientHeight < 40 : pinned;
		const focused = document.activeElement && document.activeElement.tagName === 'TEXTAREA';
		// A button that redraws the page (a diagram's Next) keeps the keyboard focus
		const key = document.activeElement && document.activeElement.getAttribute('data-key');
		// Kept cards are moved into the new page: their sideways scroll comes with them, and an arrow already drawn isn't drawn again
		const scrolls = [...cards.values()].map(card => { card.querySelectorAll('.dg-node, .dg-edge').forEach(n => n.classList.add('still')); const pic = card.querySelector('.dg-pic'); return [pic, pic && pic.scrollLeft]; });
		const messages = el('div', { class: 'messages', role: 'log', 'aria-live': 'polite' },
			s.messages.length ? s.messages.map((m, i) => message(m, i === s.messages.length - 1, s, i)) : starters(s),
			s.checkpoint ? checkpointCard(s.checkpoint) : undefined);
		root.replaceChildren(el('div', { class: 'ask' }, header(s), messages, composer(s)));
		if (atBottom) { messages.scrollTop = messages.scrollHeight; } else if (list) { messages.scrollTop = before; }
		pinned = atBottom;
		messages.addEventListener('scroll', () => { if (messages.clientHeight) { pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40; } });
		for (const [pic, left] of scrolls) { if (pic && left) { pic.scrollLeft = left; } }
		if (focused) { const box = document.querySelector('textarea'); if (!box.disabled) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }
		else if (key) { const again = [...document.querySelectorAll('[data-key]')].find(b => b.getAttribute('data-key') === key); if (again) { again.focus(); } }
	}

	window.addEventListener('message', e => {
		if (e.data.type === 'state') {
			state = e.data;
			const live = new Set(state.messages.flatMap(m => (m.diagrams || []).map(d => d.id)));
			for (const id of [...cards.keys()]) { if (!live.has(id)) { cards.delete(id); } }
			for (const id of Object.keys(steps)) { if (!live.has(id)) { delete steps[id]; } }
			render(state);
		}
		else if (e.data.type === 'diagramStep') { steps[e.data.id] = e.data.step; save(); const card = cards.get(e.data.id); if (card) { card.setStep(e.data.step); } }
		else if (e.data.type === 'focusInput') {
			const box = document.querySelector('textarea');
			if (e.data.text && !draft.trim()) { draft = e.data.text; save(); if (box) { box.value = draft; } }
			if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
		}
	});
	send('ready');
}());
