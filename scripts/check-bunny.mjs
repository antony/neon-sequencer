// Checks the database and sample storage using the same settings as the app.
// Usage: node --env-file=.env scripts/check-bunny.mjs   (or: pnpm check:bunny)
import { createClient } from '@libsql/client';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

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
if ((env.STORAGE_DRIVER || 'local') === 'local') {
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
}
else {
	const bunny = env.STORAGE_DRIVER === 'bunny';
	const region = bunny ? env.BUNNY_STORAGE_REGION : env.S3_REGION;
	const bucket = bunny ? env.BUNNY_STORAGE_ZONE : env.S3_BUCKET;
	const endpoint = bunny ? `https://${region}-s3.storage.bunnycdn.com` : env.S3_ENDPOINT;
	const accessKeyId = bunny ? env.BUNNY_STORAGE_ZONE : env.S3_ACCESS_KEY_ID;
	const secretAccessKey = bunny ? env.BUNNY_STORAGE_PASSWORD : env.S3_SECRET_ACCESS_KEY;
	if (!region || !bucket || !accessKeyId || !secretAccessKey) fail('storage settings are incomplete');
	else {
		const s3 = new S3Client({
			region,
			endpoint,
			forcePathStyle: !!endpoint,
			requestChecksumCalculation: 'WHEN_REQUIRED',
			responseChecksumValidation: 'WHEN_REQUIRED',
			credentials: { accessKeyId, secretAccessKey }
		});
		const key = `healthcheck/${Date.now()}.txt`;
		const body = `neon-sequencer check ${new Date().toISOString()}`;
		try {
			await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'text/plain' }));
			ok(`uploaded ${key} to ${endpoint}/${bucket}`);
			const got = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
			const text = await got.Body.transformToString();
			text === body ? ok('read it back intact') : fail('read back different content');
			await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
			ok('deleted it');
		} catch (e) {
			fail('storage round trip failed', e);
		}
	}
}

process.exit(failed ? 1 : 0);
