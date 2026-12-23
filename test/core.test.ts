import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	IMMUTABLE_PREFIX,
	SHELL,
	absolutePaths,
	buildKey,
	cacheName,
	isDataPath,
	precachePaths,
	staleCaches,
	fallbackCaches
} from '../src/core.ts';

describe('the cache name', () => {
	it('is the app prefix and the key, so two builds never share a cache', () => {
		assert.equal(cacheName('app-shell-', 'abc'), 'app-shell-abc');
		assert.notEqual(cacheName('app-shell-', 'abc'), cacheName('app-shell-', 'def'));
	});
});

describe('the build lists', () => {
	it('are absolute whether the kit hands over plain paths or { path } entries', () => {
		assert.deepEqual(absolutePaths(['a.js', '/b.js']), ['/a.js', '/b.js']);
		assert.deepEqual(absolutePaths([{ path: '_app/immutable/x.js' }]), ['/_app/immutable/x.js']);
	});
});

describe('the precache list', () => {
	it('starts with the shell and holds every file once, keeping the lists in order', () => {
		assert.deepEqual(
			precachePaths(['/_app/immutable/a.js'], ['/favicon.svg', '/_app/immutable/a.js']),
			[SHELL, '/_app/immutable/a.js', '/favicon.svg']
		);
	});

	it('accepts any number of lists, so a prerendered list can join the two', () => {
		assert.deepEqual(
			precachePaths(['/_app/immutable/a.js'], ['/favicon.svg'], [{ path: 'about/index.html' }]),
			[SHELL, '/_app/immutable/a.js', '/favicon.svg', '/about/index.html']
		);
	});
});

describe('the build key', () => {
	it('is the digest and the file names, turned over by any change in any of them', () => {
		const base = buildKey('aaaa', ['/_app/immutable/a.js'], ['/icon.svg']);
		assert.match(base, /^[0-9a-f]{8}$/);
		assert.notEqual(buildKey('bbbb', ['/_app/immutable/a.js'], ['/icon.svg']), base);
		assert.notEqual(buildKey('aaaa', ['/_app/immutable/b.js'], ['/icon.svg']), base);
		assert.notEqual(buildKey('aaaa', ['/_app/immutable/a.js'], ['/icon-192.png']), base);
	});

	it('ignores the order the lists arrive in, because both arrive differently per build', () => {
		assert.equal(
			buildKey('aaaa', ['/b.js', '/a.js'], ['/z.svg', '/y.svg']),
			buildKey('aaaa', ['/a.js', '/b.js'], ['/y.svg', '/z.svg'])
		);
	});

	it('keeps path joins from colliding: ["/ab", "c"] and ["/a", "bc"] differ', () => {
		assert.notEqual(
			buildKey('aaaa', ['/ab', 'c'], []),
			buildKey('aaaa', ['/a', 'bc'], [])
		);
	});
});

describe('the kept previous cache', () => {
	it('activation drops every shell cache but the newest previous one, and no foreign cache', () => {
		assert.deepEqual(
			staleCaches(
				['app-shell-0', 'app-shell-a', 'app-shell-b', 'other-app-shell-z'],
				'app-shell-b',
				'app-shell-'
			),
			['app-shell-0']
		);
		assert.deepEqual(staleCaches(['app-shell-b'], 'app-shell-b', 'app-shell-'), []);
	});

	it('a miss falls back to the other shell caches newest first, never to a foreign one', () => {
		assert.deepEqual(
			fallbackCaches(
				['other-app-shell-z', 'app-shell-0', 'app-shell-a', 'app-shell-b'],
				'app-shell-b',
				'app-shell-'
			),
			['app-shell-a', 'app-shell-0']
		);
	});
});

describe('data paths', () => {
	it('are a path and everything under it, and nothing that merely starts with the same letters', () => {
		const data = ['/api', '/healthz', '/ws'];
		assert.equal(isDataPath('/api', data), true);
		assert.equal(isDataPath('/api/items', data), true);
		assert.equal(isDataPath('/healthz', data), true);
		assert.equal(isDataPath('/ws/upgrade', data), true);
		assert.equal(isDataPath('/apifoo', data), false);
		assert.equal(isDataPath('/healthzx', data), false);
		assert.equal(isDataPath('/library', data), false);
	});

	it('matches a listed prefix whatever way it was written', () => {
		assert.equal(isDataPath('/covers/42', ['/covers/']), true);
		assert.equal(isDataPath('/covers', ['/covers/']), false);
	});
});

describe('the immutable prefix', () => {
	it('is SvelteKit\u2019s hashed build directory', () => {
		assert.equal(IMMUTABLE_PREFIX, '/_app/immutable/');
	});
});
