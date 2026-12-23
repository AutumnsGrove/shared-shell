import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	shellSetup,
	shellWorker,
	type ShellCache,
	type ShellCaches,
	type ShellEnv,
	type ShellWorkerOptions,
	type WorkerScope
} from '../src/worker.ts';
import { buildKey, cacheName } from '../src/core.ts';

const ORIGIN = 'https://app.test';
const PREFIX = 'app-shell-';

const OPTIONS: ShellWorkerOptions = {
	cachePrefix: PREFIX,
	dataPaths: ['/api', '/healthz'],
	version: 'digest-b',
	immutable: ['/_app/immutable/chunks/build-b.js'],
	assets: ['/favicon.svg', '/manifest.webmanifest']
};

const SETUP = shellSetup(OPTIONS);

/** One cache that behaves like the real one where it matters: a `Vary` header refuses a match unless asked. */
class FakeCache implements ShellCache {
	entries = new Map<string, { response: Response; vary: boolean }>();
	private readonly network: FakeNetwork;
	constructor(network: FakeNetwork) {
		this.network = network;
	}
	async match(key: string, options?: { ignoreVary?: boolean }): Promise<Response | undefined> {
		const hit = this.entries.get(key);
		if (!hit) return undefined;
		if (hit.vary && !options?.ignoreVary) return undefined;
		return hit.response.clone();
	}
	async put(key: string, response: Response): Promise<void> {
		this.entries.set(key, { response: response.clone(), vary: response.headers.has('vary') });
	}
	async addAll(keys: readonly string[]): Promise<void> {
		const responses: [string, Response][] = [];
		for (const key of keys) {
			const response = await this.network.reply(key);
			// The real Cache.addAll rejects the whole batch if any response is not ok.
			if (!response.ok) throw new TypeError(`addAll: ${key} (${response.status})`);
			responses.push([key, response]);
		}
		for (const [key, response] of responses) await this.put(key, response);
	}
}

class FakeNetwork {
	calls: string[] = [];
	fail = false;
	async fetch(input: string | Request): Promise<Response> {
		const key = typeof input === 'string' ? new URL(input, ORIGIN).pathname : new URL(input.url).pathname;
		this.calls.push(key);
		return this.reply(key);
	}
	async reply(key: string): Promise<Response> {
		if (this.fail) return new Response('down', { status: 503 });
		return new Response(`body:${key}`, {
			status: 200,
			headers: { 'content-type': 'text/plain', vary: 'Accept-Encoding' }
		});
	}
}

class FakeCaches implements ShellCaches {
	caches = new Map<string, FakeCache>();
	/** Creation order, as CacheStorage.keys() promises. */
	order: string[] = [];
	private readonly network: FakeNetwork;
	constructor(network: FakeNetwork) {
		this.network = network;
	}
	async open(name: string): Promise<ShellCache> {
		if (!this.caches.has(name)) {
			this.caches.set(name, new FakeCache(this.network));
			this.order.push(name);
		}
		return this.caches.get(name)!;
	}
	async keys(): Promise<string[]> {
		return [...this.order];
	}
	async delete(name: string): Promise<boolean> {
		this.order = this.order.filter((key) => key !== name);
		return this.caches.delete(name);
	}
	seed(name: string, entries: Record<string, string>): void {
		const cache = new FakeCache(this.network);
		for (const [key, body] of Object.entries(entries)) {
			cache.entries.set(key, { response: new Response(body), vary: false });
		}
		this.caches.set(name, cache);
		this.order.push(name);
	}
}

interface Handler {
	(event: { request: Request; respondWith(response: Promise<Response>): void; waitUntil(work: Promise<unknown>): void }): void;
}

class FakeScope {
	listeners = new Map<string, Handler>();
	skipped = false;
	claimed = false;
	location = { origin: ORIGIN };
	clients = {
		claim: async () => {
			this.claimed = true;
		}
	};
	async skipWaiting(): Promise<void> {
		this.skipped = true;
	}
	addEventListener(type: string, handler: Handler): void {
		this.listeners.set(type, handler);
	}
}

function harness(options: ShellWorkerOptions = OPTIONS) {
	const network = new FakeNetwork();
	const caches = new FakeCaches(network);
	const scope = new FakeScope();
	const env: ShellEnv = { caches, fetch: (input) => network.fetch(input), scope };
	shellWorker(options, env);
	const work: Promise<unknown>[] = [];
	const fire = (type: string, request?: { method?: string; url?: string; mode?: string; range?: boolean }) => {
		const listener = scope.listeners.get(type);
		assert.ok(listener, `no ${type} listener registered`);
		let responded: Promise<Response> | undefined;
		const req = request
			? ({
					url: request.url ?? `${ORIGIN}/`,
					method: request.method ?? 'GET',
					mode: request.mode ?? 'cors',
					headers: new Headers(request.range ? { range: 'bytes=0-10' } : {})
				} as Request)
			: (undefined as never);
		listener({
			request: req,
			respondWith: (response) => {
				responded = response;
			},
			waitUntil: (promise) => {
				work.push(promise);
			}
		});
		return responded;
	};
	return { network, caches, scope, work, fire };
}

describe('the setup', () => {
	it('names the cache after the prefix and the build key, and lists the shell once', () => {
		assert.equal(
			SETUP.current,
			cacheName(PREFIX, buildKey('digest-b', OPTIONS.immutable, OPTIONS.assets))
		);
		assert.deepEqual(SETUP.precache, [
			'/',
			'/_app/immutable/chunks/build-b.js',
			'/favicon.svg',
			'/manifest.webmanifest'
		]);
	});
});

