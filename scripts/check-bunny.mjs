// Checks the database and sample storage using the same settings as the app.
// Usage: node --env-file=.env scripts/check-bunny.mjs   (or: pnpm check:bunny)
import { createClient } from '@libsql/client';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BunnyStorage } from '../src/lib/server/bunny-storage.ts';

const env = process.env;
let failed = false;
const ok = (msg) => console.log(`  ok   ${msg}`);
const fail = (msg, e) => {
	failed = true;
	console.log(`  FAIL ${msg}${e ? `: ${e.message ?? e}` : ''}`);
};

console.log('Database');
const url = env.BUNNY_DATABASE_URL || env.DATABASE_URL;
if (!url) fail('DATABASE_URL is not set');
else {
	try {
		const db = createClient({ url, authToken: env.BUNNY_DATABASE_AUTH_TOKEN || env.DATABASE_AUTH_TOKEN });
		const rs = await db.execute('select sqlite_version() as v');
		ok(`connected to ${url.replace(/\/\/.*@/, '//')} (SQLite ${rs.rows[0].v})`);
		db.close();
	} catch (e) {
		fail('could not query the database', e);
	}
}

console.log('Storage');
const driver = env.STORAGE_DRIVER || (env.STORAGE_ZONE && env.STORAGE_ACCESS_KEY ? 'bunny' : 'local');
const key = `healthcheck/${Date.now()}.txt`;
const body = `neon-sequencer check ${new Date().toISOString()}`;

async function roundTrip(name, put, get, del) {
	try {
		await put();
		ok(`uploaded ${key} to ${name}`);
		const got = await get();
		got === body ? ok('read it back intact') : fail(`read back ${got === null ? 'nothing' : 'different content'}`);
		await del();
		ok('deleted it');
	} catch (e) {
		fail(`storage round trip on ${name} failed`, e);
	}
}

if (driver === 'local') {
	const dir = resolve(env.STORAGE_DIR || './data/blobs');
	try {
		await mkdir(dir, { recursive: true });
		const probe = join(dir, `.check-${process.pid}`);
		await writeFile(probe, 'ok');
		await rm(probe);
		ok(`local storage at ${dir} is writable`);
	} catch (e) {
		fail(`local storage at ${dir} is not writable`, e);
	}
} else if (driver === 'bunny') {
	// Same variables Magic Containers injects when a storage zone is attached to the app.
	if (!env.STORAGE_ZONE || !env.STORAGE_ACCESS_KEY) fail('STORAGE_ZONE and STORAGE_ACCESS_KEY are required');
	else {
		const hostname =
			env.STORAGE_HOSTNAME ||
			(env.STORAGE_REGION && env.STORAGE_REGION !== 'de' ? `${env.STORAGE_REGION}.storage.bunnycdn.com` : 'storage.bunnycdn.com');
		const store = new BunnyStorage({ zone: env.STORAGE_ZONE, accessKey: env.STORAGE_ACCESS_KEY, hostname });
		const bytes = new TextEncoder().encode(body);
		await roundTrip(
			`${hostname}/${env.STORAGE_ZONE}`,
			() => store.put(key, bytes, 'text/plain'),
			async () => {
				const got = await store.get(key);
				return got && new TextDecoder().decode(got);
			},
			() => store.delete(key)
		);
	}
} else {
	const { region, endpoint, bucket } = { region: env.S3_REGION, endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET };
	if (!region || !bucket || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) fail('S3 settings are incomplete');
	else {
		const s3 = new S3Client({
			region,
			endpoint,
			forcePathStyle: !!endpoint,
			requestChecksumCalculation: 'WHEN_REQUIRED',
			responseChecksumValidation: 'WHEN_REQUIRED',
			credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
		});
		await roundTrip(
			`${endpoint ?? 'S3'}/${bucket}`,
			() => s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'text/plain' })),
			async () => (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToString(),
			() => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
		);
	}
}

process.exit(failed ? 1 : 0);
