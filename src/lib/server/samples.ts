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
	/** set for samples added from an online provider */
	source: { provider: string; id: string; url: string | null; licence: string | null; author: string | null; quality: string | null } | null;
}

const SAMPLE_COLUMNS = ['id', 'name', 'path', 'tags', 'content_type', 'size', 'source', 'source_id', 'source_url', 'license', 'author', 'quality'] as const;

type Row = {
	id: string;
	name: string;
	path: string;
	tags: string;
	content_type: string;
	size: number;
	source?: string | null;
	source_id?: string | null;
	source_url?: string | null;
	license?: string | null;
	author?: string | null;
	quality?: string | null;
};
const toInfo = (r: Row): SampleInfo => ({
	id: r.id,
	name: r.name,
	path: r.path,
	tags: r.tags ? r.tags.split(' ') : [],
	contentType: r.content_type,
	size: Number(r.size),
	source: r.source
		? { provider: r.source, id: r.source_id ?? '', url: r.source_url ?? null, licence: r.license ?? null, author: r.author ?? null, quality: r.quality ?? null }
		: null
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
		created_at: new Date().toISOString(),
		source: null,
		source_id: null,
		source_url: null,
		license: null,
		author: null,
		quality: null
	};
	const db = await getDb();
	await db.insertInto('samples').values(row).execute();
	return toInfo(row);
}

export interface OnlineImport {
	provider: string;
	sourceId: string;
	sourceUrl: string;
	name: string;
	tags: string[];
	licence: string;
	author: string;
	quality: 'original' | 'preview';
	ext: string;
	data: Uint8Array;
}

/**
 * Store a sample fetched from an online provider, keeping where it came from and its licence.
 * Re-adding the same sound returns the existing sample, unless this copy is a better quality
 * (an original replacing a preview), in which case the audio is swapped in place.
 */
export async function importOnlineSample(userId: string, s: OnlineImport): Promise<SampleInfo> {
	const ext = s.ext.toLowerCase().replace(/^\./, '');
	const contentType = AUDIO_EXT[ext];
	if (!contentType) throw new Error(`Unsupported file type from ${s.provider}: ${ext}`);
	if (s.data.byteLength > config.maxSampleBytes) throw new Error(`Sample is too large (${Math.round(s.data.byteLength / 1e6)} MB)`);
	const db = await getDb();
	const existing = await db
		.selectFrom('samples')
		.select([...SAMPLE_COLUMNS, 'storage_key'])
		.where('owner_id', '=', userId)
		.where('source', '=', s.provider)
		.where('source_id', '=', s.sourceId)
		.executeTakeFirst();
	if (existing && !(existing.quality === 'preview' && s.quality === 'original')) return toInfo(existing);

	const id = existing?.id ?? randomUUID();
	const storageKey = `samples/${userId}/${id}.${ext}`;
	await getBlobStore().put(storageKey, s.data, contentType);
	const fields = {
		name: s.name.replace(/\.[a-z0-9]{2,4}$/i, ''),
		path: `${s.provider}/${s.author}/${s.name}`,
		tags: [...new Set([...s.tags.map((t) => t.toLowerCase()), ...inferTags(s.name)])].slice(0, 16).join(' '),
		content_type: contentType,
		size: s.data.byteLength,
		storage_key: storageKey,
		source: s.provider,
		source_id: s.sourceId,
		source_url: s.sourceUrl,
		license: s.licence,
		author: s.author,
		quality: s.quality
	};
	if (existing) {
		await db.updateTable('samples').set(fields).where('id', '=', id).execute();
		if (existing.storage_key !== storageKey) await getBlobStore().delete(existing.storage_key).catch(() => {});
	} else {
		await db.insertInto('samples').values({ id, owner_id: userId, created_at: new Date().toISOString(), ...fields }).execute();
	}
	return toInfo({ id, ...fields });
}

/** Samples a song uses that came from online providers, for a credits list. */
export async function samplesByIds(userId: string, ids: string[]): Promise<SampleInfo[]> {
	if (!ids.length) return [];
	const db = await getDb();
	const rows = await db.selectFrom('samples').select([...SAMPLE_COLUMNS]).where('owner_id', '=', userId).where('id', 'in', ids).execute();
	return rows.map(toInfo);
}

export async function listSamples(userId: string, query?: string, limit = 500): Promise<SampleInfo[]> {
	const db = await getDb();
	let q = db
		.selectFrom('samples')
		.select([...SAMPLE_COLUMNS])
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
