# shared-shell

The house shell-caching service worker, in one place: the policy, the worker factory, the build digest, and a
conformance test-kit. It is [homelab `docs/project-start.md` §2.16](https://github.com/AutumnsGrove/homelab/blob/main/docs/project-start.md)
written as code instead of prose, so the rule gets stronger in one repository rather than being retyped in nine.

Zero dependencies. MIT.

It also carries Web Push for notifications, opt-in: see [Notifications](#notifications).

## What the rule is

An installable app precaches **its own build** — the shell document at `/`, the hashed files under
`/_app/immutable/` and everything copied from `static/` — and serves them cache-first, so a Home Screen launch
paints without a network round trip. Nothing else is ever cached: not `/api`, not `/healthz`, not a WebSocket,
not a range request, not a byte of her data. One previous build's cache is kept, because a page still open on
the build before this one lazily imports its own hashed chunks.

## Install

Pulled from GitHub by commit, the way `@autumnsgrove/readalong` is:

```json
{
	"devDependencies": {
		"@autumnsgrove/shell": "github:AutumnsGrove/shared-shell#<sha>"
	}
}
```

## What an app writes

Two things, both small, because the rest is the package's job.

**Its policy** — the cache prefix and the data-path list. Both stay in the app on purpose: the data list is a
privacy decision that has to be visible next to the app it protects.

```ts
// src/lib/shell.ts
import type { Policy } from '@autumnsgrove/shell';

export const policy: Policy = {
	cachePrefix: 'harbor-shell-',
	dataPaths: ['/api', '/healthz'] // the paths that are always data, never a cache
};
```

Keep the conformance kit import out of that file: the worker entry imports the policy, so the kit would end up
bundled into `service-worker.js`. Build the cases in the test file instead.

**Its worker entry** — the kit-specific imports and one call.

SvelteKit 3:

```ts
// src/service-worker/index.ts
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { shellWorker } from '@autumnsgrove/shell';
import { policy } from '../lib/shell.ts';

shellWorker({ ...policy, version, immutable, assets });
```

SvelteKit 2:

```ts
// src/service-worker/index.ts
import { build, files, version } from '$service-worker';
import { shellWorker } from '@autumnsgrove/shell';
import { policy } from '../lib/shell';

shellWorker({ ...policy, version, immutable: build, assets: files });
```

**Its build digest**, so the cache and SvelteKit's `_app/version.json` both turn over on any change that
ships — the hashed assets rename themselves, but `app.html` and `static/` keep their paths forever:

```ts
// vite.config.ts
import { buildRevision } from '@autumnsgrove/shell/node';

const webRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
	plugins: [sveltekit({ version: { name: buildRevision(webRoot) } })]
});
```

`buildRevision` digests every file under `src/` and `static/` plus the config, tsconfig and lockfile at the app root, so
it moves on a source-only change too. Do not narrow it to the shell files: SvelteKit writes `version.name` to
`_app/version.json` and its client compares that to recover from a renamed chunk, so a source-only release
would report the old app version (Sepia#113 review).

For kit 2, where `$service-worker`'s `version` is pinned to that same digest, pass it straight through.

**Its test** — the conformance kit is plain `{ name, fn }` cases that throw on failure, so the same ones run
under `node:test` (Glimmer) and `vitest` (everyone else):

```ts
import { describe, it } from 'node:test';
import { shellConformance } from '@autumnsgrove/shell/conformance';
import { policy } from './shell.ts';

describe('the shell cache', () => {
	for (const { name, fn } of shellConformance(policy)) it(name, fn);
});
```

## Notifications

Web Push works in an installed app on Android and on iPhone (iOS 16.4 or later, Home Screen only). An
app that wants it adds four things.

**Worker entry**, next to `shellWorker`:

```ts
import { pushWorker } from '@autumnsgrove/shell/push-worker';
pushWorker({ fallbackTitle: 'Harbor' });
```

**Page.** Load the server's public key first, then call from a tap:

```ts
import { enablePush, pushState, disablePush } from '@autumnsgrove/shell/push';

await pushState(); // 'unsupported' | 'install-first' | 'denied' | 'off' | 'on'
const subscription = await enablePush(publicKey); // send this to your server
const endpoint = await disablePush(); // tell your server to forget it
```

**Server** (Go, standard library only): `go get github.com/AutumnsGrove/shared-shell/webpush`.

```go
key, err := webpush.ParseKey(private) // from webpush.GenerateKey(), once per install, kept secret
sender := &webpush.Sender{Key: key, Subject: "https://github.com/you/app"}
err = sender.Send(ctx, sub, webpush.Message{Title: "Water the plants", URL: "/items/1"})
if errors.Is(err, webpush.ErrGone) { /* delete the subscription */ }
```

Run `sub.Validate()` before storing what a client sends. The routes that store a subscription are data,
so keep them under a path in your data list.

**Know before you use it.** It adds outbound calls to the browser maker's push service (Apple, Google).
The content is encrypted, but the service sees when you send. The server has to be running to send, and
opening the app from a notification still needs the tailnet.

## Exports

| Entry | For | What it gives you |
|---|---|---|
| `@autumnsgrove/shell` | the worker and tests | `route`, `precachePaths`, `buildKey`, `cacheName`, `staleCaches`, `fallbackCaches`, `isDataPath`, `absolutePaths`, `shellSetup`, `shellWorker`, the types |
| `@autumnsgrove/shell/push` | the page | `pushState`, `enablePush`, `disablePush` |
| `@autumnsgrove/shell/push-worker` | the worker entry | `pushWorker` |
| `@autumnsgrove/shell/node` | `vite.config.ts` only | `buildRevision(webRoot)` — the deterministic digest over `src/`, `static/`, and the config, tsconfig and lockfile at the root |
| `@autumnsgrove/shell/conformance` | the app's tests | `shellConformance(policy)` — the house rule as cases |

`/node` is a separate entry because it imports `node:fs`; the worker bundle never sees it.

The package ships **compiled JS and `.d.ts`** in `dist/` (committed, like `readalong`). Node refuses to strip
types from anything under `node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), so TS source would
break every `node --test` consumer.

## What stays out

- **Data caching and offline reads.** Never cached; if an app ever wants offline reads of seen data, that is a
  separate decision with its own privacy line, not an option here.
- **A deployment model.** One worker, one build, one cache per build. No stale-while-revalidate mode, no
  cache-version strategy knob.
- **An app with its own revalidate flow.** Ink keeps its own wiring (a background shell revalidate that diffs
  headers and posts an update banner to open pages) and takes the shared policy, digest and helpers.

## One subtlety worth knowing

Every Go server in the estate says `Vary: Accept-Encoding` on the shell. The Cache API matches a stored
response against `Vary` by comparing the two requests' headers, and a lookup by pathname string has no
`Accept-Encoding` header — so a plain `match` quietly misses and the shell never comes from the cache. The
factory passes `ignoreVary: true` on every read, and its tests pin that.

## Working on it

```sh
pnpm install
pnpm test     # node --test test/*.test.ts
pnpm check    # tsc --noEmit
pnpm build    # tsc -> dist/, committed
```

`dist/` is committed: rebuild it (`pnpm build`) in the same commit as any change to `src/`, and CI will fail
if it drifts.
