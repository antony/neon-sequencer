import type { Client, InValue, Transaction } from '@libsql/client';
import {
	SqliteAdapter,
	SqliteIntrospector,
	SqliteQueryCompiler,
	type CompiledQuery,
	type DatabaseConnection,
	type Dialect,
	type Driver,
	type Kysely,
	type QueryResult
} from 'kysely';

/**
 * Minimal Kysely dialect for libSQL (Bunny Database, Turso, or a local file).
 * Each Kysely connection is a lightweight wrapper over the shared client; transactions use
 * libSQL's interactive transaction API, which is safe over the HTTP protocol (a bare
 * BEGIN/COMMIT on a shared HTTP client would not be).
 */
export class LibsqlDialect implements Dialect {
	constructor(private client: Client) {}
	createAdapter() {
		return new SqliteAdapter();
	}
	createDriver(): Driver {
		return new LibsqlDriver(this.client);
	}
	createIntrospector(db: Kysely<any>) {
		return new SqliteIntrospector(db);
	}
	createQueryCompiler() {
		return new SqliteQueryCompiler();
	}
}

class LibsqlConnection implements DatabaseConnection {
	tx?: Transaction;
	constructor(private client: Client) {}

	async executeQuery<R>(q: CompiledQuery): Promise<QueryResult<R>> {
		const target = this.tx ?? this.client;
		const rs = await target.execute({ sql: q.sql, args: q.parameters as InValue[] });
		return {
			rows: rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]]))) as R[],
			numAffectedRows: BigInt(rs.rowsAffected),
			insertId: rs.lastInsertRowid
		};
	}

	// eslint-disable-next-line require-yield
	async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
		throw new Error('Streaming queries are not supported by the libSQL dialect');
	}
}

class LibsqlDriver implements Driver {
	constructor(private client: Client) {}
	async init() {}
	async acquireConnection() {
		return new LibsqlConnection(this.client);
	}
	async beginTransaction(conn: DatabaseConnection) {
		(conn as LibsqlConnection).tx = await this.client.transaction('write');
	}
	async commitTransaction(conn: DatabaseConnection) {
		const c = conn as LibsqlConnection;
		await c.tx?.commit();
		c.tx = undefined;
	}
	async rollbackTransaction(conn: DatabaseConnection) {
		const c = conn as LibsqlConnection;
		await c.tx?.rollback();
		c.tx = undefined;
	}
	async releaseConnection(conn: DatabaseConnection) {
		const c = conn as LibsqlConnection;
		c.tx?.close();
		c.tx = undefined;
	}
	async destroy() {
		this.client.close();
	}
}
