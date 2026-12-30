export type PushState = 
/** This browser cannot do it. */
'unsupported'
/** iPhone and iPad offer it only to an app added to the Home Screen. */
 | 'install-first'
/** Refused: only the device's settings can change that. */
 | 'denied' | 'off' | 'on';
export interface PushSubscriptionJSONShape {
    endpoint: string;
    keys: {
        p256dh: string;
        auth: string;
    };
}
interface Subscription {
    readonly endpoint: string;
    toJSON(): unknown;
    unsubscribe(): Promise<boolean>;
}
interface Registration {
    readonly pushManager: {
        getSubscription(): Promise<Subscription | null>;
        subscribe(options: {
            userVisibleOnly: true;
            applicationServerKey: Uint8Array<ArrayBuffer>;
        }): Promise<Subscription>;
    };
}
/** Everything read from the browser, injected so a test can stand in for all of it. */
export interface PushEnv {
    readonly supported: boolean;
    readonly ios: boolean;
    readonly standalone: boolean;
    permission(): string;
    requestPermission(): Promise<string>;
    registration(): Promise<Registration | undefined>;
}
export declare function browserEnv(): PushEnv;
export declare function pushState(env?: PushEnv): Promise<PushState>;
/**
 * Call this straight from a tap: iPhone only shows the permission prompt for a user gesture, so fetch
 * the server's public key beforehand, not in between.
 */
export declare function enablePush(publicKey: string, env?: PushEnv): Promise<PushSubscriptionJSONShape>;
/** Turns them off and returns the endpoint the server should forget. */
export declare function disablePush(env?: PushEnv): Promise<string | undefined>;
export {};
