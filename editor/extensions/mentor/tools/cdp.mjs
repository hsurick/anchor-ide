// Tiny CDP driver for the editor window: node cdp.mjs <port> <script.json>
// Script: list of [action, ...args]: ["eval", js], ["webview", js] (runs js in the first webview, with `doc` its page), ["key", key, code, keyCode, modifiers], ["type", text], ["typeSlow", text, ms], ["click", x, y], ["clickText", selector, text], ["wait", ms], ["shot", file], ["log", js]
import fs from 'fs';
const [port, scriptFile] = process.argv.slice(2);
const script = JSON.parse(fs.readFileSync(scriptFile, 'utf8'));
let target;
for (let i = 0; i < 120 && !target; i++) {
	try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url.includes('workbench')); } catch {}
	if (!target) await new Promise(r => setTimeout(r, 500));
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
// The window is in the background during checks: let the page behave as if it had focus
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
const evaluate = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
/** Moves the keyboard to the workbench itself: after a webview (Ask, the map) had it, keys would still go to that frame. */
async function focusWorkbench() {
	const doc = await send('DOM.getDocument', { depth: 1 });
	const node = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '.monaco-workbench' });
	if (node.result?.nodeId) {
		await send('DOM.setAttributeValue', { nodeId: node.result.nodeId, name: 'tabindex', value: '-1' }).catch(() => undefined);
		await send('DOM.focus', { nodeId: node.result.nodeId });
	}
}

/** Runs js in a webview: its own target, with its page in an inner frame of the same origin. `match` picks webviews by their URL ("!text": ones without it).
 *  Several can match (the Guide and Ask views share a URL): the first truthy answer wins, else the last answer. */
async function inWebview(js, match) {
	const frames = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(t => t.type === 'iframe' && t.url.startsWith('vscode-webview://') && (!match || (match.startsWith('!') ? !t.url.includes(match.slice(1)) : t.url.includes(match))));
	if (!frames.length) { return 'not found'; }
	let v;
	for (const frame of frames) {
		const fws = new WebSocket(frame.webSocketDebuggerUrl);
		await new Promise(r => fws.onopen = r);
		v = await new Promise(r => { fws.onmessage = e => r(JSON.parse(e.data).result?.result?.value); fws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const doc = document.querySelector('iframe')?.contentDocument ?? document; return (${js}); })()`, returnByValue: true } })); });
		fws.close();
		if (v) { break; }
	}
	return v;
}

for (const [action, ...args] of script) {
	if (action === 'eval' || action === 'log') { const v = await evaluate(args[0]); if (action === 'log') console.log(args[1] ?? 'value', JSON.stringify(v)); }
	else if (action === 'key') { const [key, code, keyCode, modifiers = 0] = args; for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }); }
	else if (action === 'type') await send('Input.insertText', { text: args[0] });
	// For recordings: record.mjs pauses while this file exists (["pause", file] / ["resume", file])
	else if (action === 'pause') fs.writeFileSync(args[0], '');
	else if (action === 'resume') fs.rmSync(args[0], { force: true });
	// As a person types, for recordings: one character every args[1] ms (default 40)
	else if (action === 'typeSlow') { for (const ch of args[0]) { await send('Input.insertText', { text: ch }); await new Promise(r => setTimeout(r, args[1] ?? 40)); } }
	else if (action === 'click') await click(args[0], args[1]);
	else if (action === 'clickText') {
		const box = await evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(args[0])})].find(e => e.textContent.includes(${JSON.stringify(args[1])})); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		console.log('clickText', args[1], JSON.stringify(box));
		if (box) await click(box.x, box.y);
	}
	else if (action === 'hoverClickMeta') {
		const { x, y } = await evaluate(args[0]);
		await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: 4 });
		await new Promise(r => setTimeout(r, 800));
		for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, modifiers: 4 });
	}
	else if (action === 'webview') {
		console.log('webview', JSON.stringify(await inWebview(args[0], args[1])));
	}
	else if (action === 'webviewWaitFor') {
		// Waits until js is truthy in a webview, up to args[2] ms
		const until = Date.now() + (args[2] ?? 60000); let ok = false;
		while (Date.now() < until && !(ok = await inWebview(args[0], args[1]))) await new Promise(r => setTimeout(r, 1000));
		console.log('webviewWaitFor', args[3] ?? '', ok ? 'ok' : 'TIMED OUT');
	}
	else if (action === 'palette') {
		// Runs a command by its title through the command palette, as a person would (F1, type, Enter).
		// A webview (Ask, the map) with the keyboard would swallow F1: give it back to the workbench first
		await focusWorkbench();
		for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'F1', code: 'F1', windowsVirtualKeyCode: 112, nativeVirtualKeyCode: 112 });
		await new Promise(r => setTimeout(r, 700));
		await send('Input.insertText', { text: args[0] });
		await new Promise(r => setTimeout(r, 900));
		for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
	}
	else if (action === 'waitFor') {
		// Waits until js is truthy in the workbench page, up to args[1] ms
		const until = Date.now() + (args[1] ?? 60000); let ok = false;
		while (Date.now() < until && !(ok = await evaluate(args[0]))) await new Promise(r => setTimeout(r, 500));
		console.log('waitFor', args[2] ?? '', ok ? 'ok' : 'TIMED OUT');
	}
	else if (action === 'wait') await new Promise(r => setTimeout(r, args[0]));
	else if (action === 'shot') { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(args[0], Buffer.from(r.result.data, 'base64')); console.log('shot', args[0]); }
}
ws.close();
