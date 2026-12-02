import * as env from '$app/env/private';

/**
 * All infrastructure choices are driven by env vars (declared in src/env.ts) so production
 * can swap SQLite -> Postgres and local disk -> S3-compatible storage without code changes.
 */
export const config = {
	databaseUrl: env.BUNNY_DATABASE_URL || env.DATABASE_URL,
	databaseAuthToken: env.BUNNY_DATABASE_AUTH_TOKEN || env.DATABASE_AUTH_TOKEN,
	livePollMs: env.LIVE_POLL_MS,
	storageDriver: env.STORAGE_DRIVER,
	storageDir: env.STORAGE_DIR,
	s3:
		env.STORAGE_DRIVER === 'bunny'
			? {
					// Bunny Storage S3 API: bucket and access key are the zone name, secret is the zone password
					bucket: env.BUNNY_STORAGE_ZONE,
					region: env.BUNNY_STORAGE_REGION,
					endpoint: `https://${env.BUNNY_STORAGE_REGION}-s3.storage.bunnycdn.com`,
					accessKeyId: env.BUNNY_STORAGE_ZONE,
					secretAccessKey: env.BUNNY_STORAGE_PASSWORD
				}
			: {
					bucket: env.S3_BUCKET,
					region: env.S3_REGION,
					endpoint: env.S3_ENDPOINT,
					accessKeyId: env.S3_ACCESS_KEY_ID,
					secretAccessKey: env.S3_SECRET_ACCESS_KEY
				},
	anthropicApiKey: env.ANTHROPIC_API_KEY,
	anthropicModel: env.ANTHROPIC_MODEL,
	maxSampleBytes: env.MAX_SAMPLE_BYTES
};
