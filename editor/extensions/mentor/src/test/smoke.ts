// End-to-end check inside the real editor. Drives sessions through the same commands a person uses
// and compares what happened against expected values. Run it with ../test.sh (see docs/dev.md).

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('codementor.mentor');
	assert.ok(extension, 'the mentor add-on is not built in');
	await extension.activate();

	const product = JSON.parse(fs.readFileSync(path.join(vscode.env.appRoot, 'product.json'), 'utf8'));
	const result: Record<string, unknown> = {
		appName: vscode.env.appName.replace(/ Dev$/, ''), // running from source adds "Dev"
		store: product.extensionsGallery?.serviceUrl,
		copilotLoaded: !!vscode.extensions.getExtension('GitHub.copilot-chat'),
		aiHiddenByDefault: vscode.workspace.getConfiguration('chat').inspect('disableAIFeatures')?.defaultValue,
	};

	assert.deepStrictEqual(result, {
		appName: 'Code Mentor',
		store: 'https://open-vsx.org/vscode/gallery',
		copilotLoaded: false,
		aiHiddenByDefault: true,
	});
}
