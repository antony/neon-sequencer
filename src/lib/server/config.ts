import * as env from '$app/env/private';

/**
 * All infrastructure choices are driven by env vars (declared in src/env.ts) so production
 * can swap SQLite -> Postgres and local disk -> S3-compatible storage without code changes.
 */
export const config = {
	databaseUrl: env.BUNNY_DATABASE_URL || env.DATABASE_URL,
	databaseAuthToken: env.BUNNY_DATABASE_AUTH_TOKEN || env.DATABASE_AUTH_TOKEN,
	livePollMs: env.LIVE_POLL_MS,
	/** "bunny" automatically when a storage zone is attached (its STORAGE_* vars are present) */
	storageDriver: env.STORAGE_DRIVER ?? (env.STORAGE_ZONE && env.STORAGE_ACCESS_KEY ? 'bunny' : 'local'),
	storageDir: env.STORAGE_DIR,
	bunnyStorage: {
		zone: env.STORAGE_ZONE,
		accessKey: env.STORAGE_ACCESS_KEY,
		// Frankfurt is storage.bunnycdn.com, other regions <region>.storage.bunnycdn.com
		hostname:
			env.STORAGE_HOSTNAME ??
			(env.STORAGE_REGION && env.STORAGE_REGION !== 'de' ? `${env.STORAGE_REGION}.storage.bunnycdn.com` : 'storage.bunnycdn.com')
	},
	s3: {
		bucket: env.S3_BUCKET,
		region: env.S3_REGION,
		endpoint: env.S3_ENDPOINT,
		accessKeyId: env.S3_ACCESS_KEY_ID,
		secretAccessKey: env.S3_SECRET_ACCESS_KEY
	},
	connectionsSecret: env.CONNECTIONS_SECRET,
	freesound: {
		apiKey: env.FREESOUND_API_KEY,
		clientId: env.FREESOUND_CLIENT_ID,
		clientSecret: env.FREESOUND_CLIENT_SECRET,
		/** testing only: point at a mock Freesound */
		apiUrl: env.FREESOUND_API_URL
	},
	anthropicApiKey: env.ANTHROPIC_API_KEY,
	anthropicModel: env.ANTHROPIC_MODEL,
	maxSampleBytes: env.MAX_SAMPLE_BYTES
};
