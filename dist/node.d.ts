/**
 * The build's identity: a deterministic digest over everything that feeds it — every file under `src/` and
 * `static/`, plus the config, tsconfig and lockfile at the app root — relative paths and contents, sorted and hashed.
 *
 * It is used as SvelteKit's `version.name`, and SvelteKit writes it to `_app/version.json` for the client to
 * poll: a page still open on the old build sees the new version and reloads itself, which is what recovers
 * from a hashed chunk the new build renamed. So the digest has to move on **any** change that ships, not only
 * a change to `app.html` or `static/` — a key over the shell files alone leaves a source-only release reporting
 * the old app version (Sepia#113 review).
 *
 * Deterministic: same source, same digest. Use it as `version.name`:
 *
 * ```ts
 * sveltekit({ version: { name: buildRevision(webRoot) } });
 * ```
 */
export declare function buildRevision(webRoot: string): string;
