import { Kysely, PostgresDialect, type Generated } from 'kysely';
import { Migrator } from 'kysely/migration';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config';
import { migrations } from './migrations';
import { LibsqlDialect } from './libsql-dialect';

/**
 * Database abstraction. Kysely gives one typed query API over libSQL (a local SQLite file in
 * development, Bunny Database in production) and Postgres. Pick the backend with DATABASE_URL:
 *   file:./data/app.db                     local file
 *   libsql://<id>.lite.bunnydb.net         Bunny Database (needs DATABASE_AUTH_TOKEN)
 *   postgres://...                         Postgres
 * Schema uses only portable column types (text, integer) so the same migrations run on all.
 */

export interface UsersTable {
	id: string;
	email: string;
	display_name: string;
	password_hash: string;
	created_at: string;
}

export interface SessionsTable {
	id: string; // sha256 of the cookie token
	user_id: string;
	expires_at: string;
}

export interface ApiTokensTable {
	id: string;
	user_id: string;
	name: string;
	token_hash: string;
	created_at: string;
	last_used_at: string | null;
}

export interface ProjectsTable {
	id: string;
	owner_id: string;
	title: string;
	song: string; // JSON
	version: Generated<number>;
	created_at: string;
	updated_at: string;
	/** who made the latest change, so other server instances can label live updates */
	last_source: string | null;
	last_client_id: string | null;
	last_note: string | null;
}

export interface SamplesTable {
	id: string;
	owner_id: string;
	name: string;
	path: string;
	tags: string; // space separated
	content_type: string;
	size: number;
	storage_key: string;
	created_at: string;
	/** where an online sample came from, e.g. "freesound" (null for uploads) */
	source: string | null;
	source_id: string | null;
	source_url: string | null;
	license: string | null;
	author: string | null;
	/** "original" or "preview" for online samples */
	quality: string | null;
}

export interface ConnectionsTable {
	id: string;
	user_id: string;
	provider: string;
	auth_type: string; // 'oauth' | 'api_key'
	credentials: string; // AES-256-GCM encrypted JSON
	account_name: string | null;
	created_at: string;
	updated_at: string;
}

export interface Database {
	users: UsersTable;
	sessions: SessionsTable;
	api_tokens: ApiTokensTable;
	projects: ProjectsTable;
	samples: SamplesTable;
	connections: ConnectionsTable;
}

async function createDb(): Promise<Kysely<Database>> {
	const url = config.databaseUrl;
	let db: Kysely<Database>;
	if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
		const pg = await import('pg');
		db = new Kysely<Database>({
			dialect: new PostgresDialect({ pool: new pg.default.Pool({ connectionString: url }) })
		});
	} else {
		if (url.startsWith('file:')) mkdirSync(dirname(url.slice(5)), { recursive: true });
		const { createClient } = await import('@libsql/client');
		const client = createClient({ url, authToken: config.databaseAuthToken });
		// Bunny Database enforces foreign keys already; local SQLite files need it switched on.
		if (url.startsWith('file:')) await client.execute('PRAGMA foreign_keys = ON');
		db = new Kysely<Database>({ dialect: new LibsqlDialect(client) });
	}

	const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
	const { error, results } = await migrator.migrateToLatest();
	for (const r of results ?? []) {
		if (r.status === 'Error') console.error(`migration ${r.migrationName} failed`);
	}
	if (error) throw error;
	return db;
}

let dbPromise: Promise<Kysely<Database>> | undefined;

export function getDb(): Promise<Kysely<Database>> {
	dbPromise ??= createDb();
	return dbPromise;
}
