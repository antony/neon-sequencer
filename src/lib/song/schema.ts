import { z } from 'zod';

/**
 * Song format: the single source of truth shared by the editor, the MCP tools,
 * the in-app assistant and file import/export (JSON or YAML).
 *
 * Time is measured in beats (quarter notes in 4/4). Pitch is a MIDI number.
 * Drum tracks use the General MIDI drum map (36 kick, 38 snare, 42 closed hat ...).
 */

export const SONG_FORMAT = 'neonseq/1' as const;

export const NoteSchema = z.object({
	pitch: z.number().int().min(0).max(127),
	start: z.number().min(0),
	duration: z.number().positive(),
	velocity: z.number().min(0).max(1).default(0.8)
});
export type Note = z.infer<typeof NoteSchema>;

export const SYNTH_PRESETS = ['lead', 'pad', 'pluck', 'bass', 'acid', 'fm', 'keys'] as const;
export const OSCILLATORS = ['sine', 'square', 'sawtooth', 'triangle'] as const;

export const SynthInstrumentSchema = z.object({
	type: z.literal('synth'),
	preset: z.enum(SYNTH_PRESETS).default('lead'),
	oscillator: z.enum(OSCILLATORS).optional(),
	attack: z.number().min(0).max(5).optional(),
	decay: z.number().min(0).max(5).optional(),
	sustain: z.number().min(0).max(1).optional(),
	release: z.number().min(0).max(10).optional(),
	/** Low-pass filter cutoff in Hz */
	cutoff: z.number().min(20).max(20000).optional()
});

export const DrumsInstrumentSchema = z.object({
	type: z.literal('drums'),
	/** Map of MIDI pitch (as string) to sample id. Unmapped pitches use built-in synthesized drums. */
	kit: z.record(z.string(), z.string()).default({})
});

export const SamplerInstrumentSchema = z.object({
	type: z.literal('sampler'),
	sampleId: z.string(),
	/** MIDI pitch the sample was recorded at */
	rootPitch: z.number().int().min(0).max(127).default(60),
	/** one-shot ignores note length; sustain cuts at note end */
	mode: z.enum(['oneshot', 'sustain']).default('oneshot')
});

export const InstrumentSchema = z.discriminatedUnion('type', [
	SynthInstrumentSchema,
	DrumsInstrumentSchema,
	SamplerInstrumentSchema
]);
export type Instrument = z.infer<typeof InstrumentSchema>;

export const EffectsSchema = z.object({
	reverb: z.number().min(0).max(1).default(0),
	delay: z.number().min(0).max(1).default(0),
	distortion: z.number().min(0).max(1).default(0)
});
export type Effects = z.infer<typeof EffectsSchema>;

export const TrackSchema = z.object({
	id: z.string(),
	name: z.string(),
	color: z.string().default('#00f0ff'),
	instrument: InstrumentSchema,
	/** decibels */
	volume: z.number().min(-60).max(6).default(-6),
	pan: z.number().min(-1).max(1).default(0),
	mute: z.boolean().default(false),
	solo: z.boolean().default(false),
	effects: EffectsSchema.default({ reverb: 0, delay: 0, distortion: 0 }),
	notes: z.array(NoteSchema).default([])
});
export type Track = z.infer<typeof TrackSchema>;

export const SongSchema = z.object({
	format: z.literal(SONG_FORMAT).default(SONG_FORMAT),
	title: z.string().default('Untitled'),
	bpm: z.number().min(20).max(300).default(120),
	timeSignature: z.tuple([z.number().int().min(1).max(16), z.number().int()]).default([4, 4]),
	lengthBars: z.number().int().min(1).max(512).default(8),
	/** 0 = straight, 1 = full triplet swing on 16ths */
	swing: z.number().min(0).max(1).default(0),
	tracks: z.array(TrackSchema).default([])
});
export type Song = z.infer<typeof SongSchema>;

export function emptySong(title = 'Untitled'): Song {
	return SongSchema.parse({ title });
}

export function beatsPerBar(song: Song): number {
	const [num, den] = song.timeSignature;
	return num * (4 / den);
}

export function songLengthBeats(song: Song): number {
	return song.lengthBars * beatsPerBar(song);
}

export const NEON_COLORS = ['#00f0ff', '#ff2bd6', '#b6ff00', '#ffb800', '#8a5cff', '#ff3864', '#00ff9c'];
