// The house shell-caching policy (homelab docs/project-start.md §2.16), with no browser and no node in it:
// every decision here is a pure function, so the same file runs in a worker and in a test.
//
// The rule is shell-only. One build's own files go into a cache named for that build and are served
// cache-first, so an installed launch paints without a network round trip. Nothing else is ever cached, and
// every data path goes to the network untouched.

/** The fallback document every client-side route is served from, and the one file not in either build list. */
export const SHELL = '/';

/** Where SvelteKit's content-hashed build files live, relative to the app root. */
export const IMMUTABLE_PREFIX = '/_app/immutable/';

/**
 * What an app decides for itself: its cache prefix and the paths that carry her data. The prefix keeps this
 * app's caches apart from every other app on the same origin, and the data list is a privacy decision that
 * stays visible in the app and is pinned by the app's own test.
 */
export interface Policy {
	/** Every cache this app owns starts with this, so activation drops only its own old versions. */
	readonly cachePrefix: string;
	/** Paths that are always data: refused here even if a later change puts one in the precache list. */
	readonly dataPaths: readonly string[];
	/** Where the build's hashed files live. Defaults to `IMMUTABLE_PREFIX`. */
	readonly immutablePrefix?: string;
}

/**
 * Where a request is answered from. `network` means the worker leaves the request alone.
 *
 * `previous` is a hashed chunk that is not in this build's precache list: it can only be a chunk a page still
 * open on the previous build is asking for, so the worker looks in the kept previous cache and sends it to the
 * network only if it is not there.
 */
export type Route = 'shell' | 'asset' | 'previous' | 'network';

export interface Ask {
	readonly method: string;
	readonly pathname: string;
	/** A document navigation, which lands on the shell however deep the route is. */
	readonly navigate: boolean;
	/** A partial-content request; the cache only holds whole files. */
	readonly range: boolean;
	readonly precached: ReadonlySet<string>;
	/** The request's origin and the worker's own. When both are given, another origin is not ours to answer. */
	readonly origin?: string;
	readonly selfOrigin?: string;
}

/** The cache for one build. A new build's key gives a new name, so its files never mix with the old. */
export function cacheName(cachePrefix: string, key: string): string {
	return `${cachePrefix}${key}`;
}

/**
 * The build lists as absolute pathnames. SvelteKit 2 hands the worker plain paths; SvelteKit 3 hands it
 * `{ path }` entries relative to the base path, and every app here is served at the root.
 */
export function absolutePaths(paths: readonly (string | { path: string })[]): string[] {
	return paths.map((entry) => {
		const path = typeof entry === 'string' ? entry : entry.path;
		return path.startsWith('/') ? path : `/${path.replace(/^\/+/, '')}`;
	});
}

/** Every absolute path one build precaches: the shell first, then each list, once each. */
export function precachePaths(
	...lists: readonly (readonly (string | { path: string })[])[]
): string[] {
	return [...new Set([SHELL, ...lists.flatMap((list) => absolutePaths(list))])];
}

/**
 * The cache key for a build: the app's content digest (see `shellRevision`) and the two build lists, hashed so
 * the key turns over on any change at all — a renamed chunk, a renamed static file, or a digest that moved
 * because `app.html` or a static file changed without changing its path.
 *
 * FNV-1a, 32 bits, over the sorted inputs. Not a security boundary: this only has to differ between two
 * builds, and a collision would mean one release's cache is reused by the next. Sorted, so the order the two
 * build lists happen to arrive in cannot produce a different key.
 */
export function buildKey(
	version: string,
	...lists: readonly (readonly (string | { path: string })[])[]
): string {
	let hash = 0x811c9dc5;
	const parts = [version, ...lists.flatMap((list) => absolutePaths(list))].sort();
	for (const part of parts) {
		for (let i = 0; i < part.length; i++) {
			hash ^= part.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193) >>> 0;
		}
		hash ^= 0x2f; // a separator, so ['/ab', 'c'] and ['/a', 'bc'] do not collide
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, '0');
}

/**
 * Cache names this build's activation should delete.
 *
 * The newest previous build's cache is kept, not deleted: a page that is still open from the build before
 * this one lazily imports its own hashed chunks, and those files are not in this build's cache — deleting
 * the old cache out from under it turns that import into a 404 until the page reloads. `keys` is in
 * creation order (CacheStorage guarantees it), so the last other shell cache is the previous build's and
 * anything older than that is dropped. `fallbackCaches` is what serves those old chunks.
 */
export function staleCaches(
	keys: readonly string[],
	current: string,
	cachePrefix: string
): string[] {
	const ours = keys.filter((key) => key !== current && key.startsWith(cachePrefix));
	return ours.slice(0, Math.max(0, ours.length - 1));
}

/** The other shell caches a miss may be answered from: the previous build's, newest first. */
export function fallbackCaches(
	keys: readonly string[],
	current: string,
	cachePrefix: string
): string[] {
	return keys.filter((key) => key !== current && key.startsWith(cachePrefix)).reverse();
}

/**
 * Whether a path is data. A listed path is the path itself and anything under it, so `/api` covers `/api` and
 * `/api/items` but not `/apifoo`, and `/ws` covers `/ws/upgrade` too.
 */
export function isDataPath(pathname: string, dataPaths: readonly string[]): boolean {
	return dataPaths.some(
		(data) => pathname === data || pathname.startsWith(data.endsWith('/') ? data : `${data}/`)
	);
}

export function route(ask: Ask, policy: Policy): Route {
	if (ask.method !== 'GET') return 'network';
	if (ask.range) return 'network';
	if (ask.origin !== undefined && ask.selfOrigin !== undefined && ask.origin !== ask.selfOrigin) {
		return 'network';
	}
	if (isDataPath(ask.pathname, policy.dataPaths)) return 'network';
	if (ask.navigate) return 'shell';
	if (ask.precached.has(ask.pathname)) return 'asset';
	if (ask.pathname.startsWith(policy.immutablePrefix ?? IMMUTABLE_PREFIX)) return 'previous';
	return 'network';
}
