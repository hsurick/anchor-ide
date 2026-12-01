/*---------------------------------------------------------------------------------------------
 *  The pure parts of Ask: reading Claude Code's stream, finding where an answer points in the code,
 *  spotting VibeWise checkpoints, and the instructions Claude Code is given. No vscode here, so it is unit tested.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import { CHAT_DIAGRAM_RULE } from './diagram';

/** The show_diagram tool as Claude Code names it: MCP server "mentor", tool "show_diagram". */
export const DIAGRAM_TOOL = 'mcp__mentor__show_diagram';
import { CHAT_WALKTHROUGH_RULE } from './walk';

export type Level = 'beginner' | 'intermediate' | 'advanced';
export type Checkpoint = 'build' | 'design' | 'implementation';

/** One thing worth showing from a line of `claude -p --output-format stream-json --include-partial-messages`. */
export type StreamEvent =
	| { kind: 'session'; sessionId: string; /** Whether our show_diagram server started, when it was asked for. */ diagramTool?: string }
	| { kind: 'text'; text: string }
	/** A tool call has begun (its input still arriving): "Drawing a diagram…" can show while Claude writes it. */
	| { kind: 'toolStart'; name: string }
	| { kind: 'tools'; tools: { name: string; input: Record<string, unknown> }[] }
	| { kind: 'done'; sessionId?: string; isError: boolean; result: string; denied: string[] };

export function parseStreamLine(line: string): StreamEvent | undefined {
	let data: any;
	try {
		data = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (data?.type === 'system' && data.subtype === 'init' && typeof data.session_id === 'string') {
		const mentor = Array.isArray(data.mcp_servers) ? data.mcp_servers.find((s: any) => s?.name === 'mentor') : undefined;
		return { kind: 'session', sessionId: data.session_id, ...(mentor ? { diagramTool: String(mentor.status) } : {}) };
	}
	if (data?.type === 'stream_event' && data.event?.type === 'content_block_delta' && data.event.delta?.type === 'text_delta') {
		return { kind: 'text', text: String(data.event.delta.text ?? '') };
	}
	if (data?.type === 'stream_event' && data.event?.type === 'content_block_start' && data.event.content_block?.type === 'tool_use') {
		return { kind: 'toolStart', name: String(data.event.content_block.name) };
	}
	// Tool calls are read from the finished assistant message, where their input is complete
	if (data?.type === 'assistant' && Array.isArray(data.message?.content)) {
		const tools = data.message.content.filter((c: any) => c?.type === 'tool_use').map((c: any) => ({ name: String(c.name), input: c.input ?? {} }));
		return tools.length ? { kind: 'tools', tools } : undefined;
	}
	if (data?.type === 'result') {
		return {
			kind: 'done',
			sessionId: data.session_id,
			isError: !!data.is_error || data.subtype !== 'success',
			result: typeof data.result === 'string' ? data.result : '',
			denied: Array.isArray(data.permission_denials) ? data.permission_denials.map((d: any) => `${d?.tool_name ?? 'a tool'}${typeof d?.tool_input?.file_path === 'string' ? ` ${d.tool_input.file_path}` : ''}`) : [],
		};
	}
	return undefined;
}

/** A short line for the chat while Claude Code works: "Reading cart.py". */
export function toolLabel(name: string, input: Record<string, unknown>, root: string): string {
	const file = typeof input.file_path === 'string' ? (/^\.\.([\\/]|$)/.test(path.relative(root, input.file_path)) ? path.basename(input.file_path) : path.relative(root, input.file_path)) || path.basename(input.file_path) : undefined;
	switch (name) {
		case 'Read': return `Reading ${file ?? 'a file'}`;
		case 'Grep': return `Searching for "${input.pattern}"`;
		case 'Glob': return `Looking for files: ${input.pattern}`;
		case 'Edit': case 'MultiEdit': return `Editing ${file ?? 'a file'}`;
		case 'Write': return `Writing ${file ?? 'a file'}`;
		case 'TodoWrite': return 'Planning';
		case 'ToolSearch': return 'Getting a tool ready';
		case DIAGRAM_TOOL: return `Drawing a diagram${typeof input.title === 'string' ? `: ${input.title.slice(0, 60)}` : ''}`;
		case 'Task': case 'Agent': return 'Looking into it';
		default: return `Using ${name}`;
	}
}

/** The text a tool call wrote into a file, to remember who wrote which lines. */
export function writtenText(input: Record<string, unknown>): string {
	if (typeof input.content === 'string') {
		return input.content;
	}
	if (typeof input.new_string === 'string') {
		return input.new_string;
	}
	return Array.isArray(input.edits) ? input.edits.map((e: any) => typeof e?.new_string === 'string' ? e.new_string : '').join('\n') : '';
}

/** Files a finished tool call changed. */
export function editedFile(name: string, input: Record<string, unknown>): string | undefined {
	return ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name) && typeof input.file_path === 'string' ? input.file_path : undefined;
}

