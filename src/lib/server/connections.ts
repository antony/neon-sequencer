import { randomUUID } from 'node:crypto';
import { dev } from '$app/env';
import { getDb } from './db';
import { config } from './config';
import { SecretBox } from './secrets';
import { FreesoundClient, FreesoundError, type FreesoundAuth } from './providers/freesound';

/**
 * Connected accounts for online sample providers, per user. Credentials are encrypted
 * at rest (CONNECTIONS_SECRET). New providers are added to PROVIDERS and handled in
 * the provider-specific functions below.
 */

export type ProviderId = 'freesound';
export type AuthType = 'oauth' | 'api_key';

export interface ProviderInfo {
	id: ProviderId;
	name: string;
	description: string;
	homepage: string;
	signupUrl: string;
	/** what each connection method gives you */
	capabilities: { previews: boolean; originals: boolean };
}

export const PROVIDERS: ProviderInfo[] = [
	{
		id: 'freesound',
		name: 'Freesound',
		description: 'Over 600,000 Creative Commons sounds: drum hits, loops, instruments, textures.',
		homepage: 'https://freesound.org',
		signupUrl: 'https://freesound.org/apiv2/apply',
		capabilities: { previews: true, originals: true }
	}
];

export interface ConnectionStatus {
	provider: ProviderInfo;
	/** app-wide settings from env */
	app: { apiKey: boolean; oauth: boolean };
	/** the user's own connection, if any */
	connection: { authType: AuthType; accountName: string | null; connectedAt: string } | null;
	/** what this user can do right now */
	access: 'none' | 'previews' | 'originals';
}

type OAuthCreds = { accessToken: string; refreshToken: string; expiresAt: number };
type ApiKeyCreds = { apiKey: string };

let box: SecretBox | undefined;
function secretBox(): SecretBox {
	if (box) return box;
	let secret = config.connectionsSecret;
	if (!secret) {
		if (!dev) throw new Error('CONNECTIONS_SECRET must be set to store connected accounts');
		secret = 'dev-only-connections-secret-do-not-use-in-production';
	}
	box = new SecretBox(secret);
	return box;
}

export const freesound = new FreesoundClient({ baseUrl: config.freesound.apiUrl });

/** Cookie holding the encrypted OAuth state + PKCE verifier during "Connect". */
export const OAUTH_COOKIE = 'oauth_state';

/** Encrypt/decrypt short-lived values such as the OAuth state cookie. */
export const sealValue = (v: unknown) => secretBox().seal(JSON.stringify(v));
export const openValue = <T>(sealed: string): T => JSON.parse(secretBox().open(sealed)) as T;

export function getProvider(id: string): ProviderInfo {
	const p = PROVIDERS.find((p) => p.id === id);
	if (!p) throw new FreesoundError(`Unknown provider: ${id}`);
	return p;
}

async function readConnection(userId: string, provider: ProviderId) {
	const db = await getDb();
	const row = await db
		.selectFrom('connections')
		.selectAll()
		.where('user_id', '=', userId)
		.where('provider', '=', provider)
		.executeTakeFirst();
	if (!row) return null;
	return { row, creds: JSON.parse(secretBox().open(row.credentials)) as OAuthCreds | ApiKeyCreds };
}

async function writeConnection(userId: string, provider: ProviderId, authType: AuthType, creds: OAuthCreds | ApiKeyCreds, accountName: string | null) {
	const db = await getDb();
	const now = new Date().toISOString();
	const sealed = secretBox().seal(JSON.stringify(creds));
	const existing = await db.selectFrom('connections').select('id').where('user_id', '=', userId).where('provider', '=', provider).executeTakeFirst();
	if (existing) {
		await db
			.updateTable('connections')
			.set({ auth_type: authType, credentials: sealed, account_name: accountName, updated_at: now })
			.where('id', '=', existing.id)
			.execute();
	} else {
		await db
			.insertInto('connections')
			.values({ id: randomUUID(), user_id: userId, provider, auth_type: authType, credentials: sealed, account_name: accountName, created_at: now, updated_at: now })
			.execute();
	}
}

export async function disconnect(userId: string, provider: ProviderId) {
	const db = await getDb();
	await db.deleteFrom('connections').where('user_id', '=', userId).where('provider', '=', provider).execute();
}

export async function listConnections(userId: string): Promise<ConnectionStatus[]> {
	return Promise.all(
		PROVIDERS.map(async (provider) => {
			let conn: Awaited<ReturnType<typeof readConnection>> = null;
			try {
				conn = await readConnection(userId, provider.id);
			} catch (e) {
				console.error(`could not read ${provider.id} connection`, e);
			}
			const app = { apiKey: !!config.freesound.apiKey, oauth: !!config.freesound.clientId };
			const authType = conn?.row.auth_type as AuthType | undefined;
			const access: ConnectionStatus['access'] = authType === 'oauth' ? 'originals' : authType === 'api_key' || app.apiKey ? 'previews' : 'none';
			return {
				provider,
				app,
				connection: conn ? { authType: authType!, accountName: conn.row.account_name, connectedAt: conn.row.updated_at } : null,
				access
			};
		})
	);
}

/** Save a user-supplied API key after checking it works. */
export async function saveApiKey(userId: string, provider: ProviderId, apiKey: string) {
	const key = apiKey.trim();
	if (key.length < 8) throw new FreesoundError('That API key looks too short');
	await freesound.verifyApiKey(key);
	await writeConnection(userId, provider, 'api_key', { apiKey: key }, null);
}

export async function saveOAuth(userId: string, provider: ProviderId, tokens: OAuthCreds) {
	const { username } = await freesound.me(tokens.accessToken);
	await writeConnection(userId, provider, 'oauth', tokens, username);
}

/**
 * Credentials for a Freesound request by this user, best first:
 * their OAuth token (refreshed if close to expiry) > their own API key > the app's API key.
 */
export async function freesoundAuth(userId: string): Promise<FreesoundAuth & { canDownloadOriginals: boolean }> {
	const conn = await readConnection(userId, 'freesound');
	if (conn && conn.row.auth_type === 'oauth') {
		let creds = conn.creds as OAuthCreds;
		if (creds.expiresAt - Date.now() < 5 * 60_000 && config.freesound.clientId) {
			try {
				creds = await freesound.refresh({ clientId: config.freesound.clientId, clientSecret: config.freesound.clientSecret, refreshToken: creds.refreshToken });
				await writeConnection(userId, 'freesound', 'oauth', creds, conn.row.account_name);
			} catch (e) {
				console.error('freesound token refresh failed', e);
			}
		}
		if (creds.expiresAt > Date.now()) return { accessToken: creds.accessToken, canDownloadOriginals: true };
	}
	if (conn && conn.row.auth_type === 'api_key') return { apiKey: (conn.creds as ApiKeyCreds).apiKey, canDownloadOriginals: false };
	if (config.freesound.apiKey) return { apiKey: config.freesound.apiKey, canDownloadOriginals: false };
	throw new FreesoundError('Freesound is not set up. Connect an account or add an API key in Settings > Connections.');
}
