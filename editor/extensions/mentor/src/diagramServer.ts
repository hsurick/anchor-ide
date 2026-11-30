/*---------------------------------------------------------------------------------------------
 *  The show_diagram tool, as a tiny MCP server Claude Code starts for each Ask turn (stdio, one JSON message per line).
 *  It only checks the diagram and answers "shown" or what to fix: the add-on reads the tool call from Claude Code's
 *  own stream and draws it. No network, no files, nothing else. Run by the editor's own Node (ELECTRON_RUN_AS_NODE).
 *--------------------------------------------------------------------------------------------*/

import { DIAGRAM_TOOL_DESCRIPTION, DIAGRAM_TOOL_SCHEMA, diagramFrom, diagramProblems } from './diagram';

interface Request { jsonrpc: '2.0'; id?: number | string; method: string; params?: any }

/** The answer to one message, or nothing for a notification. */
export function answer(message: Request): object | undefined {
	if (message.id === undefined) {
		return undefined;
	}
	const reply = (result: object) => ({ jsonrpc: '2.0', id: message.id, result });
	switch (message.method) {
		case 'initialize':
			return reply({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mentor', version: '1.0.0' } });
		case 'ping':
			return reply({});
		case 'tools/list':
			return reply({ tools: [{ name: 'show_diagram', description: DIAGRAM_TOOL_DESCRIPTION, inputSchema: DIAGRAM_TOOL_SCHEMA }] });
		case 'tools/call': {
			if (message.params?.name !== 'show_diagram') {
				return { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'Unknown tool' } };
			}
			const input = message.params?.arguments;
			const problems = diagramProblems(input);
			if (!diagramFrom(input, 'check')) {
				return reply({ isError: true, content: [{ type: 'text', text: `Not drawn. Fix and call show_diagram again: ${problems.join(' ') || 'it needs at least one box in "nodes" and one step with "text".'}` }] });
			}
			const left = problems.length ? ` Left out: ${problems.join(' ')}` : '';
			return reply({ content: [{ type: 'text', text: `Shown to the person as a stepped diagram they click through.${left} Don't describe it again in prose; a sentence about what to notice is enough.` }] });
		}
		default:
			return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Unknown method ${message.method}` } };
	}
}

// Started as a program (not when the unit test imports it)
if (require.main === module) {
	let buffer = '';
	process.stdin.setEncoding('utf8');
	process.stdin.on('data', (chunk: string) => {
		buffer += chunk;
		let nl: number;
		while ((nl = buffer.indexOf('\n')) >= 0) {
			const line = buffer.slice(0, nl).trim();
			buffer = buffer.slice(nl + 1);
			if (!line) {
				continue;
			}
			let message: Request;
			try {
				message = JSON.parse(line);
			} catch {
				process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
				continue;
			}
			let out: object | undefined;
			try {
				out = answer(message);
			} catch (err) {
				// Always answer a request, or Claude Code waits for it until its tool timeout
				out = message.id === undefined ? undefined : { jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: `Not drawn: ${err instanceof Error ? err.message : err}. Check the shape and call show_diagram again.` }] } };
			}
			if (out) {
				process.stdout.write(JSON.stringify(out) + '\n');
			}
		}
	});
	process.stdin.on('end', () => process.exit(0));
}
