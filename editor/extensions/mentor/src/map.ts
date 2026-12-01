/*---------------------------------------------------------------------------------------------
 *  The familiarity map: reads the project's files and imports into areas and edges, colors them
 *  from the private familiarity log, and shows them in a tab. Also colors files in the Explorer
 *  and tells Ask how well the person knows the file they have open.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Area, AreaScore, Edge, FamEvent, LEVEL_LABEL, Level, Placed, areaScore, areasOf, edgesOf, fileScore, importsOf, layout, loadEvents, recentChanges, suggestNext } from './familiarity';

const CODE = '**/*.{py,ts,tsx,js,jsx,mjs,cjs,go,rs,rb,java,kt,cs,php,swift,c,cc,cpp,h,hpp,vue,svelte,scala,ex,exs,dart}';
const SKIP = '**/{.venv,venv,env,node_modules,site-packages,.git,.mentor,dist,build,out,target,vendor,coverage,.next,.nuxt,__pycache__,.tox,.build,Pods}/**';

interface Model {
	root: string;
	areas: Area[];
	edges: Edge[];
	placed: Placed[];
	areaOf: Map<string, Area>;
	files: number;
	truncated: boolean;
}

export class FamiliarityMap implements vscode.FileDecorationProvider, vscode.Disposable {
	private readonly models = new Map<string, Promise<Model>>();
	private readonly events = new Map<string, FamEvent[]>();
	private panel?: vscode.WebviewPanel;
	private panelRoot?: string;
	private readonly changed = new vscode.EventEmitter<undefined>();
	readonly onDidChangeFileDecorations = this.changed.event;
	private readonly subscriptions: vscode.Disposable[] = [];
	private timer?: NodeJS.Timeout;

	/** The last file open in an editor. */
	private lastFile = vscode.window.activeTextEditor?.document.uri.scheme === 'file' ? vscode.window.activeTextEditor.document.uri : undefined;

	constructor(private readonly context: vscode.ExtensionContext, private readonly root: () => string | undefined, private readonly onReady: () => void) {
		const watcher = vscode.workspace.createFileSystemWatcher(CODE, false, true, false);
		const forget = () => {
			this.models.clear();
			this.schedule();
		};
		this.subscriptions.push(
			this.changed, watcher, watcher.onDidCreate(forget), watcher.onDidDelete(forget),
			vscode.window.registerFileDecorationProvider(this),
			vscode.commands.registerCommand('mentor.map', () => this.open()),
			vscode.commands.registerCommand('mentor.map.refresh', () => this.refresh()),
			vscode.window.onDidChangeActiveTextEditor(editor => {
				// The file you were in stays "you are here" while the map itself is the active tab
				if (editor?.document.uri.scheme === 'file') {
					this.lastFile = editor.document.uri;
				}
				if (this.panel?.visible) {
					this.schedule();
				}
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(forget),
		);
	}

	dispose(): void {
		clearTimeout(this.timer);
		this.subscriptions.forEach(d => d.dispose());
		this.panel?.dispose();
	}

	/** Something was answered, toured or written: colors may have moved. */
	refresh(): void {
		this.events.clear();
		this.changed.fire(undefined);
		this.schedule();
		this.onReady();
	}

	private schedule(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.post(), 150);
	}

	private model(root: string): Promise<Model> {
		let model = this.models.get(root);
		if (!model) {
			model = this.build(root);
			this.models.set(root, model);
			void model.then(() => {
				this.changed.fire(undefined);
				this.onReady();
			});
		}
		return model;
	}

	private async build(root: string): Promise<Model> {
		const LIMIT = 3000;
		const found = await vscode.workspace.findFiles(new vscode.RelativePattern(root, CODE), SKIP, LIMIT + 1);
		const files = found.slice(0, LIMIT).map(u => path.relative(root, u.fsPath).split(path.sep).join('/')).filter(f => !/^\.\.(\/|$)/.test(f)).sort();
		const areas = areasOf(files, path.basename(root));
		const imports = new Map<string, string[]>();
		// Read without blocking the editor: a big project has thousands of files
		const readHead = async (file: string) => {
			const handle = await fs.promises.open(path.join(root, file), 'r');
			try {
				const buffer = Buffer.alloc(20_000);
				const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
				return buffer.subarray(0, bytesRead).toString('utf8');
			} finally {
				await handle.close();
			}
		};
		const list = files.slice(0, 1500);
		for (let i = 0; i < list.length; i += 50) {
			await Promise.all(list.slice(i, i + 50).map(async file => {
				try {
					imports.set(file, importsOf(await readHead(file), file));
				} catch {
					// unreadable: it just has no edges
				}
			}));
		}
		const edges = edgesOf(areas, imports);
		const areaOf = new Map<string, Area>();
		areas.forEach(a => a.files.forEach(f => areaOf.set(f, a)));
		return { root, areas, edges, placed: layout(areas, edges), areaOf, files: files.length, truncated: found.length > LIMIT };
	}

	private eventsOf(root: string): FamEvent[] {
		let events = this.events.get(root);
		if (!events) {
			events = loadEvents(root);
			this.events.set(root, events);
		}
		return events;
	}

	/** How well the person knows the area a file is in. Undefined until the map has been read once (it then calls `onReady`). */
	private readonly ready = new Map<string, Model>();
	familiarityOf(root: string, file: string): { area: string; level: Level } | undefined {
		const model = this.ready.get(root);
		if (!model) {
			void this.model(root).then(m => this.ready.set(root, m));
			return undefined;
		}
		const area = model.areaOf.get(file);
		return area ? { area: area.name, level: areaScore(area.files, this.eventsOf(root), Date.now()).level } : undefined;
	}

	provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
		if (uri.scheme !== 'file' || !vscode.workspace.getConfiguration('mentor').get<boolean>('map.explorerColors', true)) {
			return undefined;
		}
		const root = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath;
		if (!root) {
			return undefined;
		}
		const file = path.relative(root, uri.fsPath).split(path.sep).join('/');
		const mine = this.eventsOf(root).filter(e => e.file === file);
		if (!mine.length) {
			return undefined;
		}
		// Only what has been earned gets a mark: a new project isn't painted red
		const level = fileScore(mine, Date.now()).level;
		// Not a filled dot: on a tab that means "unsaved"
		return level === 0 ? undefined : new vscode.FileDecoration(['', '◔', '◑', '✓'][level], `Anchor: ${LEVEL_LABEL[level].toLowerCase()}`, new vscode.ThemeColor(['charts.red', 'charts.orange', 'charts.yellow', 'charts.green'][level]));
	}