export interface Pointer { file: string; start: number; end: number }

/** `[[src/cart.py:12-15]]` or `[[cart.py:6]]` in an answer: places it points at in the real code. */
export function codePointers(text: string): Pointer[] {
	const found: Pointer[] = [];
	for (const m of text.matchAll(/\[\[(?<file>[^\]\n:]+):(?<start>\d+)(?:-(?<end>\d+))?\]\]/g)) {
		const start = Number(m.groups!.start);
		const end = Math.max(start, Number(m.groups!.end ?? start));
		if (start > 0 && !found.some(p => p.file === m.groups!.file && p.start === start && p.end === end)) {
			found.push({ file: m.groups!.file.trim(), start, end });
		}
	}
	return found;
}

/**
 * The test command an Implementation report suggests: a line "**✦ Run tests:** `npm test -- cart`" at its end, outside any
 * code block or quote (a quoted file can't suggest one). Claude sometimes adds a short note after it ("one test is meant
 * to fail"), so up to two plain lines may follow, none of them a quote or another heading. Printable ASCII only, so what
 * is shown is what the shell gets.
 */
export function testCommandOf(text: string): string | undefined {
	const lines = text.replace(/\r/g, '').replace(/^```[\s\S]*?^```/gm, '').split('\n').map(l => l.trim()).filter(Boolean);
	const run = /^(?:\*\*)?✦\s*Run tests:?(?:\*\*)?:?\s*`(?<command>[^`]{1,300})`\s*$/i;
	const at = lines.findLastIndex(l => run.test(l));
	const after = at >= 0 ? lines.slice(at + 1) : [];
	if (at < 0 || after.length > 2 || after.some(l => /^(>|#|\*\*✦|✦|```|~~~)/.test(l) || l.length > 300)) {
		return undefined;
	}
	const m = run.exec(lines[at]);
	const command = m?.groups!.command.trim();
	return command && /^[\x20-\x7e]+$/.test(command) ? command : undefined;
}

