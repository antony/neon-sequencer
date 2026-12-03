import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
	EffectsSchema,
	InstrumentSchema,
	NEON_COLORS,
	SYNTH_PRESETS,
	beatsPerBar,
	songLengthBeats,
	type Note,
	type Song,
	type Track
} from '#lib/song/schema.ts';
import { DRUM_LANES, midiToName, toMidi } from '#lib/song/music.ts';
import { createProject, getProject, listProjects, mutateSong } from './projects';
import { listSamples, sampleExists } from './samples';
import { emptySong } from '#lib/song/schema.ts';
import { addOnlineSample, projectCredits, searchOnline } from './online-samples';
import { estimateKey } from '#lib/song/analysis.ts';

/**
 * One set of song-editing tools, exposed two ways:
 *  - as MCP tools at /mcp (Claude desktop / Claude Code / any MCP client)
 *  - as Claude API tools for the in-app prompt box
 * Every tool runs as a specific user and broadcasts changes to open editors.
 */

export interface ToolContext {
	userId: string;
	source: 'mcp' | 'assistant';
}

export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
	name: string;
	description: string;
	inputSchema: S;
	run: (ctx: ToolContext, input: z.infer<S>) => Promise<unknown>;
}

const defineTool = <S extends z.ZodObject>(t: ToolDef<S>) => t as unknown as ToolDef;

const projectId = z.string().describe('Project id (from list_projects or create_project)');
const trackId = z.string().describe('Track id (from get_song or add_track)');
const pitch = z
	.union([z.number().int(), z.string()])
	.describe('MIDI number (60 = C4), note name like "C4", "F#2", "Bb3", or a drum lane name like "kick"');

const NoteInput = z.object({
	pitch,
	start: z.number().min(0).describe('Start time in beats from the song start (quarter note = 1 beat)'),
	duration: z.number().positive().describe('Length in beats (0.25 = a 16th note)'),
	velocity: z.number().min(0).max(1).optional().describe('0 to 1, default 0.8')
});

function findTrack(song: Song, id: string): Track {
	const t = song.tracks.find((t) => t.id === id || t.name.toLowerCase() === id.toLowerCase());
	if (!t) throw new Error(`Track "${id}" not found. Tracks: ${song.tracks.map((t) => `${t.id} (${t.name})`).join(', ') || 'none'}`);
	return t;
}

