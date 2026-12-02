import { freesound, freesoundAuth } from './connections';
import { getProject } from './projects';
import { importOnlineSample, samplesByIds, type SampleInfo } from './samples';
import { estimateKey } from '#lib/song/analysis.ts';
import type { LicenceFilter, OnlineSample, SampleKind, SearchResult } from './providers/freesound';
import type { Song } from '#lib/song/schema.ts';

export interface OnlineSearchRequest {
	query: string;
	kind?: SampleKind;
	licence?: LicenceFilter;
	maxDuration?: number;
	page?: number;
	pageSize?: number;
	/** use this project's tempo/key as context */
	projectId?: string;
	/** loops only: filter to the song's tempo (default true when a project is given) */
	matchTempo?: boolean;
	/** filter to the song's estimated key (default false: Freesound's key estimates are approximate) */
	matchKey?: boolean;
	/** explicit overrides */
	bpm?: number;
	key?: string;
}

export interface OnlineSearchResponse extends SearchResult {
	/** the song context that was applied */
	context: { bpm: number | null; key: string | null; keyConfidence: number | null };
	/** whether adding a sound will fetch the original file or the MP3 preview */
	quality: 'original' | 'preview';
}

export async function searchOnline(userId: string, req: OnlineSearchRequest): Promise<OnlineSearchResponse> {
	const auth = await freesoundAuth(userId);
	let bpm = req.bpm ?? null;
	let key = req.key ?? null;
	let keyConfidence: number | null = null;
	if (req.projectId) {
		const { song } = await getProject(userId, req.projectId);
		if (bpm === null && (req.matchTempo ?? true) && req.kind === 'loop') bpm = song.bpm;
		if (key === null && req.matchKey) {
			const k = estimateKey(song);
			if (k && k.confidence >= 0.6) {
				key = k.key;
				keyConfidence = k.confidence;
			}
		}
	}
	const result = await freesound.search(auth, {
		query: req.query,
		kind: req.kind,
		licence: req.licence,
		maxDuration: req.maxDuration,
		bpm: bpm ?? undefined,
		key: key ?? undefined,
		page: req.page,
		pageSize: req.pageSize
	});
	return { ...result, context: { bpm, key, keyConfidence }, quality: auth.canDownloadOriginals ? 'original' : 'preview' };
}

/** Download a Freesound sound into the user's library (original if their account is connected). */
export async function addOnlineSample(userId: string, provider: string, id: string): Promise<SampleInfo> {
	if (provider !== 'freesound') throw new Error(`Unknown provider: ${provider}`);
	const auth = await freesoundAuth(userId);
	const sound: OnlineSample = await freesound.get(auth, id);
	let data: Uint8Array;
	let ext: string;
	let quality: 'original' | 'preview';
	if (auth.canDownloadOriginals && auth.accessToken && sound.originalType) {
		data = await freesound.downloadOriginal(auth.accessToken, id);
		ext = sound.originalType === 'aif' ? 'aiff' : sound.originalType;
		quality = 'original';
	} else {
		if (!sound.previewUrl) throw new Error('This sound has no preview available');
		data = await freesound.downloadPreview(sound.previewUrl);
		ext = 'mp3';
		quality = 'preview';
	}
	return importOnlineSample(userId, {
		provider: 'freesound',
		sourceId: sound.id,
		sourceUrl: sound.pageUrl,
		name: sound.name,
		tags: sound.tags,
		licence: sound.licence,
		author: sound.author,
		quality,
		ext,
		data
	});
}

/** Sample ids a song uses (drum kits and samplers). */
export function sampleIdsInSong(song: Song): string[] {
	const ids = new Set<string>();
	for (const t of song.tracks) {
		if (t.instrument.type === 'drums') Object.values(t.instrument.kit).forEach((id) => ids.add(id));
		if (t.instrument.type === 'sampler') ids.add(t.instrument.sampleId);
	}
	return [...ids];
}

export interface Credit {
	sampleId: string;
	name: string;
	author: string;
	licence: string;
	url: string | null;
	needsAttribution: boolean;
	commercialUse: boolean;
}

/** Credits for every online sample used in a project. */
export async function projectCredits(userId: string, projectId: string): Promise<{ credits: Credit[]; text: string; commercialSafe: boolean }> {
	const { song } = await getProject(userId, projectId);
	const samples = await samplesByIds(userId, sampleIdsInSong(song));
	const credits = samples
		.filter((s) => s.source)
		.map((s) => {
			const licence = s.source!.licence ?? 'unknown';
			return {
				sampleId: s.id,
				name: s.name,
				author: s.source!.author ?? 'unknown',
				licence,
				url: s.source!.url,
				needsAttribution: /attribution/i.test(licence),
				commercialUse: !/noncommercial/i.test(licence)
			};
		});
	const text = credits.length
		? `Sounds used in "${song.title}":\n` +
			credits.map((c) => `- "${c.name}" by ${c.author} (${c.licence})${c.url ? ` ${c.url}` : ''}`).join('\n')
		: `No online samples are used in "${song.title}".`;
	return { credits, text, commercialSafe: credits.every((c) => c.commercialUse) };
}