/** A Python test command run with the project's own Python (its venv), which the editor's PATH may not have: `pytest x` → `.venv/bin/python -m pytest x`. */
export function withPython(command: string, python: string): string {
	if (/^python3?$/.test(python)) {
		return command;
	}
	const exe = /[\s"'$`\\]/.test(python) ? `'${python.replace(/'/g, `'\\''`)}'` : python;
	return command.replace(/^(?:py\.test|pytest)(?=\s|$)/, `${exe} -m pytest`).replace(/^python3?(?=\s|$)/, exe);
}

/** Test runners a plain suggestion may start with. The rest of the command may only be names, paths and simple flags. */
const RUNNERS = /^(?:(?:npm|pnpm|yarn|bun)(?: run)? test|npx (?:jest|vitest|mocha)|(?:'[^']*python[\d.]*'|\S*python[\d.]*) -m (?:pytest|unittest)|pytest|go test|cargo test|node --test|deno test|dotnet test|mvn test|\.?\/?gradlew? test|(?:bundle exec )?rspec|mix test|swift test|php(?:unit| vendor\/bin\/phpunit)|ctest)(?=\s|$)/;

/**
 * Why a suggested command needs a careful read, or undefined for a plain test command. The person approves the exact
 * text either way; this makes anything but a known test runner with plain arguments stand out (CLAUDE.md or a file
 * Claude read could have asked for it).
 */
export function commandWarning(command: string): string | undefined {
	const runner = RUNNERS.exec(command);
	if (!runner) {
		return 'It isn\'t a test runner the editor knows, so check what it does before running it.';
	}
	const rest = command.slice(runner[0].length);
	if (/[^\w ./:=@,+-]/.test(rest)) {
		return 'It chains, redirects, quotes or expands something (; & | < > $ ` quotes), so it can do more than run tests.';
	}
	// Flags that load other code into the test run
	if (/(^|\s)(-p|-r|--(require|reporter|loader|import|config|setup\w*|plugins?|rootdir|exec|eval|globalSetup)\b)/.test(rest)) {
		return 'It passes a flag that loads other code into the test run.';
	}
	return undefined;
}

/**
 * The checkpoint an answer ends on: a heading line "**✦ Implementation checkpoint: ...**" in its last section (after
 * the last "---"). Not one quoted in a code block or a "> " quote, or mentioned in a sentence: an answer that talks
 * about checkpoints, or quotes a file that has one, must never get an Approve button.
 */
export function checkpointOf(text: string): Checkpoint | undefined {
	// Code blocks (``` or ~~~, indented or not, closed or not) and "> " quotes don't count
	const lines: string[] = [];
	let fence: string | undefined;
	for (const line of text.replace(/\r/g, '').split('\n')) {
		const m = /^\s*(```|~~~)/.exec(line);
		if (m) {
			fence = fence === undefined ? m[1] : fence === m[1] ? undefined : fence;
			continue;
		}
		if (fence === undefined && !/^\s*>/.test(line)) {
			lines.push(line);
		}
	}
	// A heading is its own section: the first line, or right after a "---" rule (as Claude is told to write it)
	let last: Checkpoint | undefined;
	let afterRule = true;
	for (const line of lines) {
		if (!line.trim()) {
			continue;
		}
		const m = /^\s*(?:#+\s*)?(?:\*\*)?\s*✦\s*(?<kind>Build|Design|Implementation) checkpoint\b/i.exec(line);
		if (m && afterRule) {
			last = m.groups!.kind.toLowerCase() as Checkpoint;
		} else if (/^\s*(?:#+\s*)?(?:\*\*)?\s*✦\s*Implementation report\b/i.test(line)) {
			last = undefined; // the code was already written: nothing left to approve
		}
		afterRule = /^\s*(---|\*\*\*)\s*$/.test(line);
	}
	return last;
}

/** What Claude Code is told on top of its own instructions. */
export function systemPrompt(opts: { level: Level; askFirst: boolean; familiarity?: string }): string {
	const lines = [
		'You are running inside Anchor IDE, a code editor that helps junior developers understand code, much of it written by AI agents. The person talks to you in its Ask panel.',
		`Their level: ${opts.level}. Beginner means more grounding and plain words; intermediate means more attention to how pieces interact; advanced means short answers that examine assumptions.`,
		'Point at the real code instead of pasting it. Cite lines as [[relative/path:12]] or [[relative/path:12-15]], with paths relative to the working folder and line numbers checked by reading the file. The editor turns each citation into a highlight on those lines. Quote code only when it is a line or two.',
		...(opts.familiarity ? [opts.familiarity] : []),
		// A guess asked for and then answered in the same reply teaches nothing (seen with real Claude)
		...(opts.askFirst
			? ['Explain the new, ask about the known: something the person has not seen gets explained first; something they have seen gets a question first.',
				'Ask first: for a question that is about learning (how or why code works), first ask what they think, in one short question, and end your reply there: no answer, preview or hints in the same reply. Answer straight away when they say "just tell me", ask a factual lookup, or are clearly stuck.']
			: ['Answer directly. Do not ask for their guess or what they think before answering, and never ask a question and then answer it in the same reply.']),
		'Keep answers short: a few sentences, then offer to go deeper. Plain words, no hype.',
		'Never reveal an answer the editor is checking: if the person says they are predicting a value or answering a quiz, help them think instead of telling them.',
	];
	lines.push(CHAT_WALKTHROUGH_RULE, CHAT_DIAGRAM_RULE);
	lines.push(
		'One chat, no modes. A question about code (what, how, why) gets an answer, never a change. When the person asks you to build, add, change or fix something, follow VibeWise ("You build. AI writes."): the person owns the design and you write the code they agreed to. If you can\'t tell whether they want a change, ask.',
		'When building: invite their approach before offering one, and wait. Follow their reasoning, not a hidden plan of your own. Explain unfamiliar concepts with a "**Concept**" or "**Why this matters**" callout, then let them decide. Flag concrete errors and risks.',
		'When building, use these checkpoints, each as its own section that starts with a line "---" and then a bold heading in exactly this form:',
		'"**✦ Build checkpoint: <what to decide>**" asks how they would approach it.',
		'"**✦ Design checkpoint: <summary>**" summarises the agreed design and tradeoffs, separating their decisions from details you propose; the editor shows Confirm and Discuss buttons.',
		'"**✦ Implementation checkpoint: <summary>**" lists the exact files and changes you are ready to make; the editor shows Approve and Write and Discuss buttons.',
		'End your message right after a checkpoint and wait. Never write a checkpoint heading when answering a question, and don\'t quote one.',
		'Your Edit and Write tools are switched off on purpose until the person clicks Approve and Write on an Implementation checkpoint; on that turn they are switched on. So when you are ready to change code, never say you cannot edit and never ask them to paste code in: write the Implementation checkpoint (the exact files and changes), end your message, and wait. Even when they say "just do it" or "go straight to the implementation", that means: skip the earlier checkpoints and write the Implementation checkpoint now.',
		'After writing code, give a short "**✦ Implementation report**": what changed, where, how the key code works, and why it fits the design. The editor then offers a change tour of what you wrote, so keep the report brief.',
		'You cannot run commands. Look for the project\'s tests before deciding there are none (files like test_*.py, *_test.go, *.test.ts or *.spec.js, or a tests/ folder, and the test script in package.json). If there are tests for the code you changed (even if none checks the new part yet), end the report with a line in exactly this form, as its very last line (put any note about the tests before it): "**✦ Run tests:** `<command>`", one command run from the project folder that runs those tests, with nothing chained or redirected (no ; && | >). The editor shows it to the person, who decides whether to run it, and the result comes back to you only if they ask. Otherwise say that no tests were run.',
		'When the person has approved (their message says so) and your Edit and Write tools are on, make exactly the changes in the checkpoint, then give the Implementation report.',
	);
	return lines.join('\n');
}

/**
 * Tools Claude Code may use in one turn. Commands and the web stay off: nothing to approve them with, and a file in
 * the project could ask for them. With `files`, edits are allowed to those files only, enforced by Claude Code itself:
 * an edit anywhere else is refused, even if something Claude read tells it to make one.
 */
export function toolFlags(write: boolean, files?: string[]): string[] {
	// show_diagram is our own tool (diagramServer.ts): it only checks a diagram; it can't read, write or run anything
	const read = ['Read', 'Grep', 'Glob', 'TodoWrite', 'Task', DIAGRAM_TOOL];
	const edit = ['Edit', 'MultiEdit', 'Write'];
	const never = ['Bash', 'WebFetch', 'WebSearch', 'NotebookEdit'];
	if (write && files?.length) {
		return ['--allowedTools', ...read, ...files.flatMap(f => edit.map(tool => `${tool}(${f})`)), '--disallowedTools', ...never];
	}
	return write
		? ['--allowedTools', ...read, ...edit, '--disallowedTools', ...never, '--permission-mode', 'acceptEdits']
		: ['--allowedTools', ...read, '--disallowedTools', ...edit, ...never];
}

const CODE_EXTENSIONS = 'py|ts|tsx|js|jsx|mjs|cjs|json|go|rs|rb|java|kt|kts|cs|php|swift|c|cc|cpp|h|hpp|m|mm|vue|svelte|css|scss|less|html|md|txt|yml|yaml|toml|ini|cfg|xml|sql|sh|dart|lua|ex|exs|erl|hs|ml|scala|r|jl|zig|pl|gradle|tf|proto|graphql|fs|clj|elm';

/**
 * The files an Implementation checkpoint names: its pointers, and paths written in it. Only plain relative paths,
 * never in a folder starting with "." (.git hooks, editor tasks, CI and Claude settings can run commands later).
 * A name in backticks with no folder counts only with a known extension, or when `exists` says it's a real file:
 * `cart.total` is code, not a file.
 */
export function planFiles(text: string, exists: (file: string) => boolean = () => false): string[] {
	const found = new Set<string>();
	for (const p of codePointers(text)) {
		found.add(p.file);
	}
	// Any language: a path in backticks counts whatever its extension, or a well-known file with none
	for (const m of text.matchAll(/`((?:[\w.-]+\/)*(?:[\w-]+\.[A-Za-z][\w]{0,9}|Dockerfile|Makefile|Gemfile|Rakefile|Procfile))`/g)) {
		const known = new RegExp(`\\.(${CODE_EXTENSIONS})$|^(Dockerfile|Makefile|Gemfile|Rakefile|Procfile)$`).test(m[1]);
		if (m[1].includes('/') || known || exists(m[1])) {
			found.add(m[1]);
		}
	}
	for (const m of text.matchAll(new RegExp(`(?<![\\w./-])((?:[\\w-]+\\/)*[\\w-]+\\.(?:${CODE_EXTENSIONS}))(?![\\w/-])`, 'g'))) {
		found.add(m[1]);
	}
	return [...found].map(f => f.replace(/^\.\//, '')).filter(f => /^[\w./-]+$/.test(f) && !f.startsWith('/') && !f.split('/').some(part => part === '..' || part.startsWith('.')));
}

/** What the person's message says about where they are, without pasting the code. */
export function contextNote(ctx: { file?: string; selection?: [number, number] }): string {
	if (!ctx.file) {
		return '';
	}
	const where = ctx.selection ? (ctx.selection[0] === ctx.selection[1] ? `, line ${ctx.selection[0]} selected` : `, lines ${ctx.selection[0]} to ${ctx.selection[1]} selected`) : '';
	return `(The person has ${ctx.file} open${where}.)\n\n`;
}