describe('install', () => {
	it('precaches the build lists under the new cache name and takes over', async () => {
		const { caches, scope, work, fire } = harness();
		fire('install');
		await Promise.all(work);
		const cache = caches.caches.get(SETUP.current);
		assert.ok(cache, 'the install did not open its cache');
		assert.deepEqual([...cache.entries.keys()].sort(), [...SETUP.precache].sort());
		assert.equal(scope.skipped, true, 'a new build should skipWaiting');
	});

	it('fails the whole install when one file cannot be fetched, and leaves no cache behind', async () => {
		const { network, caches, work, fire } = harness();
		network.fail = true;
		fire('install');
		await assert.rejects(() => Promise.all(work), /503|precache/i);
		// An empty cache would be a legal CacheStorage entry, and the next activation would keep it as the newest
		// previous build and drop the real one.
		assert.equal(caches.caches.has(SETUP.current), false, 'the failed install must not leave a cache');
	});

	it('does not delete a complete cache of the same build when a reinstall fails', async () => {
		const { network, caches, work, fire } = harness();
		caches.seed(SETUP.current, { '/': 'the complete shell' });
		network.fail = true;
		fire('install');
		await assert.rejects(() => Promise.all(work), /503|precache/i);
		assert.ok(caches.caches.has(SETUP.current), 'an install that did not create the cache must not remove it');
	});
});

describe('activate', () => {
	it('keeps the newest previous build, drops older ones, leaves a foreign cache alone and claims', async () => {
		const { caches, scope, work, fire } = harness();
		const oldest = cacheName(PREFIX, 'build-0');
		const previous = cacheName(PREFIX, 'build-a');
		const foreign = 'another-app-shell-1';
		caches.seed(oldest, { '/': 'old' });
		caches.seed(previous, { '/': 'previous' });
		caches.seed(SETUP.current, { '/': 'current' });
		caches.seed(foreign, { '/': 'foreign' });
		fire('activate');
		await Promise.all(work);
		assert.equal(caches.caches.has(oldest), false, 'the oldest build should be dropped');
		assert.equal(caches.caches.has(previous), true, 'the previous build stays for still-open pages');
		assert.equal(caches.caches.has(SETUP.current), true);
		assert.equal(caches.caches.has(foreign), true, 'a foreign cache is not ours to delete');
		assert.equal(scope.claimed, true);
	});
});

describe('fetch', () => {
	it('answers a navigation from the cached shell, without touching the network', async () => {
		const { caches, network, work, fire } = harness();
		fire('install');
		await Promise.all(work);
		const before = network.calls.length;
		const responded = fire('fetch', { url: `${ORIGIN}/library/42`, mode: 'navigate' });
		assert.ok(responded, 'the navigation was left to the network');
		assert.equal(await (await responded).text(), 'body:/');
		assert.equal(network.calls.length, before, 'the cached shell should not need the network');
	});

	it('serves the shell even though the server sets Vary: Accept-Encoding', async () => {
		const { caches, work, fire } = harness();
		fire('install');
		await Promise.all(work);
		// The fake cache mirrors the real one: a match without ignoreVary would miss here.
		const responded = fire('fetch', { url: `${ORIGIN}/`, mode: 'navigate' });
		assert.equal(await (await responded!).text(), 'body:/');
	});

	it('serves a precached file from the cache and an unlisted chunk from the previous build', async () => {
		const { caches, network, work, fire } = harness();
		const previous = cacheName(PREFIX, 'build-a');
		caches.seed(previous, { '/_app/immutable/chunks/build-a.js': 'old-chunk' });
		caches.seed(SETUP.current, { '/_app/immutable/chunks/build-b.js': 'new-chunk' });
		const before = network.calls.length;
		const asset = fire('fetch', { url: `${ORIGIN}/_app/immutable/chunks/build-b.js` });
		assert.equal(await (await asset!).text(), 'new-chunk');
		const old = fire('fetch', { url: `${ORIGIN}/_app/immutable/chunks/build-a.js` });
		assert.ok(old, 'an old-build chunk was not answered from the previous cache');
		assert.equal(await (await old).text(), 'old-chunk');
		assert.equal(network.calls.length, before);
		void work;
	});

	it('sends a miss to the network and never writes the reply into a cache', async () => {
		const { caches, network, work, fire } = harness();
		fire('install');
		await Promise.all(work);
		const cache = caches.caches.get(SETUP.current)!;
		network.calls = [];
		const keysBefore = [...cache.entries.keys()].sort();
		const responded = fire('fetch', { url: `${ORIGIN}/_app/immutable/chunks/unknown.js` });
		assert.ok(responded, 'a miss under the immutable prefix should still try the network');
		await responded;
		assert.deepEqual([...cache.entries.keys()].sort(), keysBefore);
		assert.deepEqual(network.calls, ['/_app/immutable/chunks/unknown.js']);
	});

	it('leaves the API, the health probe, writes and ranges to the browser untouched', async () => {
		const { fire } = harness();
		for (const request of [
			{ url: `${ORIGIN}/api`, mode: 'navigate' },
			{ url: `${ORIGIN}/api/library` },
			{ url: `${ORIGIN}/healthz` },
			{ url: `${ORIGIN}/favicon.svg`, method: 'POST' },
			{ url: `${ORIGIN}/favicon.svg`, range: true },
			{ url: 'https://elsewhere.test/favicon.svg' }
		]) {
			assert.equal(fire('fetch', request), undefined, JSON.stringify(request));
		}
	});
});
