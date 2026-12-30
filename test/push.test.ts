import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { disablePush, enablePush, pushState, type PushEnv } from '../src/push.ts';
import { pushWorker, type PushScope } from '../src/push-worker.ts';

const ORIGIN = 'https://app.test';

function scope() {
	const handlers = new Map<string, (event: any) => void>();
	const shown: { title: string; options: any }[] = [];
	const opened: string[] = [];
	const windows: { url: string; focused: boolean; focus(): Promise<unknown>; navigate(u: string): Promise<unknown> }[] = [];
	const fake: PushScope = {
		location: { origin: ORIGIN },
		registration: { showNotification: async (title, options) => void shown.push({ title, options }) },
		clients: {
			matchAll: async () => windows,
			openWindow: async (url) => void opened.push(url)
		},
		addEventListener: (type, handler) => void handlers.set(type, handler)
	};
	const fire = async (type: string, event: Record<string, unknown>) => {
		let work: Promise<unknown> = Promise.resolve();
		handlers.get(type)!({ ...event, waitUntil: (w: Promise<unknown>) => (work = w) });
		await work;
	};
	return { fake, fire, shown, opened, windows };
}

const data = (value: string) => ({ data: { json: () => JSON.parse(value), text: () => value } });

describe('the push worker', () => {
	it('shows the message', async () => {
		const s = scope();
		pushWorker({ fallbackTitle: 'App' }, s.fake);
		await s.fire('push', data('{"title":"Water","body":"Plants","url":"/items/1","tag":"t"}'));
		assert.deepEqual(s.shown, [
			{ title: 'Water', options: { body: 'Plants', tag: 't', data: { url: `${ORIGIN}/items/1` } } }
		]);
	});

	// A push that shows nothing can cost the app its permission, so bad input still shows something.
	for (const [name, event] of [
		['not JSON', data('oops')],
		['no data', { data: null }],
		['JSON that is not an object', data('null')]
	] as const) {
		it(`still shows a notification for ${name}`, async () => {
			const s = scope();
			pushWorker({ fallbackTitle: 'App' }, s.fake);
			await s.fire('push', event);
			assert.equal(s.shown[0]?.title, 'App');
		});
	}

	it('never links off the app', async () => {
		const s = scope();
		pushWorker({ fallbackTitle: 'App' }, s.fake);
		await s.fire('push', data('{"title":"x","url":"https://evil.test/"}'));
		assert.equal(s.shown[0]?.options.data.url, `${ORIGIN}/`);
	});

	it('opens the app on a tap, or focuses the window already open', async () => {
		const s = scope();
		pushWorker({ fallbackTitle: 'App' }, s.fake);
		const tap = () =>
			s.fire('notificationclick', { notification: { close() {}, data: { url: `${ORIGIN}/a` } } });
		await tap();
		assert.deepEqual(s.opened, [`${ORIGIN}/a`]);
		const win = {
			url: `${ORIGIN}/`,
			focused: false,
			focus: async () => (win.focused = true),
			navigate: async (u: string) => (win.url = u)
		};
		s.windows.push(win);
		await tap();
		assert.equal(win.focused, true);
		assert.equal(win.url, `${ORIGIN}/a`);
		assert.equal(s.opened.length, 1);
	});
});

const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';

function page(over: Partial<PushEnv> = {}) {
	let current: any = null;
	const calls: string[] = [];
	const subscription = {
		endpoint: 'https://push.test/abc',
		toJSON: () => ({ endpoint: 'https://push.test/abc', keys: { p256dh: 'p', auth: 'a' } }),
		unsubscribe: async () => ((current = null), true)
	};
	const env: PushEnv = {
		supported: true,
		ios: false,
		standalone: false,
		permission: () => 'default',
		requestPermission: async () => (calls.push('ask'), 'granted'),
		registration: async () => ({
			pushManager: {
				getSubscription: async () => current,
				subscribe: async (options) => {
					calls.push(`subscribe ${options.userVisibleOnly} ${options.applicationServerKey.length}`);
					return (current = subscription);
				}
			}
		}),
		...over
	};
	return { env, calls };
}

describe('the page helper', () => {
	it('asks first, then subscribes with the server key', async () => {
		const p = page();
		const sub = await enablePush(KEY, p.env);
		assert.equal(sub.endpoint, 'https://push.test/abc');
		assert.deepEqual(p.calls, ['ask', 'subscribe true 65']);
	});

	it('does not subscribe when refused', async () => {
		const p = page({ requestPermission: async () => 'denied' });
		await assert.rejects(enablePush(KEY, p.env), /not allowed/);
		assert.deepEqual(p.calls, []);
	});

	it('says so when there is no service worker', async () => {
		const p = page({ registration: async () => undefined });
		await assert.rejects(enablePush(KEY, p.env), /service worker/);
	});

	it('reports where this device stands', async () => {
		assert.equal(await pushState(page({ supported: false }).env), 'unsupported');
		assert.equal(await pushState(page({ supported: false, ios: true }).env), 'install-first');
		assert.equal(await pushState(page({ permission: () => 'denied' }).env), 'denied');
		const p = page({ permission: () => 'granted' });
		assert.equal(await pushState(p.env), 'off');
		await enablePush(KEY, p.env);
		assert.equal(await pushState(p.env), 'on');
		assert.equal(await disablePush(p.env), 'https://push.test/abc');
		assert.equal(await pushState(p.env), 'off');
		assert.equal(await disablePush(p.env), undefined);
	});
});