function sortNotes(notes: Note[]) {
	notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Compact text summary that is cheap for a model to read. */
function summarize(song: Song) {
	return {
		title: song.title,
		bpm: song.bpm,
		timeSignature: song.timeSignature,
		lengthBars: song.lengthBars,
		lengthBeats: songLengthBeats(song),
		swing: song.swing,
		tracks: song.tracks.map((t) => {
			const pitches = t.notes.map((n) => n.pitch);
			return {
				id: t.id,
				name: t.name,
				instrument: t.instrument,
				volume: t.volume,
				pan: t.pan,
				mute: t.mute,
				solo: t.solo,
				effects: t.effects,
				noteCount: t.notes.length,
				range: pitches.length ? `${midiToName(Math.min(...pitches))}-${midiToName(Math.max(...pitches))}` : null
			};
		})
	};
}

const changed = (p: { version: number; song: Song }, extra: Record<string, unknown> = {}) => ({
	ok: true,
	version: p.version,
	...extra
});

export const tools: ToolDef[] = [
	defineTool({
		name: 'list_projects',
		description: 'List the user\'s projects (songs) with ids and titles.',
		inputSchema: z.object({}),
		run: async (ctx) => listProjects(ctx.userId)
	}),

	defineTool({
		name: 'create_project',
		description: 'Create a new empty project (song). Returns its id. The user can open it in the web app.',
		inputSchema: z.object({
			title: z.string(),
			bpm: z.number().min(20).max(300).optional(),
			lengthBars: z.number().int().min(1).max(512).optional()
		}),
		run: async (ctx, { title, bpm, lengthBars }) => {
			const song = emptySong(title);
			if (bpm) song.bpm = bpm;
			if (lengthBars) song.lengthBars = lengthBars;
			const p = await createProject(ctx.userId, song);
			return { id: p.id, title: p.title, url: `/p/${p.id}` };
		}
	}),

	defineTool({
		name: 'get_song',
		description:
			'Read a song. By default returns settings and a per-track summary. Set includeNotes (optionally with trackIds and a beat range) to get the notes too.',
		inputSchema: z.object({
			projectId,
			includeNotes: z.boolean().optional(),
			trackIds: z.array(z.string()).optional(),
			fromBeat: z.number().optional(),
			toBeat: z.number().optional()
		}),
		run: async (ctx, { projectId, includeNotes, trackIds, fromBeat, toBeat }) => {
			const p = await getProject(ctx.userId, projectId);
			const summary = summarize(p.song);
			if (!includeNotes) return { version: p.version, ...summary };
			const notes: Record<string, (Note & { name: string })[]> = {};
			for (const t of p.song.tracks) {
				if (trackIds && !trackIds.includes(t.id) && !trackIds.includes(t.name)) continue;
				notes[t.id] = t.notes
					.filter((n) => (fromBeat === undefined || n.start >= fromBeat) && (toBeat === undefined || n.start < toBeat))
					.map((n) => ({ ...n, name: midiToName(n.pitch) }));
			}
			return { version: p.version, ...summary, notes };
		}
	}),

	defineTool({
		name: 'update_song_settings',
		description: 'Change song title, tempo (bpm), length in bars, swing (0-1) or time signature.',
		inputSchema: z.object({
			projectId,
			title: z.string().optional(),
			bpm: z.number().min(20).max(300).optional(),
			lengthBars: z.number().int().min(1).max(512).optional(),
			swing: z.number().min(0).max(1).optional(),
			timeSignature: z.tuple([z.number().int(), z.number().int()]).optional()
		}),
		run: async (ctx, { projectId, ...changes }) => {
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					for (const [k, v] of Object.entries(changes)) if (v !== undefined) (song as Record<string, unknown>)[k] = v;
				},
				{ source: ctx.source, note: 'Updated song settings' }
			);
			return changed(p);
		}
	}),

	defineTool({
		name: 'add_track',
		description: `Add a track. Instrument types:
- {"type":"synth","preset":one of ${SYNTH_PRESETS.join('|')}, optional oscillator sine|square|sawtooth|triangle, attack/decay/sustain/release (seconds, sustain 0-1), cutoff (Hz)}
- {"type":"drums","kit":{}} uses built-in synth drums; map GM pitches to sample ids with assign_sample
- {"type":"sampler","sampleId":"...","rootPitch":60,"mode":"oneshot"|"sustain"} plays one sample at different pitches. Use a single short note (ideally under 5s) recorded at rootPitch, not a phrase or long recording; "sustain" stops each sound at the end of its note, "oneshot" lets it ring (capped at 6s)
Returns the new track id.`,
		inputSchema: z.object({
			projectId,
			name: z.string(),
			instrument: InstrumentSchema,
			volume: z.number().min(-60).max(6).optional().describe('dB, default -6'),
			pan: z.number().min(-1).max(1).optional(),
			effects: EffectsSchema.partial().optional()
		}),
		run: async (ctx, { projectId, name, instrument, volume, pan, effects }) => {
			const id = randomUUID().slice(0, 8);
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					song.tracks.push({
						id,
						name,
						color: NEON_COLORS[song.tracks.length % NEON_COLORS.length],
						instrument,
						volume: volume ?? -6,
						pan: pan ?? 0,
						mute: false,
						solo: false,
						effects: { reverb: 0, delay: 0, distortion: 0, ...effects },
						notes: []
					});
				},
				{ source: ctx.source, note: `Added track ${name}` }
			);
			return changed(p, { trackId: id });
		}
	}),

	defineTool({
		name: 'update_track',
		description: 'Change a track\'s name, instrument, volume (dB), pan (-1..1), mute, solo or effects (reverb/delay/distortion 0-1).',
		inputSchema: z.object({
			projectId,
			trackId,
			name: z.string().optional(),
			instrument: InstrumentSchema.optional(),
			volume: z.number().min(-60).max(6).optional(),
			pan: z.number().min(-1).max(1).optional(),
			mute: z.boolean().optional(),
			solo: z.boolean().optional(),
			effects: EffectsSchema.partial().optional()
		}),
		run: async (ctx, { projectId, trackId, effects, ...changes }) => {
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					const t = findTrack(song, trackId);
					for (const [k, v] of Object.entries(changes)) if (v !== undefined) (t as Record<string, unknown>)[k] = v;
					if (effects) t.effects = { ...t.effects, ...effects };
				},
				{ source: ctx.source, note: 'Updated track' }
			);
			return changed(p);
		}
	}),

	defineTool({
		name: 'remove_track',
		description: 'Delete a track and its notes.',
		inputSchema: z.object({ projectId, trackId }),
		run: async (ctx, { projectId, trackId }) => {
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					const t = findTrack(song, trackId);
					song.tracks = song.tracks.filter((x) => x !== t);
				},
				{ source: ctx.source, note: 'Removed track' }
			);
			return changed(p);
		}
	}),

	defineTool({
		name: 'write_notes',
		description: `Write notes to a melodic or drum track. Times are in beats from the song start.
mode "replace_range" (default) clears existing notes in [rangeStart, rangeEnd) first (defaults to the span of the new notes, rounded out to whole bars);
"append" keeps existing notes; "replace_all" clears the whole track first.
Use repeatEveryBeats + repeatUntilBeat to loop a phrase (e.g. a 4-beat bassline repeated to the end).`,
		inputSchema: z.object({
			projectId,
			trackId,
			notes: z.array(NoteInput),
			mode: z.enum(['replace_range', 'append', 'replace_all']).optional(),
			rangeStart: z.number().optional(),
			rangeEnd: z.number().optional(),
			repeatEveryBeats: z.number().positive().optional(),
			repeatUntilBeat: z.number().positive().optional()
		}),
		run: async (ctx, input) => {
			let written = 0;
			const p = await mutateSong(
				ctx.userId,
				input.projectId,
				(song) => {
					const t = findTrack(song, input.trackId);
					let notes: Note[] = input.notes.map((n) => ({
						pitch: toMidi(n.pitch),
						start: n.start,
						duration: n.duration,
						velocity: n.velocity ?? 0.8
					}));
					if (input.repeatEveryBeats && input.repeatUntilBeat) {
						const base = notes;
						notes = [];
						for (let off = 0; off < input.repeatUntilBeat; off += input.repeatEveryBeats) {
							for (const n of base) if (n.start + off < input.repeatUntilBeat) notes.push({ ...n, start: n.start + off });
						}
					}
					const mode = input.mode ?? 'replace_range';
					if (mode === 'replace_all') t.notes = [];
					if (mode === 'replace_range' && notes.length) {
						const bpb = beatsPerBar(song);
						const from = input.rangeStart ?? Math.floor(Math.min(...notes.map((n) => n.start)) / bpb) * bpb;
						const to = input.rangeEnd ?? Math.ceil(Math.max(...notes.map((n) => n.start + n.duration)) / bpb) * bpb;
						t.notes = t.notes.filter((n) => n.start < from || n.start >= to);
					}
					t.notes.push(...notes);
					sortNotes(t.notes);
					const end = Math.max(...t.notes.map((n) => n.start + n.duration), 0);
					const bars = Math.ceil(end / beatsPerBar(song));
					if (bars > song.lengthBars) song.lengthBars = Math.min(512, bars);
					written = notes.length;
				},
				{ source: ctx.source, note: input.repeatEveryBeats ? `Wrote ${input.notes.length} notes (looped)` : `Wrote ${input.notes.length} notes` }
			);
			return changed(p, { notesWritten: written });
		}
	}),

	defineTool({
		name: 'write_drum_pattern',
		description: `Write a drum pattern using step strings, one per lane. Each character is one step:
"X" accent (vel 1.0), "x" normal (0.8), "o" ghost (0.45), "." or "-" rest. Spaces and "|" are ignored, so "x...|x...|x...|x..." is fine.
Lanes: ${Object.keys(DRUM_LANES).join(', ')} (or a MIDI pitch as a string).
stepsPerBeat defaults to 4 (16th notes). The pattern starts at startBar (0-based) and is repeated for repeatBars bars if given.
Replaces existing notes on the given lanes within the written range unless mode is "append".`,
		inputSchema: z.object({
			projectId,
			trackId,
			lanes: z.record(z.string(), z.string()).describe('e.g. {"kick":"x...x...x...x...","snare":"....x.......x...","hat":"x.x.x.x.x.x.x.x."}'),
			stepsPerBeat: z.number().int().min(1).max(12).optional(),
			startBar: z.number().int().min(0).optional(),
			repeatBars: z.number().int().min(1).optional(),
			mode: z.enum(['replace', 'append']).optional()
		}),
		run: async (ctx, input) => {
			let written = 0;
			const p = await mutateSong(
				ctx.userId,
				input.projectId,
				(song) => {
					const t = findTrack(song, input.trackId);
					const spb = input.stepsPerBeat ?? 4;
					const bpb = beatsPerBar(song);
					const start = (input.startBar ?? 0) * bpb;
					const parsed = Object.entries(input.lanes).map(([lane, steps]) => ({
						pitch: toMidi(/^\d+$/.test(lane) ? Number(lane) : lane),
						steps: steps.replace(/[\s|]/g, '')
					}));
					const patternBeats = Math.max(...parsed.map((l) => l.steps.length)) / spb;
					const patternBars = Math.max(1, Math.ceil(patternBeats / bpb));
					const totalBeats = (input.repeatBars ?? patternBars) * bpb;
					const end = start + totalBeats;
					if (input.mode !== 'append') {
						const pitches = new Set(parsed.map((l) => l.pitch));
						t.notes = t.notes.filter((n) => !pitches.has(n.pitch) || n.start < start || n.start >= end);
					}
					const vel: Record<string, number> = { X: 1, x: 0.8, o: 0.45 };
					for (const lane of parsed) {
						const laneBeats = lane.steps.length / spb;
						for (let off = 0; off < totalBeats; off += laneBeats) {
							[...lane.steps].forEach((ch, i) => {
								const v = vel[ch];
								const s = start + off + i / spb;
								if (v !== undefined && s < end) {
									t.notes.push({ pitch: lane.pitch, start: s, duration: 1 / spb, velocity: v });
									written++;
								}
							});
						}
					}
					sortNotes(t.notes);
					const bars = Math.ceil(end / bpb);
					if (bars > song.lengthBars) song.lengthBars = Math.min(512, bars);
				},
				{ source: ctx.source, note: 'Wrote drum pattern' }
			);
			return changed(p, { notesWritten: written });
		}
	}),

	defineTool({
		name: 'clear_notes',
		description: 'Remove notes from a track, optionally only within [fromBeat, toBeat) and/or only certain pitches.',
		inputSchema: z.object({
			projectId,
			trackId,
			fromBeat: z.number().optional(),
			toBeat: z.number().optional(),
			pitches: z.array(pitch).optional()
		}),
		run: async (ctx, { projectId, trackId, fromBeat, toBeat, pitches }) => {
			const only = pitches ? new Set(pitches.map(toMidi)) : null;
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					const t = findTrack(song, trackId);
					t.notes = t.notes.filter(
						(n) => !((fromBeat === undefined || n.start >= fromBeat) && (toBeat === undefined || n.start < toBeat) && (!only || only.has(n.pitch)))
					);
				},
				{ source: ctx.source, note: 'Cleared notes' }
			);
			return changed(p);
		}
	}),

	defineTool({
		name: 'list_samples',
		description: 'Search the user\'s imported sample library by words in the file path or tags (e.g. "kick 808", "vocal chop", "lofi snare").',
		inputSchema: z.object({ query: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
		run: async (ctx, { query, limit }) =>
			(await listSamples(ctx.userId, query, limit ?? 50)).map((s) => ({ id: s.id, path: s.path, tags: s.tags }))
	}),

	defineTool({
		name: 'assign_sample',
		description:
			'Use an imported sample on a track. For a drums track give drumLane (lane name or GM pitch) to map that lane to the sample. For other tracks, turns the track into a sampler playing that sample.',
		inputSchema: z.object({
			projectId,
			trackId,
			sampleId: z.string(),
			drumLane: z.union([z.string(), z.number()]).optional(),
			rootPitch: pitch.optional().describe('Pitch the sample was recorded at, for sampler tracks (default C4)')
		}),
		run: async (ctx, { projectId, trackId, sampleId, drumLane, rootPitch }) => {
			if (!(await sampleExists(ctx.userId, sampleId))) throw new Error(`Sample ${sampleId} not found`);
			const p = await mutateSong(
				ctx.userId,
				projectId,
				(song) => {
					const t = findTrack(song, trackId);
					if (t.instrument.type === 'drums') {
						if (drumLane === undefined) throw new Error('drumLane is required for drums tracks');
						t.instrument.kit[String(toMidi(drumLane))] = sampleId;
					} else {
						t.instrument = { type: 'sampler', sampleId, rootPitch: rootPitch !== undefined ? toMidi(rootPitch) : 60, mode: 'oneshot' };
					}
				},
				{ source: ctx.source, note: 'Assigned sample' }
			);
			return changed(p);
		}
	}),

	defineTool({
		name: 'search_online_samples',
		description: `Search Freesound (600k+ Creative Commons sounds) for samples that fit the song.
kind "one-shot" for single hits (kick, snare, stab, vocal chop) and for single notes to play on a sampler track (e.g. "piano C4 note", maxDuration 5); "loop" for loops (with projectId, filtered to the song's tempo).
Check duration: long recordings make poor instruments (playback trims samples to 30s and one-shots to 6s).
Use short, concrete queries: "808 kick", "vinyl crackle", "rhodes chord", "lofi drum loop". Set matchKey for melodic loops.
licence "commercial" excludes NonCommercial sounds; "cc0" needs no credit at all.
Results include id, name, author, licence, duration, bpm, key and a preview URL. Then call add_online_sample to put one in the library.`,
		inputSchema: z.object({
			query: z.string(),
			kind: z.enum(['one-shot', 'loop', 'any']).optional(),
			projectId: projectId.optional(),
			matchTempo: z.boolean().optional().describe('loops only, default true when projectId is given'),
			matchKey: z.boolean().optional().describe("filter to the song's estimated key, default false"),
			licence: z.enum(['any', 'commercial', 'cc0']).optional(),
			maxDuration: z.number().positive().optional().describe('seconds'),
			page: z.number().int().min(1).optional()
		}),
		run: async (ctx, input) => {
			const r = await searchOnline(ctx.userId, { ...input, pageSize: 12 });
			return {
				context: r.context,
				addsAs: r.quality,
				total: r.total,
				hasMore: r.hasMore,
				results: r.results.map((x) => ({
					id: x.id,
					name: x.name,
					author: x.author,
					licence: x.licence,
					duration: Math.round(x.duration * 100) / 100,
					bpm: x.bpm,
					key: x.key,
					loopable: x.loopable,
					tags: x.tags.slice(0, 8)
				}))
			};
		}
	}),

	defineTool({
		name: 'add_online_sample',
		description:
			"Download a sound found with search_online_samples into the user's sample library (original quality if their Freesound account is connected, otherwise the MP3 preview). Returns the sampleId to use with assign_sample.",
		inputSchema: z.object({ id: z.string().describe('Freesound sound id'), provider: z.enum(['freesound']).optional() }),
		run: async (ctx, { id, provider }) => {
			const s = await addOnlineSample(ctx.userId, provider ?? 'freesound', id);
			return { sampleId: s.id, name: s.name, quality: s.source?.quality, licence: s.source?.licence, author: s.source?.author };
		}
	}),

	defineTool({
		name: 'get_song_analysis',
		description: "The song's tempo and estimated key (from its pitched notes), to choose fitting samples.",
		inputSchema: z.object({ projectId }),
		run: async (ctx, { projectId }) => {
			const { song } = await getProject(ctx.userId, projectId);
			return { bpm: song.bpm, timeSignature: song.timeSignature, key: estimateKey(song) };
		}
	}),

	defineTool({
		name: 'get_credits',
		description: 'Credits (author, licence, link) for every online sample used in the song, and whether it is safe for commercial release.',
		inputSchema: z.object({ projectId }),
		run: async (ctx, { projectId }) => projectCredits(ctx.userId, projectId)
	})
];

export async function runTool(ctx: ToolContext, name: string, rawInput: unknown) {
	const tool = tools.find((t) => t.name === name);
	if (!tool) throw new Error(`Unknown tool ${name}`);
	return tool.run(ctx, tool.inputSchema.parse(rawInput));
}

export const MUSIC_GUIDE = `You are a music production assistant inside "Neon Sequencer", a web-based step sequencer and piano roll.
You compose by calling tools that edit the song; you cannot produce raw audio.
- Time is in beats (quarter notes). 4/4 bar = 4 beats. 16th note = 0.25 beats.
- Pitches: MIDI numbers or names (C4 = 60). Basslines usually sit in octaves 1-2, leads in 4-5, pads in 3-4.
- Drums use the General MIDI map; prefer write_drum_pattern with step strings for beats.
- Build songs in layers: settings (bpm, length) -> drums -> bass -> chords/pads -> lead. Keep parts in the same key.
- Check the current song with get_song before editing an existing project, and reuse existing track ids.
- Prefer real samples over the built-in synths where they suit the genre. Check the user's library first (list_samples).
  If nothing fits, use search_online_samples (pass projectId so loops match the tempo), pick the best match,
  add_online_sample it, then assign_sample it to a drum lane or a sampler track. Say what you picked and its licence.
- For pitched sampler tracks pick one clean, short note (under ~5s), not a melody or long recording; use mode "sustain" for strings and pads.
- Mention when a chosen sound is "Attribution" (needs credit) or "NonCommercial" (not for release).
- Keep replies short: say what you made and suggest one or two tweaks.`;
