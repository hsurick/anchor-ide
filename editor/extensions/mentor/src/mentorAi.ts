/*---------------------------------------------------------------------------------------------
 *  Asking Claude Code for something the editor will show (a tour, the groups of a change, questions,
 *  a read of an answer): consent first, one progress notice, and the same locked-down process as Ask.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ChildProcess } from 'child_process';
import { runClaude } from './claude';

export class MentorAi {
	constructor(private readonly context: vscode.ExtensionContext) { }

	off(): boolean {
		return vscode.workspace.getConfiguration('mentor.ai').get<string>('provider', 'claude') === 'off';
	}

	model(): string {
		// mentor.ai.model names a Codex model when Codex does the replay help: Claude Code mustn't be given it
		const ai = vscode.workspace.getConfiguration('mentor.ai');
		return vscode.workspace.getConfiguration('mentor.ask').get<string>('model', '') || (ai.get<string>('provider', 'claude') === 'claude' ? ai.get<string>('model', '') : '') || 'sonnet';
	}

	level(): string {
		const level = vscode.workspace.getConfiguration('mentor.ask').get<string>('level', 'beginner');
		return ['beginner', 'intermediate', 'advanced'].includes(level) ? level : 'beginner';
	}

	/** The folder Claude Code works in: the open file's, else the first one. */
	root(): string | undefined {
		const active = vscode.window.activeTextEditor?.document.uri;
		const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
		return folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined;
	}

	/** True once the person has agreed, in this folder, to Claude Code reading it. Says why not otherwise. */
	async allowed(): Promise<boolean> {
		if (!this.root()) {
			void vscode.window.showInformationMessage('Mentor: open a folder first, so Claude knows which code you mean.');
			return false;
		}
		// Claude Code reads the project's files and CLAUDE.md, which an untrusted folder may have written to steer it
		if (!vscode.workspace.isTrusted) {
			void vscode.commands.executeCommand('workbench.trust.manage');
			void vscode.window.showInformationMessage('Mentor: trust this folder first. This lets Claude Code read the project\'s files.');
			return false;
		}
		if (this.off()) {
			const choice = await vscode.window.showInformationMessage('Mentor: AI is switched off.', 'Choose an AI Tool');
			if (choice) {
				await vscode.commands.executeCommand('workbench.action.openSettings', 'mentor.ai.provider');
			}
			return false;
		}
		if (this.context.workspaceState.get<boolean>('mentor.askAllowed') || !vscode.workspace.getConfiguration('mentor.ai').get<boolean>('confirmBeforeSending', true)) {
			return true;
		}
		const choice = await vscode.window.showWarningMessage('Use your Claude Code in this folder?', {
			modal: true,
			detail: 'Ask, walkthroughs, change tours and the understanding check run your own Claude Code login here. To answer, it reads files in this folder (and your uncommitted changes) and sends them to Claude, which counts against your subscription. Values that look like passwords or keys are hidden from changes first. It can\'t run commands or hooks, or use the web, and it changes files only after you click Approve and Write on a plan.',
		}, 'Allow in This Folder');
		if (choice) {
			await this.context.workspaceState.update('mentor.askAllowed', true);
		}
		return !!choice;
	}

	/**
	 * One read-only turn, with a progress notice the person can cancel. Returns the reply text, or undefined
	 * after telling the person what went wrong. `resume` answers from a copy of that session, leaving it untouched.
	 */
	async ask(title: string, prompt: string, opts: { root?: string; resume?: string; quiet?: boolean; /** Show progress, but no error: the caller has a fallback. */ noErrorToast?: boolean } = {}): Promise<string | undefined> {
		const cwd = opts.root ?? this.root();
		if (!cwd) {
			return undefined;
		}
		const run = (token?: vscode.CancellationToken) => {
			let child: ChildProcess | undefined;
			token?.onCancellationRequested(() => child?.kill());
			return runClaude({ cwd, prompt, model: this.model(), resume: opts.resume, fork: !!opts.resume, ephemeral: true, onStart: c => child = c, timeoutMs: 240_000 })
				.then(result => ({ result, cancelled: !!token?.isCancellationRequested }));
		};
		const { result, cancelled } = opts.quiet ? await run() : await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, (_p, token) => run(token));
		if (cancelled) {
			return undefined;
		}
		if (result.error || !result.text.trim()) {
			if (!opts.quiet && !opts.noErrorToast) {
				void vscode.window.showErrorMessage(`Mentor: ${result.error ?? 'Claude Code gave no answer.'}`);
			}
			return undefined;
		}
		return result.text;
	}
}
