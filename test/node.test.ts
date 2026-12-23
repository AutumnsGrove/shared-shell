import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildRevision } from '../src/node.ts';

const roots: string[] = [];

function webRoot(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), 'shell-rev-'));
	roots.push(root);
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

describe('the build revision', () => {
	it('is a short deterministic hex digest of src/, static/ and the config', () => {
		const root = webRoot({
			'src/app.html': '<html>a</html>',
			'src/routes/+page.svelte': '<h1>one</h1>',
			'static/manifest.webmanifest': '{}',
			'vite.config.ts': 'export default {}'
		});
		const one = buildRevision(root);
		assert.match(one, /^[0-9a-f]{12}$/);
		assert.equal(buildRevision(root), one, 'the same source must give the same digest');
	});

	it('turns over when a source file changes, so SvelteKit reports the new app version', () => {
		// The regression Sepia#113 review found: a digest over app.html and static/ alone leaves a
		// source-only release reporting the old version in _app/version.json.
		const a = webRoot({ 'src/routes/+page.svelte': '<h1>one</h1>', 'static/a.svg': 'a' });
		const b = webRoot({ 'src/routes/+page.svelte': '<h1>two</h1>', 'static/a.svg': 'a' });
		assert.notEqual(buildRevision(a), buildRevision(b));
	});

	it('turns over when app.html, a static file, the config or the tsconfig changes', () => {
		const base = {
			'src/app.html': 'x',
			'static/favicon.svg': 'one',
			'vite.config.ts': 'a',
			'tsconfig.json': '{}'
		};
		const baseRev = buildRevision(webRoot(base));
		assert.notEqual(buildRevision(webRoot({ ...base, 'src/app.html': 'y' })), baseRev);
		assert.notEqual(buildRevision(webRoot({ ...base, 'static/favicon.svg': 'two' })), baseRev);
		assert.notEqual(buildRevision(webRoot({ ...base, 'vite.config.ts': 'b' })), baseRev);
		assert.notEqual(buildRevision(webRoot({ ...base, 'tsconfig.json': '{"a":1}' })), baseRev);
	});

	it('turns over when a file is added or removed, in a nested directory too', () => {
		const one = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a' });
		const two = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'static/deep/b.svg': 'b' });
		assert.notEqual(buildRevision(one), buildRevision(two));
	});

	it('ignores files that do not feed the build', () => {
		const a = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'notes.md': 'one' });
		const b = webRoot({ 'src/app.html': 'x', 'static/a.svg': 'a', 'notes.md': 'two' });
		assert.equal(buildRevision(a), buildRevision(b));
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
		assert.equal(buildRevision(one), buildRevision(two));
	});

	it('still digests when there is no static/ directory yet', () => {
		const root = webRoot({ 'src/app.html': '<html>a</html>' });
		assert.match(buildRevision(root), /^[0-9a-f]{12}$/);
	});
});
