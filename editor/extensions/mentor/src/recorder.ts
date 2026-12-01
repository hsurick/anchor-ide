/*---------------------------------------------------------------------------------------------
 *  Runs tracer/record.py on one pytest test in the user's own Python and reads back the steps.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ExecFileException, execFile } from 'child_process';
import { Step, parseSteps } from './trace';

export interface Recording {
	root: string;
	/** pytest's id: `tests/test_x.py::TestClass::test_y`. */
	nodeId: string;
	uri: vscode.Uri;
	selector: string;
	steps: Step[];
	/** The test failed or errored; the steps show what ran up to that point. */
	failed: boolean;
	/** The run hit the recorder's step limit, so the end is missing. */
	truncated: boolean;
	/** The test ran past the time limit and was stopped, so it neither passed nor failed. */
	timedOut: boolean;
	output: string;
}

export const RECORD_TIMEOUT_MS = 120_000;
// pytest prints captured output for failing tests; a chatty test must not hit the limit and get killed mid-run
const MAX_OUTPUT = 64 * 1024 * 1024;
/** The recording in progress: a new replay stops it, so two test runs never overlap. */
let running: { kill: () => void; exited: Promise<void> } | undefined;

/** Records `selector` (pytest's name for a test in `uri`). Says what went wrong and returns undefined if nothing was recorded. */
export async function recordTest(context: vscode.ExtensionContext, uri: vscode.Uri, selector: string): Promise<Recording | undefined> {
	const folder = vscode.workspace.getWorkspaceFolder(uri);
	if (!folder) {
		void vscode.window.showErrorMessage('Anchor: the test file must be inside the open folder.');
		return undefined;
	}
	if (!await trusted('Recording a test runs this project\'s code')) {
		return undefined;
	}
	await vscode.workspace.saveAll(false); // record what is on screen, not the last save
	// The recorder writes real paths (symlinks resolved, like /tmp -> /private/tmp), so the root must be one too
	const root = fs.realpathSync(folder.uri.fsPath);
	const nodeId = `${path.relative(root, fs.realpathSync(uri.fsPath)).split(path.sep).join('/')}::${selector}`;
	const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-')), 'trace.jsonl');
	const tracer = context.asAbsolutePath(path.join('tracer', 'record.py'));
	const python = pythonPath(folder, uri.fsPath);

	let cancelled = false;
	// A test still running from an earlier replay is stopped, and this one waits for it to exit (at most 5 seconds)
	if (running) {
		const previous = running;
		previous.kill();
		await Promise.race([previous.exited, new Promise(resolve => setTimeout(resolve, 5000))]);
	}
	const result = await vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Notification, title: `Anchor: recording ${selector}…`, cancellable: true },
		(_progress, token) => new Promise<{ err: ExecFileException | null; output: string }>(resolve => {
			const child = execFile(python, [tracer, out, nodeId], { cwd: root, maxBuffer: MAX_OUTPUT, timeout: RECORD_TIMEOUT_MS },
				(err, stdout, stderr) => {
					if (running === stop) {
						running = undefined;
					}
					resolve({ err, output: `${stdout}\n${stderr}`.trim() });
				});
			const stop = { kill: () => { cancelled = true; child.kill(); }, exited: new Promise<void>(done => child.once('exit', () => done())) };
			running = stop;
			token.onCancellationRequested(() => {
				stop.kill();
			});
		}));

	let steps: Step[] = [];
	try {
		steps = fs.existsSync(out) ? parseSteps(fs.readFileSync(out, 'utf8')) : [];
	} finally {
		fs.rmSync(path.dirname(out), { recursive: true, force: true });
	}
	if (cancelled) {
		return undefined;
	}
	if (steps.length === 0) {
		const missing = result.err?.code === 'ENOENT' || /No module named '?pytest/.test(result.output);
		const detail = missing
			? `Python "${python}" was not found or has no pytest. Set up a .venv with pytest for this project, or choose a Python that has it.`
			: result.output.split('\n').slice(-5).join('\n') || result.err?.message || 'no output';
		const choice = await vscode.window.showErrorMessage(`Anchor: nothing was recorded. ${detail}`, ...(missing ? ['Set Up Python', 'Choose a Python'] : []));
		if (choice === 'Set Up Python') {
			await vscode.commands.executeCommand('mentor.setupPython');
		} else if (choice) {
			await vscode.commands.executeCommand('workbench.action.openSettings', 'mentor.pythonPath');
		}
		return undefined;
	}
	// A failing test is still worth replaying: it shows how the code got to the failure
	const timedOut = !!result.err?.killed;
	const failed = !!result.err && !timedOut;
	return { root, nodeId, uri, selector, steps, failed, timedOut, truncated: result.output.includes('mentor: trace truncated'), output: result.output };
}

/**
 * The Python that runs the project's tests: our setting, then the Python add-on's, then a venv in the folders
 * from the test file up to the workspace root (a monorepo's backend/.venv), then python3.
 */
export function pythonPath(folder: vscode.WorkspaceFolder, testFile?: string): string {
	const own = vscode.workspace.getConfiguration('mentor', folder).get<string>('pythonPath');
	const msPython = vscode.workspace.getConfiguration('python', folder).get<string>('defaultInterpreterPath');
	const bin = process.platform === 'win32' ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
	const dirs: string[] = [];
	const inside = (dir: string) => {
		const relative = path.relative(folder.uri.fsPath, dir);
		return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
	};
	for (let dir = testFile ? path.dirname(testFile) : folder.uri.fsPath; inside(dir); dir = path.dirname(dir)) {
		dirs.push(dir);
		if (dir === folder.uri.fsPath || dir === path.dirname(dir)) {
			break;
		}
	}
	const venv = dirs.flatMap(dir => ['.venv', 'venv'].map(name => path.join(dir, name, bin))).find(candidate => fs.existsSync(candidate));
	const chosen = own || (msPython && msPython !== 'python' ? msPython : '') || venv || (process.platform === 'win32' ? 'python' : 'python3');
	return chosen.replace('${workspaceFolder}', folder.uri.fsPath);
}

/** Running the project's code needs a trusted folder. Asks for it if needed; true once trusted. */
export async function trusted(why: string): Promise<boolean> {
	if (vscode.workspace.isTrusted) {
		return true;
	}
	const choice = await vscode.window.showWarningMessage(`Anchor: ${why}, so the folder must be trusted first.`, 'Trust Folder');
	if (!choice) {
		return false;
	}
	// The trust page opens without waiting for the decision: carry on once the folder is trusted (or give up after 2 minutes)
	const granted = new Promise<boolean>(resolve => {
		const listener = vscode.workspace.onDidGrantWorkspaceTrust(() => {
			listener.dispose();
			resolve(true);
		});
		setTimeout(() => {
			listener.dispose();
			resolve(vscode.workspace.isTrusted);
		}, 120_000);
	});
	await vscode.commands.executeCommand('workbench.trust.manage');
	if (!await granted) {
		void vscode.window.showInformationMessage('Anchor: once you trust the folder, try again.');
		return false;
	}
	return true;
}
