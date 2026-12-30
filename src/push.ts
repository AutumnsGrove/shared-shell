// The page's side of notifications: where this device stands, turn them on, turn them off. The app
// sends the returned subscription to its own server; nothing here makes a request to it.

export type PushState =
	/** This browser cannot do it. */
	| 'unsupported'
	/** iPhone and iPad offer it only to an app added to the Home Screen. */
	| 'install-first'
	/** Refused: only the device's settings can change that. */
	| 'denied'
	| 'off'
	| 'on';

export interface PushSubscriptionJSONShape {
	endpoint: string;
	keys: { p256dh: string; auth: string };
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

export function browserEnv(): PushEnv {
	const nav = globalThis.navigator;
	const supported =
		!!nav && 'serviceWorker' in nav && 'PushManager' in globalThis && 'Notification' in globalThis;
	// An iPad asks for desktop sites by default and calls itself a Mac; a Mac has no touch screen.
	const ios =
		/iP(hone|ad|od)/.test(nav?.userAgent ?? '') ||
		(nav?.platform === 'MacIntel' && nav.maxTouchPoints > 1);
	return {
		supported,
		ios,
		standalone: globalThis.matchMedia?.('(display-mode: standalone)').matches ?? false,
		permission: () => Notification.permission,
		requestPermission: () => Notification.requestPermission(),
		// Not `ready`, which never settles when no worker is registered, as in a dev server.
		registration: async () =>
			(await nav.serviceWorker.getRegistration()) ? nav.serviceWorker.ready : undefined
	};
}

function decodeKey(base64url: string): Uint8Array<ArrayBuffer> {
	const binary = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function pushState(env: PushEnv = browserEnv()): Promise<PushState> {
	if (!env.supported) return env.ios && !env.standalone ? 'install-first' : 'unsupported';
	if (env.permission() === 'denied') return 'denied';
	const registration = await env.registration();
	return (await registration?.pushManager.getSubscription()) ? 'on' : 'off';
}

/**
 * Call this straight from a tap: iPhone only shows the permission prompt for a user gesture, so fetch
 * the server's public key beforehand, not in between.
 */
export async function enablePush(
	publicKey: string,
	env: PushEnv = browserEnv()
): Promise<PushSubscriptionJSONShape> {
	if ((await env.requestPermission()) !== 'granted') throw new Error('Notifications are not allowed.');
	const registration = await env.registration();
	if (!registration) throw new Error('There is no service worker to receive notifications.');
	const subscription = await registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: decodeKey(publicKey)
	});
	return subscription.toJSON() as PushSubscriptionJSONShape;
}

/** Turns them off and returns the endpoint the server should forget. */
export async function disablePush(env: PushEnv = browserEnv()): Promise<string | undefined> {
	const registration = env.supported ? await env.registration() : undefined;
	const subscription = await registration?.pushManager.getSubscription();
	if (!subscription) return undefined;
	await subscription.unsubscribe();
	return subscription.endpoint;
}
