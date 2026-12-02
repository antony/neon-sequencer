import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { config } from './config';
import { BunnyStorage } from './bunny-storage';

/**
 * Blob storage abstraction for sample audio:
 *   local  - a folder on disk (development)
 *   bunny  - a Bunny storage zone via its HTTP API; picked automatically when a zone is
 *            attached to the Magic Containers app (it injects STORAGE_ZONE etc.)
 *   s3     - any S3-compatible store
 * Samples stay private: the app streams them to signed-in owners via /api/samples/[id].
 */
export interface BlobStore {
	put(key: string, data: Uint8Array, contentType: string): Promise<void>;
	get(key: string): Promise<Uint8Array | null>;
	delete(key: string): Promise<void>;
	/** Throws if the store can't be written to (used by /healthz). */
	check?(): Promise<void>;
}

class LocalBlobStore implements BlobStore {
	private root = resolve(config.storageDir);

	private pathFor(key: string) {
		const p = resolve(join(this.root, key));
		if (!p.startsWith(this.root + sep)) throw new Error('Invalid storage key');
		return p;
	}
	async put(key: string, data: Uint8Array) {
		const p = this.pathFor(key);
		await mkdir(dirname(p), { recursive: true });
		await writeFile(p, data);
	}
	async get(key: string) {
		try {
			return new Uint8Array(await readFile(this.pathFor(key)));
		} catch {
			return null;
		}
	}
	async delete(key: string) {
		await rm(this.pathFor(key), { force: true });
	}
	async check() {
		const probe = this.pathFor(`.healthcheck-${process.pid}`);
		try {
			await mkdir(this.root, { recursive: true });
			await writeFile(probe, 'ok');
			await rm(probe, { force: true });
		} catch (e) {
			throw new Error(`Sample storage at ${this.root} is not writable: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

class S3BlobStore implements BlobStore {
	private clientPromise = import('@aws-sdk/client-s3').then((m) => ({
		m,
		client: new m.S3Client({
			region: config.s3.region,
			endpoint: config.s3.endpoint,
			forcePathStyle: !!config.s3.endpoint,
			// Recent AWS SDKs add CRC32 checksums to every upload by default; S3-compatible stores
			// (including Bunny's preview S3 API) don't all accept them, so only send them when required.
			requestChecksumCalculation: 'WHEN_REQUIRED',
			responseChecksumValidation: 'WHEN_REQUIRED',
			credentials:
				config.s3.accessKeyId && config.s3.secretAccessKey
					? { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey }
					: undefined
		})
	}));

	async put(key: string, data: Uint8Array, contentType: string) {
		const { m, client } = await this.clientPromise;
		await client.send(
			new m.PutObjectCommand({ Bucket: config.s3.bucket, Key: key, Body: data, ContentType: contentType })
		);
	}
	async get(key: string) {
		const { m, client } = await this.clientPromise;
		try {
			const res = await client.send(new m.GetObjectCommand({ Bucket: config.s3.bucket, Key: key }));
			return res.Body ? await res.Body.transformToByteArray() : null;
		} catch (e) {
			if (e instanceof m.NoSuchKey) return null;
			throw e;
		}
	}
	async delete(key: string) {
		const { m, client } = await this.clientPromise;
		await client.send(new m.DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key }));
	}
}

let store: BlobStore | undefined;
export function getBlobStore(): BlobStore {
	if (store) return store;
	if (config.storageDriver === 'local') {
		store = new LocalBlobStore();
	} else if (config.storageDriver === 'bunny') {
		const { zone, accessKey, hostname } = config.bunnyStorage;
		if (!zone || !accessKey) throw new Error('Storage is set to bunny but STORAGE_ZONE or STORAGE_ACCESS_KEY is missing');
		store = new BunnyStorage({ zone, accessKey, hostname });
	} else {
		const missing = Object.entries({ bucket: config.s3.bucket, region: config.s3.region, accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey })
			.filter(([, v]) => !v)
			.map(([k]) => k);
		if (missing.length) throw new Error(`Storage is set to s3 but these settings are missing: ${missing.join(', ')}`);
		store = new S3BlobStore();
	}
	return store;
}