	async open(): Promise<void> {
		const root = this.root();
		if (!root) {
			void vscode.window.showInformationMessage('Anchor: open a folder to see its map.');
			return;
		}
		this.panelRoot = root;
		if (this.panel) {
			this.panel.reveal();
			await this.post();
			return;
		}
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		const panel = this.panel = vscode.window.createWebviewPanel('mentor.map', 'Map', vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true });
		panel.iconPath = vscode.Uri.joinPath(media, 'mentor.svg');
		const nonce = randomUUID().replace(/-/g, '');
		panel.webview.html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'map.css'))}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'map.js'))}"></script></body></html>`;
		panel.webview.onDidReceiveMessage((m: { type: string; area?: string; file?: string }) => {
			const base = this.panelRoot;
			if (m.type === 'ready') {
				void this.post();
			} else if (m.type === 'open' && m.file && base && !m.file.split('/').includes('..')) {
				void vscode.window.showTextDocument(vscode.Uri.file(path.join(base, m.file)), { viewColumn: vscode.ViewColumn.Beside, preview: true });
			} else if (m.type === 'tour' && m.area && base) {
				void this.model(base).then(model => {
					const area = model.areas.find(a => a.id === m.area);
					if (area) {
						void vscode.commands.executeCommand('mentor.walkthrough', area.id === '*other' ? `How these smaller parts of the project fit in: ${area.files.slice(0, 8).join(', ')}` : area.id === '.' ? `How the top-level files of this project work (${area.files.slice(0, 6).join(', ')})` : `How the ${area.name} area works (the ${area.id}/ folder): its main path, start to finish`);
					}
				});
			} else if (m.type === 'check') {
				void vscode.commands.executeCommand('mentor.check');
			}
		});
		panel.onDidChangeViewState(() => panel.visible ? this.schedule() : undefined);
		panel.onDidDispose(() => this.panel = undefined);
	}

	/** What the map page draws. Also used by tests. */
	async data(root: string) {
		const model = await this.model(root);
		this.ready.set(root, model);
		const events = this.eventsOf(root);
		const now = Date.now();
		const scores = new Map<string, AreaScore>(model.areas.map(a => [a.id, areaScore(a.files, events, now)]));
		const active = vscode.window.activeTextEditor?.document.uri.scheme === 'file' ? vscode.window.activeTextEditor.document.uri : this.lastFile;
		const here = active ? model.areaOf.get(path.relative(root, active.fsPath).split(path.sep).join('/'))?.id : undefined;
		const next = suggestNext(model.areas, model.edges, scores, here);
		const byFile = new Map<string, FamEvent[]>();
		events.forEach(e => byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]));
		const counts = [0, 0, 0, 0];
		model.areas.forEach(a => counts[scores.get(a.id)!.level] += a.files.length);
		return {
			type: 'map',
			project: path.basename(root),
			files: model.files,
			truncated: model.truncated,
			here,
			counts,
			areas: model.areas.map(a => {
				const p = model.placed.find(x => x.id === a.id)!;
				const s = scores.get(a.id)!;
				return {
					id: a.id, name: a.name, folder: a.id === '.' ? 'top level' : `${a.id}/`, x: p.x, y: p.y, level: s.level, label: LEVEL_LABEL[s.level], why: s.why,
					files: a.files.slice(0, 200).map(f => ({ path: f, name: f.slice(a.id === '.' ? 0 : a.id.length + 1), level: fileScore(byFile.get(f) ?? [], now).level })),
					count: a.files.length,
				};
			}),
			edges: model.edges,
			next: next && { id: next.id, name: next.name, files: next.files.length, never: scores.get(next.id)!.level === 0 },
			recent: recentChanges(model.areas, events, now),
			empty: events.length === 0,
		};
	}

	private async post(): Promise<void> {
		if (this.panel?.visible && this.panelRoot) {
			void this.panel.webview.postMessage(await this.data(this.panelRoot));
		}
	}
}
