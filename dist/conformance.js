// The conformance test-kit: the house rule (§2.16) as tests the app runs against its own policy, so "the shell
// is precached and data is never cached" is checked by the same cases everywhere instead of five (or nine)
// hand-typed copies.
//
// Each case is `{ name, fn }` and throws a plain `Error` on failure, so it runs unchanged under `node:test`
// (Glimmer) and `vitest` (everyone else):
//
// ```ts
// import { shellConformance } from '@autumnsgrove/shell/conformance';
// for (const { name, fn } of shellConformance(policy)) it(name, fn);
// ```
import { IMMUTABLE_PREFIX, SHELL, buildKey, cacheName, fallbackCaches, precachePaths, route, staleCaches } from "./core.js";
const IMMUTABLE_SAMPLE = `${IMMUTABLE_PREFIX}chunks/build-a.js`;
/** An `Ask` with the boring fields filled in. */
function ask(pathname, extra = {}) {
    return {
        method: 'GET',
        pathname,
        navigate: false,
        range: false,
        precached: new Set(),
        ...extra
    };
}
function check(condition, message) {
    if (!condition)
        throw new Error(message);
}
function equal(actual, expected, what) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${what}: got ${a}, want ${e}`);
}
/**
 * The cases that pin the policy for one app. Pass the same policy the worker is given; the data paths are
 * yours, and the kit holds them to the rule.
 */
export function shellConformance(policy) {
    const prefix = policy.cachePrefix;
    const current = cacheName(prefix, 'build-b');
    const previous = cacheName(prefix, 'build-a');
    const oldest = cacheName(prefix, 'build-0');
    return [
        {
            name: 'the policy names its own cache prefix and the API and health probe as data',
            fn() {
                check(prefix.length > 0, 'the cache prefix is empty');
                for (const path of ['/api', '/healthz']) {
                    check(policy.dataPaths.includes(path), `${path} is not in the app's data paths, so a later change could put it in a cache`);
                }
            }
        },
        {
            name: 'the precache list holds the shell, every hashed file and every static file, once each',
            fn() {
                const paths = precachePaths([IMMUTABLE_SAMPLE], ['/favicon.svg', { path: IMMUTABLE_SAMPLE }, { path: 'icon-192.png' }]);
                equal(paths, [SHELL, IMMUTABLE_SAMPLE, '/favicon.svg', '/icon-192.png'], 'precache list');
            }
        },
        {
            name: 'the cache name carries the app prefix and the build key',
            fn() {
                check(cacheName(prefix, 'k').startsWith(prefix), 'the cache name does not start with the app prefix');
                check(cacheName(prefix, 'k') !== cacheName(prefix, 'l'), 'two keys gave the same cache name');
            }
        },
        {
            name: 'the build key ignores list order and changes with the digest or a renamed file',
            fn() {
                const digest = 'abc123abc123';
                const key = buildKey(digest, ['/_app/immutable/a.js'], ['/icon.svg']);
                equal(buildKey(digest, ['/icon.svg'], ['/_app/immutable/a.js']), key, 'list order changed the key');
                check(buildKey('def456def456', ['/_app/immutable/a.js'], ['/icon.svg']) !== key, 'a changed content digest kept the same key: the shell would never update');
                check(buildKey(digest, ['/_app/immutable/b.js'], ['/icon.svg']) !== key, 'a renamed hashed file kept the same key');
                check(buildKey(digest, ['/_app/immutable/a.js'], ['/icon-192.png']) !== key, 'a renamed static file kept the same key');
            }
        },
        {
            name: 'activation keeps the previous build, drops older ones and leaves foreign caches alone',
            fn() {
                equal(staleCaches([oldest, previous, current, 'another-app-cache'], current, prefix), [oldest], 'stale caches');
                equal(staleCaches(['another-app-cache'], current, prefix), [], 'stale caches with only a foreign one');
            }
        },
        {
            name: 'a miss is served from the previous build only, newest first',
            fn() {
                equal(fallbackCaches(['other-app-cache', previous, current], current, prefix), [previous], 'fallback caches');
                equal(fallbackCaches([oldest, previous, current], current, prefix), [previous, oldest], 'fallback order');
            }
        },
        {
            name: 'serves the shell for any navigation, however deep the route',
            fn() {
                for (const path of ['/', '/item/42', '/settings/profile']) {
                    equal(route(ask(path, { navigate: true }), policy), 'shell', `navigation to ${path}`);
                }
            }
        },
        {
            name: 'serves a precached file from the cache',
            fn() {
                for (const path of ['/favicon.svg', IMMUTABLE_SAMPLE]) {
                    equal(route(ask(path, { precached: new Set([path]) }), policy), 'asset', `precached ${path}`);
                }
            }
        },
        {
            name: 'sends an unlisted chunk under the immutable prefix to the previous cache',
            fn() {
                equal(route(ask(IMMUTABLE_SAMPLE), policy), 'previous', 'old chunk');
                equal(route(ask(IMMUTABLE_SAMPLE, { precached: new Set([`${IMMUTABLE_PREFIX}chunks/build-b.js`]) }), policy), 'previous', 'old chunk beside a new build list');
            }
        },
        {
            name: 'never caches a data path, even as a navigation or if it is listed as precached',
            fn() {
                const paths = [...new Set([...policy.dataPaths, '/api', '/healthz'])];
                for (const path of paths) {
                    const under = [path, `${path.replace(/\/$/, '')}/thing`];
                    for (const probe of under) {
                        for (const extra of [
                            {},
                            { navigate: true },
                            { precached: new Set([probe]) }
                        ]) {
                            const decision = route(ask(probe, extra), policy);
                            check(decision === 'network', `${probe} was answered as ${decision}, want network`);
                        }
                    }
                }
            }
        },
        {
            name: 'does not treat a path that merely starts with a data path as data',
            fn() {
                for (const data of policy.dataPaths) {
                    if (data.endsWith('/') || data === '/')
                        continue;
                    const neighbour = `${data}foo`;
                    equal(route(ask(neighbour, { navigate: true }), policy), 'shell', `navigation to ${neighbour}`);
                }
            }
        },
        {
            name: 'leaves writes, ranges and another origin to the network',
            fn() {
                const precached = new Set([IMMUTABLE_SAMPLE]);
                equal(route(ask(IMMUTABLE_SAMPLE, { method: 'POST', precached }), policy), 'network', 'POST');
                equal(route(ask(IMMUTABLE_SAMPLE, { range: true, precached }), policy), 'network', 'range');
                equal(route(ask(IMMUTABLE_SAMPLE, {
                    precached,
                    origin: 'https://elsewhere.test',
                    selfOrigin: 'https://app.test'
                }), policy), 'network', 'another origin');
            }
        },
        {
            name: 'leaves a route it was never told to hold to the network',
            fn() {
                for (const path of ['/service-worker.js', '/_app/version.json', '/some/deep/route']) {
                    equal(route(ask(path), policy), 'network', `unlisted ${path}`);
                }
            }
        }
    ];
}
