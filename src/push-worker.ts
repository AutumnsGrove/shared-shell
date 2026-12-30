// The push half of the shell, opt-in: an app that wants notifications calls `pushWorker` next to
// `shellWorker` in its service worker entry. It shows what the server sent and opens the app on a tap.
// It caches nothing.

export interface PushScope {
	readonly location: { readonly origin: string };
	readonly registration: {
		showNotification(
			title: string,
			options: { body?: string; tag?: string; data: { url: string } }
		): Promise<void>;
	};
	readonly clients: {
		matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<
			readonly {
				readonly url: string;
				focus(): Promise<unknown>;
				navigate(url: string): Promise<unknown>;
			}[]
		>;
		openWindow(url: string): Promise<unknown>;
	};
	addEventListener(type: string, handler: (event: any) => void): void;
}

export interface PushOptions {
	/** Shown when a message cannot be read. Usually the app's name. */
	readonly fallbackTitle: string;
}

/** The server's `webpush.Message`. Anything else is treated as empty. */
function read(data: { json(): unknown } | null | undefined): Record<string, unknown> {
	try {
		const value = data?.json();
		return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

const text = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

/** A tap only ever opens this app. */
function appURL(value: unknown, origin: string): string {
	const url = new URL(text(value) ?? '/', origin);
	return url.origin === origin ? url.href : `${origin}/`;
}

export function pushWorker(
	options: PushOptions,
	scope: PushScope = globalThis as unknown as PushScope
): void {
	const { origin } = scope.location;

	scope.addEventListener('push', (event) => {
		const message = read(event.data);
		const body = text(message.body);
		const tag = text(message.tag);
		// Every push must show something: a silent one can cost the app its permission.
		event.waitUntil(
			scope.registration.showNotification(text(message.title) ?? options.fallbackTitle, {
				...(body && { body }),
				...(tag && { tag }),
				data: { url: appURL(message.url, origin) }
			})
		);
	});

	scope.addEventListener('notificationclick', (event) => {
		event.notification.close();
		const url = appURL(event.notification.data?.url, origin);
		event.waitUntil(
			(async () => {
				const open = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
				const window = open.find((client) => new URL(client.url).origin === origin);
				if (!window) return scope.clients.openWindow(url);
				await window.focus();
				// An uncontrolled window cannot be navigated; focusing it is still right.
				if (window.url !== url) await window.navigate(url).catch(() => {});
			})()
		);
	});
}
