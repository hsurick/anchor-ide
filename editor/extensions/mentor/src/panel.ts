/*---------------------------------------------------------------------------------------------
 *  The Mentor side panel: where the replay is, the question waiting, what changed, the calls in progress.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

/** What the panel draws. Built by the add-on from the session; null-ish fields are left out. */
export interface PanelState {
	test?: string;
	[key: string]: unknown;
}

export class MentorPanel implements vscode.WebviewViewProvider {
	static readonly viewId = 'mentor.panel';
	private view?: vscode.WebviewView;
	private state: PanelState = {};

	constructor(private readonly extensionUri: vscode.Uri, private readonly onGoTo: (index: number) => void, private readonly walk: () => unknown = () => undefined) { }

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
		const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.css'));
		const js = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.js'));
		view.webview.html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
		view.webview.onDidReceiveMessage((message: { type: string; command?: string; index?: number; args?: unknown[] }) => {
			if (message.type === 'ready') {
				this.post();
			} else if (message.type === 'command' && message.command?.startsWith('mentor.')) {
				void vscode.commands.executeCommand(message.command, ...(message.args ?? []));
			} else if (message.type === 'goto' && typeof message.index === 'number') {
				this.onGoTo(message.index);
			}
		});
		view.onDidDispose(() => this.view = undefined);
	}

	update(state: PanelState): void {
		this.state = state;
		this.post();
	}

	/** Brings the panel into view without taking focus from the code, with the file tree beside it to show where each step is. */
	async reveal(): Promise<void> {
		// The tree follows the open file, so a jump to another file shows where it went
		await vscode.commands.executeCommand('workbench.view.explorer').then(() => vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), () => undefined);
		if (this.view?.visible) {
			return;
		}
		if (this.view) {
			this.view.show(true);
		} else {
			await vscode.commands.executeCommand(`${MentorPanel.viewId}.focus`).then(() => vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), () => undefined);
		}
	}

	private post(): void {
		// A walkthrough in progress takes the panel over
		void this.view?.webview.postMessage({ ...this.state, walk: this.walk() });
	}
}
