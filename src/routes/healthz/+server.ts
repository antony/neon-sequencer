import { sql } from 'kysely';
import { getDb } from '#lib/server/db/index.ts';
import type { RequestHandler } from './$types';

/** Readiness/liveness check for Magic Containers: the server is up and the database answers. */
export const GET: RequestHandler = async () => {
	try {
		const db = await getDb();
		await sql`select 1`.execute(db);
		return new Response('ok', { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		console.error('health check failed', e);
		return new Response('database unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
	}
};
