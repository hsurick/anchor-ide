// Saves every frame the editor window paints while running one action, to catch flicker a 4-a-second recording misses:
// node paint-frames.mjs <port> <frames dir> <js to run in the workbench> [ms to keep capturing, default 1500]
import fs from 'fs';
const [port, dir, js, ms = '1500'] = process.argv.slice(2);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url.includes('workbench'));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(); let n = 0; const t0 = Date.now();
ws.onmessage = e => {
	const m = JSON.parse(e.data);
	if (m.method === 'Page.screencastFrame') {
		fs.writeFileSync(`${dir}/f${String(n++).padStart(4, '0')}-${Date.now() - t0}ms.jpg`, Buffer.from(m.params.data, 'base64'));
		ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
	}
	pending.get(m.id)?.(m); pending.delete(m.id);
};
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
await send('Page.startScreencast', { format: 'jpeg', quality: 70, everyNthFrame: 1 });
await new Promise(r => setTimeout(r, 400));
console.log('action', JSON.stringify((await send('Runtime.evaluate', { expression: js, returnByValue: true })).result?.result?.value));
await new Promise(r => setTimeout(r, +ms));
await send('Page.stopScreencast');
ws.close();
console.log(`${n} frames`);
