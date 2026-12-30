// The page's side of notifications: where this device stands, turn them on, turn them off. The app
// sends the returned subscription to its own server; nothing here makes a request to it.
export function browserEnv() {
    const nav = globalThis.navigator;
    const supported = !!nav && 'serviceWorker' in nav && 'PushManager' in globalThis && 'Notification' in globalThis;
    // An iPad asks for desktop sites by default and calls itself a Mac; a Mac has no touch screen.
    const ios = /iP(hone|ad|od)/.test(nav?.userAgent ?? '') ||
        (nav?.platform === 'MacIntel' && nav.maxTouchPoints > 1);
    return {
        supported,
        ios,
        standalone: globalThis.matchMedia?.('(display-mode: standalone)').matches ?? false,
        permission: () => Notification.permission,
        requestPermission: () => Notification.requestPermission(),
        // Not `ready`, which never settles when no worker is registered, as in a dev server.
        registration: async () => (await nav.serviceWorker.getRegistration()) ? nav.serviceWorker.ready : undefined
    };
}
function decodeKey(base64url) {
    const binary = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
export async function pushState(env = browserEnv()) {
    if (!env.supported)
        return env.ios && !env.standalone ? 'install-first' : 'unsupported';
    if (env.permission() === 'denied')
        return 'denied';
    const registration = await env.registration();
    return (await registration?.pushManager.getSubscription()) ? 'on' : 'off';
}
/**
 * Call this straight from a tap: iPhone only shows the permission prompt for a user gesture, so fetch
 * the server's public key beforehand, not in between.
 */
export async function enablePush(publicKey, env = browserEnv()) {
    if ((await env.requestPermission()) !== 'granted')
        throw new Error('Notifications are not allowed.');
    const registration = await env.registration();
    if (!registration)
        throw new Error('There is no service worker to receive notifications.');
    const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeKey(publicKey)
    });
    return subscription.toJSON();
}
/** Turns them off and returns the endpoint the server should forget. */
export async function disablePush(env = browserEnv()) {
    const registration = env.supported ? await env.registration() : undefined;
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription)
        return undefined;
    await subscription.unsubscribe();
    return subscription.endpoint;
}
