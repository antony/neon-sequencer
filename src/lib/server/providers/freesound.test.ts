import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FreesoundClient, FreesoundError, buildFilter, licenceAllowsCommercial } from './freesound.ts';

function mock(respond: (url: URL, init: RequestInit) => Response) {
	const calls: { url: URL; init: RequestInit }[] = [];
	const fn = (async (input: string | URL, init: RequestInit = {}) => {
		const url = new URL(String(input));
		calls.push({ url, init });
		return respond(url, init);
	}) as unknown as typeof fetch;
	return { client: new FreesoundClient({ fetch: fn }), calls };
}

const result = {
	id: 123,
	name: 'Dusty Kick.wav',
	tags: ['kick', 'lofi'],
	username: 'beatmaker',
	license: 'Creative Commons 0',
	duration: 0.4,
	bpm: 0,
	tonality: '',
	loopable: false,
	single_event: true,
	previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/0/123_hq.mp3', 'preview-lq-mp3': 'https://cdn.freesound.org/previews/0/123_lq.mp3' },
	url: 'https://freesound.org/people/beatmaker/sounds/123/',
	type: 'wav'
};

describe('buildFilter', () => {
	it('one-shots: single events, short', () => {
		expect(buildFilter({ query: 'kick', kind: 'one-shot' })).toBe('single_event:true duration:[0 TO 3]');
	});
	it('loops matched to tempo and key, commercial-safe licences', () => {
		expect(buildFilter({ query: 'drums', kind: 'loop', bpm: 124, key: 'A minor', licence: 'commercial' })).toBe(
			'loopable:true bpm:[120 TO 128] tonality:"A minor" license:("Attribution" OR "Creative Commons 0")'
		);
	});
	it('ignores tempo for one-shots and strips quotes from keys', () => {
		expect(buildFilter({ query: 'x', kind: 'one-shot', bpm: 120, key: 'C" major' })).toBe('single_event:true duration:[0 TO 3] tonality:"C major"');
	});
});

describe('FreesoundClient', () => {
	it('searches with a Token header and maps results', async () => {
		const { client, calls } = mock(() => Response.json({ count: 42, next: 'https://freesound.org/apiv2/search/?page=2', results: [result] }));
		const r = await client.search({ apiKey: 'KEY' }, { query: 'dusty kick', kind: 'one-shot', pageSize: 500 });
		const { url, init } = calls[0];
		expect(url.pathname).toBe('/apiv2/search/');
		expect(url.searchParams.get('query')).toBe('dusty kick');
		expect(url.searchParams.get('filter')).toBe('single_event:true duration:[0 TO 3]');
		expect(url.searchParams.get('page_size')).toBe('150');
		expect(url.searchParams.get('fields')).toContain('previews');
		expect((init.headers as Record<string, string>).Authorization).toBe('Token KEY');
		expect(r).toMatchObject({ total: 42, hasMore: true });
		expect(r.results[0]).toMatchObject({
			id: '123',
			author: 'beatmaker',
			licence: 'Creative Commons 0',
			bpm: null,
			key: null,
			oneShot: true,
			previewUrl: 'https://cdn.freesound.org/previews/0/123_hq.mp3'
		});
	});

	it('prefers the OAuth bearer token when present', async () => {
		const { client, calls } = mock(() => Response.json({ count: 0, next: null, results: [] }));
		await client.search({ accessToken: 'AT', apiKey: 'KEY' }, { query: 'x' });
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer AT');
	});

	it('explains rate limiting and bad keys', async () => {
		const limited = mock(() => new Response('slow down', { status: 429 }));
		await expect(limited.client.search({ apiKey: 'K' }, { query: 'x' })).rejects.toThrow(/rate limit/);
		const bad = mock(() => new Response('nope', { status: 401 }));
		await expect(bad.client.verifyApiKey('bad-key-value')).rejects.toThrow(/invalid or expired/);
	});

	it('refuses to fetch previews from other hosts', async () => {
		const { client } = mock(() => new Response(new Uint8Array([1])));
		await expect(client.downloadPreview('https://evil.example/x.mp3')).rejects.toBeInstanceOf(FreesoundError);
		await expect(client.downloadPreview('https://cdn.freesound.org/previews/0/1.mp3')).resolves.toEqual(new Uint8Array([1]));
	});

	it('rejects non-numeric sound ids', async () => {
		const { client } = mock(() => Response.json(result));
		await expect(client.get({ apiKey: 'K' }, '../me')).rejects.toBeInstanceOf(FreesoundError);
	});
});

describe('OAuth with PKCE', () => {
	it('builds the authorize URL with an S256 challenge of the verifier', () => {
		const { verifier, challenge, state } = FreesoundClient.pkce();
		expect(challenge).toBe(createHash('sha256').update(verifier, 'ascii').digest('base64url'));
		expect(challenge).not.toMatch(/[=+/]/);
		const url = new URL(new FreesoundClient().authorizeUrl({ clientId: 'CID', redirectUri: 'https://app.test/cb', state, challenge }));
		expect(url.origin + url.pathname).toBe('https://freesound.org/apiv2/oauth2/authorize/');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			client_id: 'CID',
			response_type: 'code',
			redirect_uri: 'https://app.test/cb',
			code_challenge: challenge,
			code_challenge_method: 'S256',
			state
		});
	});

	it('exchanges the code with the verifier and no secret', async () => {
		const { client, calls } = mock(() => Response.json({ access_token: 'AT', refresh_token: 'RT', expires_in: 86399, scope: 'read write' }));
		const before = Date.now();
		const t = await client.exchangeCode({ clientId: 'CID', code: 'CODE', redirectUri: 'https://app.test/cb', verifier: 'VER' });
		const form = new URLSearchParams(String(calls[0].init.body));
		expect(calls[0].url.pathname).toBe('/apiv2/oauth2/access_token/');
		expect(Object.fromEntries(form)).toEqual({ client_id: 'CID', grant_type: 'authorization_code', code: 'CODE', redirect_uri: 'https://app.test/cb', code_verifier: 'VER' });
		expect(t.accessToken).toBe('AT');
		expect(t.expiresAt).toBeGreaterThanOrEqual(before + 86399_000);
	});
});

describe('licenceAllowsCommercial', () => {
	it('blocks NonCommercial only', () => {
		expect(licenceAllowsCommercial('Creative Commons 0')).toBe(true);
		expect(licenceAllowsCommercial('Attribution')).toBe(true);
		expect(licenceAllowsCommercial('Attribution NonCommercial')).toBe(false);
	});
});
