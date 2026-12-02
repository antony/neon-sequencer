import { randomUUID } from 'node:crypto';
import { getDb } from './db';
import { getBlobStore } from './storage';
import { config } from './config';
import { inferTags } from '#lib/song/music.ts';

const AUDIO_EXT: Record<string, string> = {
	wav: 'audio/wav',
	mp3: 'audio/mpeg',
	ogg: 'audio/ogg',
	flac: 'audio/flac',
	aif: 'audio/aiff',
	aiff: 'audio/aiff',
	m4a: 'audio/mp4'
};

export interface SampleInfo {
	id: string;
	name: string;
	path: string;
	tags: string[];
	contentType: string;
	size: number;
}

type Row = { id: string; name: string; path: string; tags: string; content_type: string; size: number };
const toInfo = (r: Row): SampleInfo => ({
	id: r.id,
	name: r.name,
	path: r.path,
	tags: r.tags ? r.tags.split(' ') : [],
	contentType: r.content_type,
	size: r.size
});

/** Import one audio file. `path` is the file's path within the imported folder, used for tags. */
export async function importSample(userId: string, file: File, path?: string): Promise<SampleInfo> {
	const relPath = (path || file.name).replace(/^\/+/, '');
	const ext = relPath.split('.').pop()?.toLowerCase() ?? '';
	const contentType = AUDIO_EXT[ext];
	if (!contentType) throw new Error(`Unsupported file type: ${relPath}`);
	if (file.size > config.maxSampleBytes) throw new Error(`File too large: ${relPath}`);

	const id = randomUUID();
	const storageKey = `samples/${userId}/${id}.${ext}`;
	await getBlobStore().put(storageKey, new Uint8Array(await file.arrayBuffer()), contentType);

	const row = {
		id,
		owner_id: userId,
		name: relPath.split('/').pop()!.replace(/\.[^.]+$/, ''),
		path: relPath,
		tags: inferTags(relPath).join(' '),
		content_type: contentType,
		size: file.size,
		storage_key: storageKey,
		created_at: new Date().toISOString()
	};
	const db = await getDb();
	await db.insertInto('samples').values(row).execute();
	return toInfo(row);
}

export async function listSamples(userId: string, query?: string, limit = 500): Promise<SampleInfo[]> {
	const db = await getDb();
	let q = db
		.selectFrom('samples')
		.select(['id', 'name', 'path', 'tags', 'content_type', 'size'])
		.where('owner_id', '=', userId);
	for (const word of (query ?? '').toLowerCase().split(/\s+/).filter(Boolean)) {
		q = q.where((eb) => eb.or([eb('path', 'like', `%${word}%`), eb('tags', 'like', `%${word}%`)]));
	}
	return (await q.orderBy('path').limit(limit).execute()).map(toInfo);
}

export async function getSampleAudio(userId: string, id: string) {
	const db = await getDb();
	const row = await db
		.selectFrom('samples')
		.select(['storage_key', 'content_type'])
		.where('id', '=', id)
		.where('owner_id', '=', userId)
		.executeTakeFirst();
	if (!row) return null;
	const data = await getBlobStore().get(row.storage_key);
	return data ? { data, contentType: row.content_type } : null;
}

export async function sampleExists(userId: string, id: string) {
	const db = await getDb();
	return !!(await db.selectFrom('samples').select('id').where('id', '=', id).where('owner_id', '=', userId).executeTakeFirst());
}

export async function deleteSample(userId: string, id: string) {
	const db = await getDb();
	const row = await db
		.selectFrom('samples')
		.select('storage_key')
		.where('id', '=', id)
		.where('owner_id', '=', userId)
		.executeTakeFirst();
	if (!row) return;
	await getBlobStore().delete(row.storage_key);
	await db.deleteFrom('samples').where('id', '=', id).execute();
}
