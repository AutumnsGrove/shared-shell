// The worker factory: install, activate and fetch, wired from one build's files and the app's own policy.
// The app's `src/service-worker/index.ts` is the kit-specific imports (kit 2's `$service-worker`, kit 3's
// `$app/manifest` and `$app/env`) and one call to `shellWorker`.
//
// The worker is shell-only: nothing fetched from the network is ever written into a cache. Only the install
// event writes, and it writes the build's own files.
import { SHELL, buildKey, cacheName, fallbackCaches, precachePaths, route, staleCaches } from "./core.js";
/** The cache name and precache list one build's options come to. */
export function shellSetup(options) {
    const precache = precachePaths(options.immutable, options.assets);
    return {
        current: cacheName(options.cachePrefix, buildKey(options.version, options.immutable, options.assets)),
        precache,
        precached: new Set(precache)
    };
}
/**
 * Installs the shell-caching worker on `env.scope`, which defaults to the worker global the factory is
 * running in. The app calls this once, with its own policy and build.
 */
export function shellWorker(options, env = defaultEnv()) {
    const { caches, fetch, scope } = env;
    const setup = shellSetup(options);
    const shell = SHELL;
    scope.addEventListener('install', (event) => {
        event.waitUntil((async () => {
            // A failed install must leave no cache behind. `caches.open` makes the cache visible at once, and
            // an empty cache is a legal entry in CacheStorage: the next activation would keep it as the newest
            // previous build and drop the real one, which a page still open on that build needs for its
            // hashed chunks (ink#37 review).
            const existed = (await caches.keys()).includes(setup.current);
            const cache = await caches.open(setup.current);
            try {
                // addAll is atomic: if one file fails the install fails and the previous build stays in charge,
                // rather than a half-cached shell painting a patchwork of two releases.
                await cache.addAll(setup.precache);
            }
            catch (error) {
                if (!existed)
                    await caches.delete(setup.current);
                throw error;
            }
            // A new build takes over without waiting for every tab to close, so a release replaces the cache
            // on the next load instead of leaving an installed app on the build before it (homelab trap 23).
            await scope.skipWaiting();
        })());
    });
    scope.addEventListener('activate', (event) => {
        event.waitUntil((async () => {
            const keys = await caches.keys();
            await Promise.all(staleCaches(keys, setup.current, options.cachePrefix).map((key) => caches.delete(key)));
            // The first load after install is this same page: take it over now rather than after a reload.
            await scope.clients.claim();
        })());
    });
    scope.addEventListener('fetch', (event) => {
        const url = new URL(event.request.url);
        const decision = route({
            method: event.request.method,
            pathname: url.pathname,
            navigate: event.request.mode === 'navigate',
            range: event.request.headers.has('range'),
            precached: setup.precached,
            origin: url.origin,
            selfOrigin: scope.location.origin
        }, options);
        if (decision === 'network')
            return;
        event.respondWith(fromCache(decision, event.request, decision === 'shell' ? shell : url.pathname));
    });
    // Cache-first for the precache list and the shell. A miss — and every `previous` chunk, which this build's
    // cache does not hold — looks in the previous build's cache before the network.
    async function fromCache(decision, request, key) {
        if (decision !== 'previous') {
            const cache = await caches.open(setup.current);
            const hit = await cache.match(key, { ignoreVary: true });
            if (hit)
                return hit;
        }
        for (const name of fallbackCaches(await caches.keys(), setup.current, options.cachePrefix)) {
            const older = await caches.open(name);
            const old = await older.match(key, { ignoreVary: true });
            if (old)
                return old;
        }
        return fetch(request);
    }
}
/**
 * The Cache API matches a stored response against a `Vary` header by comparing the two requests' headers, and
 * every Go server here says `Vary: Accept-Encoding` on the shell. Looked up by a pathname string the incoming
 * request has no such header, so a plain `match` misses and the shell quietly never comes from the cache.
 * `ignoreVary` is passed on every read for that reason: each cache holds exactly one representation of each
 * file, the one this app's install wrote.
 */
export function defaultEnv() {
    const global = globalThis;
    return {
        caches: global.caches,
        fetch: (input) => global.fetch(input),
        scope: globalThis
    };
}
