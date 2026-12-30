# Notes for agents

The house shell-caching service worker as a package. The rule it implements is `homelab/docs/project-start.md`
§2.16; this repo is the implementation of that rule, so a change here is a change to the house standard.

## Commands that work

```sh
pnpm install
pnpm test     # node --test test/*.test.ts (node 26, type stripping on its own source)
pnpm check    # tsc --noEmit
pnpm build    # tsc -> dist/
go test ./webpush
```

`dist/` is **committed** and is what consumers install. Any change to `src/` must be followed by `pnpm build`
in the same commit; CI fails if `dist/` drifts. Consumers pin a commit sha, so a change reaches an app through
a lockfile bump there, not automatically.

## Design decisions (settled)

- **Own repo, not `packages/` in an app.** It serves nine apps; no app should own the house rule. Precedent:
  `AutumnsGrove/go-imap`, and `Glimmer/packages/readalong` for the `github:` install style.
- **Ships compiled JS + `.d.ts`, not TS source.** Node refuses type stripping under `node_modules`, and Glimmer
  runs `node --test`. Source stays TS; `rewriteRelativeImportExtensions` rewrites `.ts` imports on emit.
- **`/node` is a separate entry** so `node:fs` (the build digest for `vite.config.ts`) never enters a worker
  bundle. `buildRevision` digests `src/`, `static/` and the root config — not only the shell files, because
  SvelteKit writes `version.name` to `_app/version.json` and its client uses that to recover from renamed
  chunks; a shell-only digest leaves source-only releases reporting the old version (Sepia#113 review).
- **Ink is allowed to differ.** It keeps its own wiring for the revalidate-and-banner flow and takes the shared
  policy, helpers and digest.
- **The data-path list and the cache prefix stay in the app**, and the conformance kit holds the app to them.
- **The conformance kit is never imported from a module the worker imports.** The kit is test code; a policy
  module that re-exported it would bundle the whole kit into `service-worker.js` (Polaris did, and it doubled
  the worker's size).
- **`ignoreVary: true` on every cache read.** All the Go servers set `Vary: Accept-Encoding` on the shell, and a
  string-keyed `cache.match` misses without it.
- **A failed install leaves no cache behind.** `caches.open` makes an entry visible immediately and an empty
  cache is legal, so a failed `addAll` deletes the cache it created (never one that already existed): otherwise
  the next activation keeps the empty one as the newest previous build and drops the real one (ink#37 review).
- **Push is opt-in and separate** (`/push`, `/push-worker`, Go `webpush/`): an app that does not call it
  gets the same worker as before. It caches nothing and stays standard library only, checked against the
  RFC 8291 worked example.
- **No options matrix.** One worker, one cache per build, no data caching, no offline reads. If a knob like
  stale-while-revalidate appears, the design has gone wrong.

## Style

Tabs, single quotes, no semicolons after the package's own modules where the file already omits them — match the
file being edited. Comments say *why*, not what.
