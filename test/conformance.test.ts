import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shellConformance } from '../src/conformance.ts';
import type { Policy } from '../src/core.ts';

const POLICY: Policy = { cachePrefix: 'app-shell-', dataPaths: ['/api', '/healthz'] };

/** Runs a suite the way node:test would, collecting the failures instead of stopping at the first. */
function run(policy: Policy): { name: string; error?: Error }[] {
	return shellConformance(policy).map(({ name, fn }) => {
		try {
			fn();
			return { name };
		} catch (error) {
			return { name, error: error as Error };
		}
	});
}

describe('the conformance kit', () => {
	it('passes every case for a policy that follows the rule', () => {
		const results = run(POLICY);
		assert.ok(results.length >= 10, `expected a full kit, got ${results.length} cases`);
		const failed = results.filter((r) => r.error);
		assert.deepEqual(
			failed.map((r) => `${r.name}: ${r.error?.message}`),
			[]
		);
	});

	it('returns plain descriptors that both node:test and vitest can hand to it()', () => {
		for (const conformanceCase of shellConformance(POLICY)) {
			assert.equal(typeof conformanceCase.name, 'string');
			assert.equal(typeof conformanceCase.fn, 'function');
		}
	});

	it('fails the case about data paths when the app forgot one', () => {
		const failed = run({ cachePrefix: 'app-shell-', dataPaths: ['/api'] }).filter((r) => r.error);
		assert.ok(failed.some((r) => /healthz/.test(r.error!.message)), 'no case named the missing path');
	});

	it('fails when the app has no cache prefix', () => {
		const failed = run({ cachePrefix: '', dataPaths: ['/api', '/healthz'] }).filter((r) => r.error);
		assert.ok(failed.some((r) => /cache prefix/.test(r.name)), 'no case named the missing prefix');
		// An empty prefix would also make every other app's cache look like ours to a miss.
		assert.ok(
			failed.some((r) => /fallback caches/.test(r.error!.message)),
			'an empty prefix must fail the previous-build case too'
		);
	});
});
