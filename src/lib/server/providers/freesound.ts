import { createHash, randomBytes } from 'node:crypto';

/**
 * Freesound APIv2 client (https://freesound.org/docs/api/).
 * - Search + MP3 previews need only an API key (app-wide or the user's own).
 * - Original-quality downloads need the user's OAuth2 access token (authorization code + PKCE S256).
 * Limits: 60 requests/min and 2000/day; original downloads 30/min and 500/day.
 */

const DEFAULT_API = 'https://freesound.org/apiv2';

export type SampleKind = 'one-shot' | 'loop' | 'any';
export type LicenceFilter = 'any' | 'commercial' | 'cc0';

export interface SearchParams {
	query: string;
	kind?: SampleKind;
	/** match loops to this tempo (± bpmTolerance) */
	bpm?: number;
	bpmTolerance?: number;
	/** e.g. "A minor" - matched against Freesound's estimated key */
	key?: string;
	minDuration?: number;
	maxDuration?: number;
	licence?: LicenceFilter;
	page?: number;
	pageSize?: number;
}

export interface OnlineSample {
	provider: 'freesound';
	id: string;
	name: string;
	tags: string[];
	author: string;
	licence: string;
	duration: number;
	bpm: number | null;
	key: string | null;
	loopable: boolean | null;
	oneShot: boolean | null;
	previewUrl: string | null;
	pageUrl: string;
	originalType: string | null;
}

export interface SearchResult {
	total: number;
	page: number;
	hasMore: boolean;
	results: OnlineSample[];
}

/** Credentials for one request: the user's OAuth token wins, then an API key. */
export interface FreesoundAuth {
	accessToken?: string;
	apiKey?: string;
}

export class FreesoundError extends Error {
	status?: number;
	constructor(message: string, status?: number) {
		super(message);
		this.status = status;
	}
}

const FIELDS = 'id,name,tags,username,license,duration,bpm,tonality,loopable,single_event,previews,url,type';

const quote = (v: string) => `"${v.replace(/["\\]/g, '')}"`;

/** Build Freesound's Solr-style filter string from our search params. */
export function buildFilter(p: SearchParams): string {
	const parts: string[] = [];
	const kind = p.kind ?? 'any';
	if (kind === 'one-shot') parts.push('single_event:true', `duration:[0 TO ${p.maxDuration ?? 3}]`);
	if (kind === 'loop') parts.push('loopable:true');
	if (kind !== 'one-shot' && (p.minDuration !== undefined || p.maxDuration !== undefined)) {
		parts.push(`duration:[${p.minDuration ?? 0} TO ${p.maxDuration ?? '*'}]`);
	}
	if (p.bpm && kind !== 'one-shot') {
		const tol = p.bpmTolerance ?? 4;
		parts.push(`bpm:[${Math.max(1, Math.round(p.bpm - tol))} TO ${Math.round(p.bpm + tol)}]`);
	}
	if (p.key) parts.push(`tonality:${quote(p.key)}`);
	if (p.licence === 'cc0') parts.push('license:"Creative Commons 0"');
	if (p.licence === 'commercial') parts.push('license:("Attribution" OR "Creative Commons 0")');
	return parts.join(' ');
}

function toSample(r: Record<string, unknown>): OnlineSample {
	const previews = (r.previews ?? {}) as Record<string, string>;
	return {
		provider: 'freesound',
		id: String(r.id),
		name: String(r.name ?? ''),
		tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
		author: String(r.username ?? ''),
		licence: String(r.license ?? ''),
		duration: Number(r.duration ?? 0),
		bpm: typeof r.bpm === 'number' && r.bpm > 0 ? r.bpm : null,
		key: typeof r.tonality === 'string' && r.tonality ? r.tonality : null,
		loopable: typeof r.loopable === 'boolean' ? r.loopable : null,
		oneShot: typeof r.single_event === 'boolean' ? r.single_event : null,
		previewUrl: previews['preview-hq-mp3'] ?? previews['preview-lq-mp3'] ?? null,
		pageUrl: String(r.url ?? `https://freesound.org/s/${r.id}/`),
		originalType: typeof r.type === 'string' ? r.type : null
	};
}

/** Commercial use is allowed for CC0 and Attribution (with credit), not NonCommercial. */
export const licenceAllowsCommercial = (licence: string) => !/noncommercial/i.test(licence);

export class FreesoundClient {
	private fetch: typeof fetch;
	private api: string;
	/** hosts preview files may be fetched from */
	private previewHosts: RegExp[];
	/** `baseUrl` is only overridden in tests (FREESOUND_API_URL). */
	constructor(opts: { fetch?: typeof fetch; baseUrl?: string } = {}) {
		this.fetch = opts.fetch ?? fetch;
		this.api = (opts.baseUrl ?? DEFAULT_API).replace(/\/+$/, '');
		const apiHost = new URL(this.api).hostname;
		this.previewHosts = [/(^|\.)freesound\.org$/, new RegExp(`^${apiHost.replace(/\./g, '\\.')}$`)];
	}

