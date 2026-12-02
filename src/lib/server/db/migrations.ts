import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Portable migrations: only text/integer columns, no dialect-specific defaults.
export const migrations: Record<string, Migration> = {
	'001_initial': {
		async up(db: Kysely<any>) {
			await db.schema
				.createTable('users')
				.addColumn('id', 'text', (c) => c.primaryKey())
				.addColumn('email', 'text', (c) => c.notNull().unique())
				.addColumn('display_name', 'text', (c) => c.notNull())
				.addColumn('password_hash', 'text', (c) => c.notNull())
				.addColumn('created_at', 'text', (c) => c.notNull())
				.execute();

			await db.schema
				.createTable('sessions')
				.addColumn('id', 'text', (c) => c.primaryKey())
				.addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
				.addColumn('expires_at', 'text', (c) => c.notNull())
				.execute();

			await db.schema
				.createTable('api_tokens')
				.addColumn('id', 'text', (c) => c.primaryKey())
				.addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
				.addColumn('name', 'text', (c) => c.notNull())
				.addColumn('token_hash', 'text', (c) => c.notNull().unique())
				.addColumn('created_at', 'text', (c) => c.notNull())
				.addColumn('last_used_at', 'text')
				.execute();

			await db.schema
				.createTable('projects')
				.addColumn('id', 'text', (c) => c.primaryKey())
				.addColumn('owner_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
				.addColumn('title', 'text', (c) => c.notNull())
				.addColumn('song', 'text', (c) => c.notNull())
				.addColumn('version', 'integer', (c) => c.notNull().defaultTo(1))
				.addColumn('created_at', 'text', (c) => c.notNull())
				.addColumn('updated_at', 'text', (c) => c.notNull())
				.execute();
			await db.schema.createIndex('projects_owner_idx').on('projects').column('owner_id').execute();

			await db.schema
				.createTable('samples')
				.addColumn('id', 'text', (c) => c.primaryKey())
				.addColumn('owner_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
				.addColumn('name', 'text', (c) => c.notNull())
				.addColumn('path', 'text', (c) => c.notNull())
				.addColumn('tags', 'text', (c) => c.notNull())
				.addColumn('content_type', 'text', (c) => c.notNull())
				.addColumn('size', 'integer', (c) => c.notNull())
				.addColumn('storage_key', 'text', (c) => c.notNull())
				.addColumn('created_at', 'text', (c) => c.notNull())
				.execute();
			await db.schema.createIndex('samples_owner_idx').on('samples').column('owner_id').execute();
		},
		async down(db: Kysely<any>) {
			for (const t of ['samples', 'projects', 'api_tokens', 'sessions', 'users']) {
				await db.schema.dropTable(t).execute();
			}
		}
	},
	'002_project_change_meta': {
		async up(db: Kysely<any>) {
			for (const col of ['last_source', 'last_client_id', 'last_note']) {
				await db.schema.alterTable('projects').addColumn(col, 'text').execute();
			}
		},
		async down(db: Kysely<any>) {
			for (const col of ['last_source', 'last_client_id', 'last_note']) {
				await db.schema.alterTable('projects').dropColumn(col).execute();
			}
		}
	}
};
