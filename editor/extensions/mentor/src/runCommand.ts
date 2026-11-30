/*---------------------------------------------------------------------------------------------
 *  Runs one command the person approved (a test command Build suggested), in the project folder.
 *  Claude never runs it: the editor does, once per click. Output is capped and credentials are hidden.
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, spawn } from 'child_process';
import { redactDiff } from './diff';

export interface RunResult { code: number | null; output: string; ms: number; timedOut?: boolean; stopped?: boolean }

const KEEP = 20_000;

/** Runs `command` through the shell in `cwd`. Never rejects. `onStart` gets a stop function. */
export function runCommand(command: string, cwd: string, opts: { timeoutMs?: number; onStart?: (stop: () => void) => void } = {}): Promise<RunResult> {
	return new Promise(resolve => {
		const started = Date.now();
		let out = '';
		let child: ChildProcess;
		let timedOut = false, stopped = false;
		// CI=1: test runners don't wait in watch mode; no colour codes in the output
		const env = { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' };
		try {
			// Its own process group, so stopping it also stops what it started (a test runner's workers)
			child = spawn(command, { cwd, shell: true, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
		} catch (err) {
			resolve({ code: null, output: `Could not start it: ${err instanceof Error ? err.message : err}`, ms: 0 });
			return;
		}
		const signal = (sig: NodeJS.Signals) => {
			try {
				if (process.platform !== 'win32' && child.pid) {
					process.kill(-child.pid, sig);
				} else {
					child.kill(sig);
				}
			} catch {
				// already gone
			}
		};
		// Asked to stop, then made to: a command that ignores SIGTERM still ends
		const kill = () => {
			signal('SIGTERM');
			setTimeout(() => signal('SIGKILL'), 3000).unref();
		};
		const add = (chunk: Buffer) => {
			out += chunk.toString('utf8');
			// The end of the output is where test runners put the summary and the failures
			if (out.length > KEEP * 2) {
				out = out.slice(-KEEP);
			}
		};
		child.stdout?.on('data', add);
		child.stderr?.on('data', add);
		const timer = setTimeout(() => { timedOut = true; kill(); }, opts.timeoutMs ?? 300_000);
		opts.onStart?.(() => { stopped = true; kill(); });
		child.on('error', err => { out += `\n${err.message}`; });
		let done = false;
		const finish = (code: number | null) => {
			if (done) {
				return;
			}
			done = true;
			clearTimeout(timer);
			const cut = out.length > KEEP ? `[earlier output cut]\n${out.slice(-KEEP)}` : out;
			resolve({ code, output: redactDiff(cut.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')).trimEnd(), ms: Date.now() - started, timedOut: timedOut || undefined, stopped: stopped || undefined });
		};
		child.on('close', finish);
		// Something it started may keep the output open after it exits: don't wait for that for long
		child.on('exit', code => setTimeout(() => finish(code), 2000).unref());
	});
}