	private headers(auth: FreesoundAuth): HeadersInit {
		if (auth.accessToken) return { Authorization: `Bearer ${auth.accessToken}` };
		if (auth.apiKey) return { Authorization: `Token ${auth.apiKey}` };
		throw new FreesoundError('Freesound is not configured: add an API key or connect an account');
	}

	private async check(res: Response, what: string): Promise<Response> {
		if (res.ok) return res;
		const detail = (await res.text().catch(() => '')).slice(0, 200);
		const hint =
			res.status === 401 ? ' (the API key or connection is invalid or expired)' : res.status === 429 ? ' (Freesound rate limit reached; try again later)' : '';
		throw new FreesoundError(`Freesound ${what} failed with ${res.status}${hint}${detail ? `: ${detail}` : ''}`, res.status);
	}

	async search(auth: FreesoundAuth, p: SearchParams): Promise<SearchResult> {
		const page = Math.max(1, p.page ?? 1);
		const pageSize = Math.min(150, Math.max(1, p.pageSize ?? 20));
		const url = new URL(`${this.api}/search/`);
		url.searchParams.set('query', p.query);
		const filter = buildFilter(p);
		if (filter) url.searchParams.set('filter', filter);
		url.searchParams.set('fields', FIELDS);
		url.searchParams.set('page', String(page));
		url.searchParams.set('page_size', String(pageSize));
		const res = await this.check(await this.fetch(url, { headers: this.headers(auth) }), 'search');
		const body = (await res.json()) as { count: number; next: string | null; results: Record<string, unknown>[] };
		return { total: body.count, page, hasMore: !!body.next, results: body.results.map(toSample) };
	}

	async get(auth: FreesoundAuth, id: string): Promise<OnlineSample> {
		if (!/^\d+$/.test(id)) throw new FreesoundError(`Invalid Freesound sound id: ${id}`);
		const url = new URL(`${this.api}/sounds/${id}/`);
		url.searchParams.set('fields', FIELDS);
		const res = await this.check(await this.fetch(url, { headers: this.headers(auth) }), 'lookup');
		return toSample((await res.json()) as Record<string, unknown>);
	}

	/** Original file (needs OAuth). Freesound may redirect to file storage; fetch follows it. */
	async downloadOriginal(accessToken: string, id: string): Promise<Uint8Array> {
		const res = await this.check(
			await this.fetch(`${this.api}/sounds/${id}/download/`, { headers: { Authorization: `Bearer ${accessToken}` } }),
			'download'
		);
		return new Uint8Array(await res.arrayBuffer());
	}

	/** MP3 preview (public CDN URL from the search result). */
	async downloadPreview(previewUrl: string): Promise<Uint8Array> {
		const host = new URL(previewUrl).hostname;
		if (!this.previewHosts.some((re) => re.test(host))) throw new FreesoundError(`Unexpected preview host: ${host}`);
		const res = await this.check(await this.fetch(previewUrl), 'preview download');
		return new Uint8Array(await res.arrayBuffer());
	}

	/** Who an OAuth token belongs to. */
	async me(accessToken: string): Promise<{ username: string }> {
		const res = await this.check(await this.fetch(`${this.api}/me/`, { headers: { Authorization: `Bearer ${accessToken}` } }), 'account lookup');
		const body = (await res.json()) as { username?: string };
		return { username: body.username ?? 'Freesound user' };
	}

	/** Validate an API key with a minimal search. */
	async verifyApiKey(apiKey: string) {
		await this.search({ apiKey }, { query: 'kick', pageSize: 1 });
	}

	// ---- OAuth2 (authorization code + PKCE S256) ----

	static pkce() {
		const verifier = randomBytes(32).toString('base64url');
		const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
		return { verifier, challenge, state: randomBytes(32).toString('base64url') };
	}

	authorizeUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string }) {
		const url = new URL(`${this.api}/oauth2/authorize/`);
		url.searchParams.set('client_id', o.clientId);
		url.searchParams.set('response_type', 'code');
		url.searchParams.set('redirect_uri', o.redirectUri);
		url.searchParams.set('code_challenge', o.challenge);
		url.searchParams.set('code_challenge_method', 'S256');
		url.searchParams.set('state', o.state);
		return url.toString();
	}

	async exchangeCode(o: { clientId: string; clientSecret?: string; code: string; redirectUri: string; verifier: string }) {
		return this.token({
			client_id: o.clientId,
			grant_type: 'authorization_code',
			code: o.code,
			redirect_uri: o.redirectUri,
			code_verifier: o.verifier,
			...(o.clientSecret ? { client_secret: o.clientSecret } : {})
		});
	}

	async refresh(o: { clientId: string; clientSecret?: string; refreshToken: string }) {
		return this.token({
			client_id: o.clientId,
			grant_type: 'refresh_token',
			refresh_token: o.refreshToken,
			...(o.clientSecret ? { client_secret: o.clientSecret } : {})
		});
	}

	private async token(form: Record<string, string>) {
		const res = await this.check(
			await this.fetch(`${this.api}/oauth2/access_token/`, {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams(form)
			}),
			'sign-in'
		);
		const t = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
		if (!t.access_token) throw new FreesoundError('Freesound did not return an access token');
		return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 86400) * 1000 };
	}
}
