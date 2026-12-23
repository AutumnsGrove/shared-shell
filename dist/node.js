// The build digest, and the only part of the package that touches disk: run in the app's vite config, never
// in the worker. Kept behind its own entry (`@autumnsgrove/shell/node`) so the worker bundle never imports
// `node:fs`.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
/** Files at the app root that change the build. `pnpm-lock.yaml` is hashed when it is there. */
const ROOT_FILES = [
    'vite.config.ts',
    'vite.config.js',
    'svelte.config.ts',
    'svelte.config.js',
    'tsconfig.json',
    'package.json',
    'pnpm-lock.yaml'
];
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
export function buildRevision(webRoot) {
    const files = [];
    walk(join(webRoot, 'src'), files);
    walk(join(webRoot, 'static'), files);
    for (const name of ROOT_FILES) {
        const path = join(webRoot, name);
        if (isFile(path))
            files.push(path);
    }
    const hash = createHash('sha256');
    for (const file of files.map((file) => relative(webRoot, file)).sort()) {
        hash.update(file);
        hash.update(readFileSync(join(webRoot, file)));
    }
    return hash.digest('hex').slice(0, 12);
}
function isFile(path) {
    try {
        return statSync(path).isFile();
    }
    catch {
        return false;
    }
}
function walk(dir, files) {
    let entries;
    try {
        entries = readdirSync(dir);
    }
    catch {
        return;
    }
    for (const entry of entries) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory())
            walk(path, files);
        else
            files.push(path);
    }
}
