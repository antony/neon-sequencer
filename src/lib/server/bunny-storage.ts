import { createHash } from 'node:crypto';

/**
 * Bunny Edge Storage via its HTTP API (works with any storage zone; S3 compatibility not needed).
 *   PUT/GET/DELETE https://{hostname}/{zone}/{path}   header AccessKey: <zone password>
 * Docs: https://bunny.net/docs/storage/http
 */
export interface BunnyStorageOptions {
	zone: string;
	accessKey: string;
	/** e.g. uk.storage.bunnycdn.com (a leading https:// or trailing slash is tolerated) */
	hostname: string;
	fetch?: typeof fetch;
	/** per-request timeout, ms */
	timeoutMs?: number;
}

// Written without TypeScript-only syntax (e.g. parameter properties) so Node can run this
// file directly for scripts/check-bunny.mjs.
export class BunnyStorageError extends Error {
	status?: number;
	constructor(message: string, status?: number) {
		super(message);
		this.status = status;
	}
}

export class BunnyStorage {
	private opts: BunnyStorageOptions;
	private base: string;
	private fetch: typeof fetch;
	private timeoutMs: number;

	constructor(opts: BunnyStorageOptions) {
		this.opts = opts;
		const host = opts.hostname.replace(/^https?:\/\//, '').replace(/\/+$/, '');
		this.base = `https://${host}/${encodeURIComponent(opts.zone)}`;
		this.fetch = opts.fetch ?? fetch;
		this.timeoutMs = opts.timeoutMs ?? 30000;
	}

	/** Build the URL for a key, encoding each path segment and rejecting traversal. */
	urlFor(key: string): string {
		const segments = key.split('/').filter((s) => s.length > 0);
		if (!segments.length || segments.some((s) => s === '.' || s === '..')) {
			throw new BunnyStorageError(`Invalid storage key: ${key}`);
		}
		return `${this.base}/${segments.map(encodeURIComponent).join('/')}`;
	}

	private async request(method: string, url: string, init: RequestInit = {}) {
		const headers = new Headers(init.headers);
		headers.set('AccessKey', this.opts.accessKey);
		try {
			return await this.fetch(url, { ...init, method, headers, signal: AbortSignal.timeout(this.timeoutMs) });
		} catch (e) {
			throw new BunnyStorageError(`Bunny Storage ${method} failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async fail(method: string, res: Response): Promise<never> {
		const detail = (await res.text().catch(() => '')).slice(0, 200);
		const hint = res.status === 401 ? ' (check STORAGE_ACCESS_KEY and STORAGE_HOSTNAME)' : '';
		throw new BunnyStorageError(`Bunny Storage ${method} returned ${res.status}${hint}${detail ? `: ${detail}` : ''}`, res.status);
	}

	async put(key: string, data: Uint8Array, contentType = 'application/octet-stream') {
		const checksum = createHash('sha256').update(data).digest('hex').toUpperCase();
		const res = await this.request('PUT', this.urlFor(key), {
			body: data as BodyInit,
			headers: { 'Content-Type': contentType, Checksum: checksum }
		});
		if (!res.ok) await this.fail('upload', res);
	}

	async get(key: string): Promise<Uint8Array | null> {
		const res = await this.request('GET', this.urlFor(key));
		if (res.status === 404) return null;
		if (!res.ok) await this.fail('download', res);
		return new Uint8Array(await res.arrayBuffer());
	}

	async delete(key: string) {
		const res = await this.request('DELETE', this.urlFor(key));
		if (res.status === 404) return; // already gone
		if (!res.ok) await this.fail('delete', res);
	}

	/** Cheap read-only check that the zone and key work: lists the zone's top-level folder. */
	async check() {
		const res = await this.request('GET', `${this.base}/`, { headers: { Accept: 'application/json' } });
		if (!res.ok) await this.fail('list', res);
	}
}
