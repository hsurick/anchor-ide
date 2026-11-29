// Records a short demo of a prediction session: node demo-video.mjs <port> <frames dir>
// Drives the window over CDP (Cmd+P, the code lens, Alt+], typing answers when the box appears)
// while saving a JPEG frame every 200 ms. tools/demo-video.sh turns the frames into an MP4.
import fs from 'fs';
const [port, dir] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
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
const evaluate = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const key = async (key, code, keyCode, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }); };
const typeSlowly = async text => { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(180); } };
let frame = 0, recording = true;
const capture = (async () => {
	while (recording) {
		const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 75 });
		fs.writeFileSync(`${dir}/frame${String(frame++).padStart(4, '0')}.jpg`, Buffer.from(r.result.data, 'base64'));
		await sleep(200);
	}
})();
await sleep(5000);
await key('p', 'KeyP', 80, 4); await sleep(600); await typeSlowly('test_calc.py'); await sleep(400); await key('Enter', 'Enter', 13); await sleep(2000);
const lens = await evaluate(`(() => { const a = [...document.querySelectorAll('.codelens-decoration a')].find(e => e.textContent.includes('Replay')); const r = a.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lens.x, y: lens.y }); await sleep(500);
for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: lens.x, y: lens.y, button: 'left', clickCount: 1 });
await sleep(3500);
// Predictions: a wrong first answer, then the right ones
const answers = ['2', '1', '1', '9', '6'];
for (let i = 0, a = 0; i < 40; i++) {
	const boxOpen = await evaluate(`(() => { const w = document.querySelector('.quick-input-widget'); return !!w && getComputedStyle(w).display !== 'none'; })()`);
	const ended = await evaluate(`[...document.querySelectorAll('.statusbar-item')].some(e => e.textContent.includes('18/18'))`);
	if (ended) { break; }
	if (boxOpen && a < answers.length) {
		await sleep(1200); await typeSlowly(answers[a++]); await sleep(500); await key('Enter', 'Enter', 13); await sleep(1800);
	} else {
		await key(']', 'BracketRight', 221, 1); await sleep(1000);
	}
}
await sleep(2500);
recording = false; await capture;
ws.close();
console.log(`${frame} frames`);
