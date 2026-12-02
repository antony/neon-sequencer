import { defineEnvVars } from '@sveltejs/kit/env';

const optional = (fallback: string) => (value: string | undefined) => value || fallback;

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'file:./data/app.db (local libSQL file), libsql://<id>.lite.bunnydb.net (Bunny Database) or postgres://...',
		schema: optional('file:./data/app.db')
	},
	DATABASE_AUTH_TOKEN: { description: 'Bunny Database access token (full access)', schema: (value) => value || undefined },
	// Injected automatically when a Bunny Database is linked to the Magic Containers app; these win if set.
	BUNNY_DATABASE_URL: { schema: (value) => value || undefined },
	BUNNY_DATABASE_AUTH_TOKEN: { schema: (value) => value || undefined },
	LIVE_POLL_MS: { description: 'How often live-update streams check the database for changes', schema: (value) => Number(value || 1500) },
	STORAGE_DRIVER: {
		description: '"local" disk, "bunny" (Bunny Storage HTTP API) or "s3" (any S3-compatible store). Defaults to "bunny" when a storage zone is attached, otherwise "local".',
		schema: (value) => {
			if (!value) return undefined;
			if (value !== 'local' && value !== 's3' && value !== 'bunny') throw new Error('STORAGE_DRIVER must be "local", "bunny" or "s3"');
			return value as 'local' | 's3' | 'bunny';
		}
	},
	// Injected by Magic Containers when a storage zone is attached to the app.
	STORAGE_ZONE: { description: 'Bunny storage zone name', schema: (value) => value || undefined },
	STORAGE_ACCESS_KEY: { description: 'Bunny storage zone password (read/write)', schema: (value) => value || undefined },
	STORAGE_HOSTNAME: { description: 'Bunny storage API hostname, e.g. uk.storage.bunnycdn.com', schema: (value) => value || undefined },
	STORAGE_REGION: { description: 'Bunny storage zone main region code', schema: (value) => value || undefined },
	STORAGE_DIR: { description: 'Folder for sample files when STORAGE_DRIVER=local', schema: optional('./data/blobs') },
	S3_BUCKET: { schema: optional('') },
	S3_REGION: { schema: optional('auto') },
	S3_ENDPOINT: { schema: (value) => value || undefined },
	S3_ACCESS_KEY_ID: { schema: (value) => value || undefined },
	S3_SECRET_ACCESS_KEY: { schema: (value) => value || undefined },
	CONNECTIONS_SECRET: {
		description: 'Secret used to encrypt connected-account credentials at rest. Required in production; any long random string.',
		schema: (value) => value || undefined
	},
	FREESOUND_API_KEY: { description: 'App-wide Freesound API key: search and MP3 previews for everyone', schema: (value) => value || undefined },
	FREESOUND_CLIENT_ID: { description: 'Freesound OAuth client ID: lets users connect their account for original-quality downloads', schema: (value) => value || undefined },
	FREESOUND_CLIENT_SECRET: { description: 'Optional: Freesound treats apps as public clients (PKCE)', schema: (value) => value || undefined },
	FREESOUND_API_URL: { description: 'Testing only: override the Freesound API base URL', schema: (value) => value || undefined },
	ANTHROPIC_API_KEY: { description: 'Claude API key for the in-app assistant', schema: (value) => value || undefined },
	ANTHROPIC_MODEL: { schema: optional('claude-opus-5-5') },
	MAX_SAMPLE_BYTES: { schema: (value) => Number(value || 50 * 1024 * 1024) }
});
