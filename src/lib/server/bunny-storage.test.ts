import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BunnyStorage, BunnyStorageError } from './bunny-storage.ts';

type Call = { url: string; method: string; headers: Headers; body?: unknown };

function mockFetch(respond: (c: Call) => Response) {
	const calls: Call[] = [];
	const fn = (async (url: string, init: RequestInit) => {
		const call = { url, method: init.method!, headers: new Headers(init.headers), body: init.body };
		calls.push(call);
		return respond(call);
	}) as unknown as typeof fetch;
	return { fn, calls };
}

const make = (respond: (c: Call) => Response, hostname = 'uk.storage.bunnycdn.com') => {
	const m = mockFetch(respond);
	return { store: new BunnyStorage({ zone: 'neon-samples', accessKey: 'zone-password', hostname, fetch: m.fn }), calls: m.calls };
};

describe('BunnyStorage', () => {
	it('uploads with PUT, AccessKey and an uppercase SHA-256 checksum', async () => {
		const { store, calls } = make(() => new Response(null, { status: 201 }));
		const data = new TextEncoder().encode('kick');
		await store.put('samples/u1/abc.wav', data, 'audio/wav');
		expect(calls[0].method).toBe('PUT');
		expect(calls[0].url).toBe('https://uk.storage.bunnycdn.com/neon-samples/samples/u1/abc.wav');
		expect(calls[0].headers.get('AccessKey')).toBe('zone-password');
		expect(calls[0].headers.get('Content-Type')).toBe('audio/wav');
		const expected = createHash('sha256').update(data).digest('hex').toUpperCase();
		expect(calls[0].headers.get('Checksum')).toBe(expected);
		expect(expected).toMatch(/^[0-9A-F]{64}$/);
	});

	it('tolerates a hostname given as a URL and encodes path segments', async () => {
		const { store, calls } = make(() => new Response(null, { status: 201 }), 'https://storage.bunnycdn.com/');
		await store.put('samples/u1/my kick #1.wav', new Uint8Array([1]));
		expect(calls[0].url).toBe('https://storage.bunnycdn.com/neon-samples/samples/u1/my%20kick%20%231.wav');
	});

	it('downloads bytes and returns null for a missing file', async () => {
		const { store } = make((c) => (c.url.endsWith('missing.wav') ? new Response('Not found', { status: 404 }) : new Response(new Uint8Array([9, 8, 7]))));
		expect(await store.get('samples/u1/a.wav')).toEqual(new Uint8Array([9, 8, 7]));
		expect(await store.get('samples/u1/missing.wav')).toBeNull();
	});

	it('treats deleting a missing file as success', async () => {
		const { store, calls } = make(() => new Response(null, { status: 404 }));
		await expect(store.delete('samples/u1/gone.wav')).resolves.toBeUndefined();
		expect(calls[0].method).toBe('DELETE');
	});

	it('raises a helpful error on 401', async () => {
		const { store } = make(() => new Response('Unauthorized', { status: 401 }));
		const err = await store.put('samples/x.wav', new Uint8Array([1])).catch((e) => e);
		expect(err).toBeInstanceOf(BunnyStorageError);
		expect(err.status).toBe(401);
		expect(err.message).toContain('STORAGE_ACCESS_KEY');
	});

	it('rejects keys that try to escape the zone', () => {
		const { store } = make(() => new Response(null));
		expect(() => store.urlFor('../other-zone/x')).toThrow(BunnyStorageError);
		expect(() => store.urlFor('')).toThrow(BunnyStorageError);
	});

	it('checks access by listing the zone root', async () => {
		const { store, calls } = make(() => Response.json([]));
		await store.check();
		expect(calls[0].method).toBe('GET');
		expect(calls[0].url).toBe('https://uk.storage.bunnycdn.com/neon-samples/');
	});
});
