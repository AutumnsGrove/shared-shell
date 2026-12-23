/**
 * The shell cache's identity, and SvelteKit's own version stamp: a digest over `src/app.html` and every file
 * in `static/`, relative paths and contents, sorted and hashed.
 *
 * The hashed assets under `_app/immutable/` rename themselves when their contents change, but the shell
 * (index.html, built from `src/app.html`) and everything in `static/` keep the same path forever — so their
 * *contents* have to go into the version, or a release that only touches those ships a byte-identical
 * service-worker and an installed app never updates its cache. Deterministic: same source, same digest.
 *
 * Use it for SvelteKit's `version.name`:
 *
 * ```ts
 * sveltekit({ version: { name: shellRevision(webRoot) } });
 * ```
 */
export declare function shellRevision(webRoot: string, options?: {
    appHtml?: string;
    staticDir?: string;
}): string;
