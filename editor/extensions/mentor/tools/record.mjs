// Records the editor window (only it, over CDP) while something else drives it: node record.mjs <port> <frames dir> <stop file>
// Saves a JPEG every 250 ms until the stop file appears: none while <frames dir>.pause exists
// (a wait for Claude), so a video shows the work, not the waiting. tools/feature-video.sh turns the frames into an MP4 and a GIF.
import fs from 'fs';
const [port, dir, stop] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url.includes('workbench'));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
let frame = 0;
while (!fs.existsSync(stop)) {
	if (fs.existsSync(`${dir}.pause`)) { await new Promise(r => setTimeout(r, 250)); continue; }
	const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
	if (r.result?.data) { fs.writeFileSync(`${dir}/frame${String(frame++).padStart(5, '0')}.jpg`, Buffer.from(r.result.data, 'base64')); }
	await new Promise(r => setTimeout(r, 250));
}
ws.close();
console.log(`${frame} frames`);
