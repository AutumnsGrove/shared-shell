/** The fallback document every client-side route is served from, and the one file not in either build list. */
export declare const SHELL = "/";
/** Where SvelteKit's content-hashed build files live, relative to the app root. */
export declare const IMMUTABLE_PREFIX = "/_app/immutable/";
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
export declare function cacheName(cachePrefix: string, key: string): string;
/**
 * The build lists as absolute pathnames. SvelteKit 2 hands the worker plain paths; SvelteKit 3 hands it
 * `{ path }` entries relative to the base path, and every app here is served at the root.
 */
export declare function absolutePaths(paths: readonly (string | {
    path: string;
})[]): string[];
/** Every absolute path one build precaches: the shell first, then each list, once each. */
export declare function precachePaths(...lists: readonly (readonly (string | {
    path: string;
})[])[]): string[];
/**
 * The cache key for a build: the app's content digest (see `shellRevision`) and the two build lists, hashed so
 * the key turns over on any change at all — a renamed chunk, a renamed static file, or a digest that moved
 * because `app.html` or a static file changed without changing its path.
 *
 * FNV-1a, 32 bits, over the sorted inputs. Not a security boundary: this only has to differ between two
 * builds, and a collision would mean one release's cache is reused by the next. Sorted, so the order the two
 * build lists happen to arrive in cannot produce a different key.
 */
export declare function buildKey(version: string, ...lists: readonly (readonly (string | {
    path: string;
})[])[]): string;
/**
 * Cache names this build's activation should delete.
 *
 * The newest previous build's cache is kept, not deleted: a page that is still open from the build before
 * this one lazily imports its own hashed chunks, and those files are not in this build's cache — deleting
 * the old cache out from under it turns that import into a 404 until the page reloads. `keys` is in
 * creation order (CacheStorage guarantees it), so the last other shell cache is the previous build's and
 * anything older than that is dropped. `fallbackCaches` is what serves those old chunks.
 */
export declare function staleCaches(keys: readonly string[], current: string, cachePrefix: string): string[];
/** The other shell caches a miss may be answered from: the previous build's, newest first. */
export declare function fallbackCaches(keys: readonly string[], current: string, cachePrefix: string): string[];
/**
 * Whether a path is data. A listed path is the path itself and anything under it, so `/api` covers `/api` and
 * `/api/items` but not `/apifoo`, and `/ws` covers `/ws/upgrade` too.
 */
export declare function isDataPath(pathname: string, dataPaths: readonly string[]): boolean;
export declare function route(ask: Ask, policy: Policy): Route;
