/*---------------------------------------------------------------------------------------------
 *  Code Mentor: the built-in add-on. Everything the product does lives here, except drawing
 *  between lines and over code, which needs the editor core (src/vs/workbench/contrib/mentor).
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

export function activate(_context: vscode.ExtensionContext) {
	return { ready: true };
}

export function deactivate() { }
