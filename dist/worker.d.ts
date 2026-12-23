import { type Policy } from './core.ts';
/** The slice of the Cache API the worker uses: one cache, and the store that lists and drops them. */
export interface ShellCache {
    match(key: string, options?: {
        ignoreVary?: boolean;
    }): Promise<Response | undefined>;
    put(key: string, response: Response): Promise<void>;
    addAll(keys: readonly string[]): Promise<void>;
}
export interface ShellCaches {
    open(name: string): Promise<ShellCache>;
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
}
/** The slice of the service worker global the factory touches. */
export interface WorkerScope {
    readonly location: {
        readonly origin: string;
    };
    skipWaiting(): Promise<void>;
    readonly clients: {
        claim(): Promise<void>;
    };
    addEventListener(type: string, handler: (event: {
        request: Request;
        respondWith(response: Promise<Response>): void;
        waitUntil(work: Promise<unknown>): void;
    }) => void): void;
}
/** Everything the factory reads from the outside world, injected so a test can stand in for all of it. */
export interface ShellEnv {
    readonly caches: ShellCaches;
    fetch(input: string | Request): Promise<Response>;
    readonly scope: WorkerScope;
}
/** What an app declares: its policy, its build's file lists, and the content digest of the build. */
export interface ShellWorkerOptions extends Policy {
    /** The build's content digest — `buildRevision(webRoot)` — or, for kit 2, `$service-worker`'s version. */
    readonly version: string;
    /** The content-hashed build files. */
    readonly immutable: readonly (string | {
        path: string;
    })[];
    /** The files copied from `static/`. */
    readonly assets: readonly (string | {
        path: string;
    })[];
}
export interface ShellSetup {
    /** The cache name for this build. */
    readonly current: string;
    /** Every absolute path this build precaches. */
    readonly precache: string[];
    readonly precached: ReadonlySet<string>;
}
/** The cache name and precache list one build's options come to. */
export declare function shellSetup(options: ShellWorkerOptions): ShellSetup;
/**
 * Installs the shell-caching worker on `env.scope`, which defaults to the worker global the factory is
 * running in. The app calls this once, with its own policy and build.
 */
export declare function shellWorker(options: ShellWorkerOptions, env?: ShellEnv): void;
/**
 * The Cache API matches a stored response against a `Vary` header by comparing the two requests' headers, and
 * every Go server here says `Vary: Accept-Encoding` on the shell. Looked up by a pathname string the incoming
 * request has no such header, so a plain `match` misses and the shell quietly never comes from the cache.
 * `ignoreVary` is passed on every read for that reason: each cache holds exactly one representation of each
 * file, the one this app's install wrote.
 */
export declare function defaultEnv(): ShellEnv;
