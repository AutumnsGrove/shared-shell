import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { shellRevision } from '../src/node.ts';

const roots: string[] = [];

function webRoot(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), 'shell-rev-'));
	roots.push(root);
	writeFileSync(join(root, 'keep.txt'), '');
	for (const [path, body] of Object.entries(files)) {
		const full = join(root, path);
		mkdirSync(join(full, '..'), { recursive: true });
		writeFileSync(full, body);
	}
	return root;
}

after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('the shell revision', () => {
	it('is a short deterministic hex digest of app.html and static/', () => {
		const root = webRoot({
			'src/app.html': '<html>a</html>',
			'static/manifest.webmanifest': '{}',
			'static/icons/192.png': 'png'
		});
		const one = shellRevision(root);
		assert.match(one, /^[0-9a-f]{12}$/);
		assert.equal(shellRevision(root), one, 'the same source must give the same digest');
	});

	it('turns over when a static file changes without changing its path', () => {
		const a = webRoot({ 'src/app.html': 'x', 'static/favicon.svg': 'one' });
		const b = webRoot({ 'src/app.html': 'x', 'static/favicon.svg': 'two' });
		assert.notEqual(shellRevision(a), shellRevision(b));
	});

	it('turns over when app.html changes', () => {
		const a = webRoot({ 'src/app.html': 'one', 'static/favicon.svg': 's' });
		const b = webRoot({ 'src/app.html': 'two', 'static/favicon.svg': 's' });
		assert.notEqual(shellRevision(a), shellRevision(b));
	});

	it('turns over when a file is added or removed, in a nested directory too', () => {
		const one = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a' });
		const two = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'static/deep/b.svg': 'b' });
		assert.notEqual(shellRevision(one), shellRevision(two));
	});

	it('does not read files outside app.html and static/', () => {
		const a = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'notes.md': 'one' });
		const b = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'notes.md': 'two' });
		assert.equal(shellRevision(a), shellRevision(b));
	});

	it('does not depend on the order a directory lists its files in', () => {
		const one = webRoot({
			'src/app.html': 'x',
			'static/a.svg': 'a',
			'static/b.svg': 'b',
			'static/c.svg': 'c'
		});
		const two = webRoot({
			'src/app.html': 'x',
			'static/c.svg': 'c',
			'static/b.svg': 'b',
			'static/a.svg': 'a'
		});
		assert.equal(shellRevision(one), shellRevision(two));
	});

	it('still digests when there is no static/ directory yet', () => {
		const root = webRoot({ 'src/app.html': '<html>a</html>' });
		assert.match(shellRevision(root), /^[0-9a-f]{12}$/);
	});
});
