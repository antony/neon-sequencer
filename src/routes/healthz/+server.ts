import { sql } from 'kysely';
import { getDb } from '#lib/server/db/index.ts';
import { getBlobStore } from '#lib/server/storage.ts';
import type { RequestHandler } from './$types';

/**
 * Readiness/liveness check for Magic Containers: the database answers and sample storage
 * (the persistent volume at /samples in production) can be written to.
 */
export const GET: RequestHandler = async () => {
	const problems: string[] = [];
	try {
		const db = await getDb();
		await sql`select 1`.execute(db);
	} catch (e) {
		console.error('health check: database', e);
		problems.push('database unavailable');
	}
	try {
		await getBlobStore().check?.();
	} catch (e) {
		console.error('health check: storage', e);
		problems.push(e instanceof Error ? e.message : 'storage unavailable');
	}
	return new Response(problems.length ? problems.join('\n') : 'ok', {
		status: problems.length ? 503 : 200,
		headers: { 'cache-control': 'no-store' }
	});
};
