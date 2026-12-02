import { randomUUID } from 'node:crypto';
import { getDb } from './db';
import { bus } from './events';
import { SongSchema, emptySong, type Song } from '#lib/song/schema.ts';

export class NotFoundError extends Error {}
export class ConflictError extends Error {
	constructor(public current: { version: number; song: Song }) {
		super('Project was changed elsewhere');
	}
}

export interface ProjectRecord {
	id: string;
	title: string;
	version: number;
	song: Song;
	updatedAt: string;
}

const now = () => new Date().toISOString();

export async function listProjects(userId: string) {
	const db = await getDb();
	return db
		.selectFrom('projects')
		.select(['id', 'title', 'version', 'updated_at'])
		.where('owner_id', '=', userId)
		.orderBy('updated_at', 'desc')
		.execute();
}

export async function createProject(userId: string, song: Song = emptySong()): Promise<ProjectRecord> {
	const db = await getDb();
	const parsed = SongSchema.parse(song);
	const id = randomUUID();
	const ts = now();
	await db
		.insertInto('projects')
		.values({ id, owner_id: userId, title: parsed.title, song: JSON.stringify(parsed), version: 1, created_at: ts, updated_at: ts, last_source: 'editor', last_client_id: null, last_note: null })
		.execute();
	return { id, title: parsed.title, version: 1, song: parsed, updatedAt: ts };
}

export async function getProject(userId: string, id: string): Promise<ProjectRecord> {
	const db = await getDb();
	const row = await db
		.selectFrom('projects')
		.selectAll()
		.where('id', '=', id)
		.where('owner_id', '=', userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError(`Project ${id} not found`);
	return { id: row.id, title: row.title, version: row.version, song: SongSchema.parse(JSON.parse(row.song)), updatedAt: row.updated_at };
}

/**
 * Replace the song. If baseVersion is given and doesn't match, throws ConflictError
 * (optimistic concurrency between the editor, MCP clients and the assistant).
 */
export async function saveSong(
	userId: string,
	id: string,
	song: Song,
	opts: { baseVersion?: number; source: string; clientId?: string; note?: string }
): Promise<ProjectRecord> {
	const db = await getDb();
	const parsed = SongSchema.parse(song);
	const current = await getProject(userId, id);
	if (opts.baseVersion !== undefined && opts.baseVersion !== current.version) {
		throw new ConflictError({ version: current.version, song: current.song });
	}
	const version = current.version + 1;
	const ts = now();
	const res = await db
		.updateTable('projects')
		.set({ song: JSON.stringify(parsed), title: parsed.title, version, updated_at: ts, last_source: opts.source, last_client_id: opts.clientId ?? null, last_note: opts.note ?? null })
		.where('id', '=', id)
		.where('owner_id', '=', userId)
		.where('version', '=', current.version)
		.executeTakeFirst();
	if (Number(res.numUpdatedRows) === 0) {
		const latest = await getProject(userId, id);
		throw new ConflictError({ version: latest.version, song: latest.song });
	}
	bus.publish({ type: 'song', projectId: id, version, song: parsed, source: opts.source, clientId: opts.clientId, note: opts.note });
	return { id, title: parsed.title, version, song: parsed, updatedAt: ts };
}

/** Read-modify-write with automatic retry on conflict. Used by tools. */
export async function mutateSong(
	userId: string,
	id: string,
	fn: (song: Song) => void | Promise<void>,
	opts: { source: string; note?: string }
): Promise<ProjectRecord> {
	for (let attempt = 0; attempt < 5; attempt++) {
		const p = await getProject(userId, id);
		const draft = structuredClone(p.song);
		await fn(draft);
		try {
			return await saveSong(userId, id, draft, { baseVersion: p.version, ...opts });
		} catch (e) {
			if (!(e instanceof ConflictError)) throw e;
		}
	}
	throw new Error('Could not save after repeated conflicts');
}

export async function deleteProject(userId: string, id: string) {
	const db = await getDb();
	await db.deleteFrom('projects').where('id', '=', id).where('owner_id', '=', userId).execute();
}

/**
 * Cheap check used by the live-update stream on every server instance: returns the change
 * if the project has moved past `sinceVersion`, otherwise null.
 */
export async function getChangeSince(userId: string, id: string, sinceVersion: number) {
	const db = await getDb();
	const row = await db
		.selectFrom('projects')
		.select(['version', 'song', 'last_source', 'last_client_id', 'last_note'])
		.where('id', '=', id)
		.where('owner_id', '=', userId)
		.where('version', '>', sinceVersion)
		.executeTakeFirst();
	if (!row) return null;
	return {
		version: Number(row.version),
		song: SongSchema.parse(JSON.parse(row.song)),
		source: row.last_source ?? 'editor',
		clientId: row.last_client_id ?? undefined,
		note: row.last_note ?? undefined
	};
}
