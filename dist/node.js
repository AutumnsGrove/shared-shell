// The build digest, and the only part of the package that touches disk: run in the app's vite config, never
// in the worker. Kept behind its own entry (`@autumnsgrove/shell/node`) so the worker bundle never imports
// `node:fs`.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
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
export function shellRevision(webRoot, options = {}) {
    const appHtml = join(webRoot, options.appHtml ?? 'src/app.html');
    const staticDir = join(webRoot, options.staticDir ?? 'static');
    const files = [];
    if (exists(appHtml))
        files.push(appHtml);
    walk(staticDir, files);
    const hash = createHash('sha256');
    for (const file of files.map((file) => relative(webRoot, file)).sort()) {
        hash.update(file);
        hash.update(readFileSync(join(webRoot, file)));
    }
    return hash.digest('hex').slice(0, 12);
}
function exists(path) {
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
