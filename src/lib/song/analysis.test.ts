import { describe, expect, it } from 'vitest';
import { estimateKey } from './analysis.ts';
import { SongSchema } from './schema.ts';

const song = (tracks: { type: 'synth' | 'drums'; notes: [number, number, number][] }[]) =>
	SongSchema.parse({
		tracks: tracks.map((t, i) => ({
			id: `t${i}`,
			name: `t${i}`,
			instrument: t.type === 'drums' ? { type: 'drums', kit: {} } : { type: 'synth', preset: 'lead' },
			notes: t.notes.map(([pitch, start, duration]) => ({ pitch, start, duration, velocity: 0.8 }))
		}))
	});

describe('estimateKey', () => {
	it('finds C major from a C major scale and chords', () => {
		const scale: [number, number, number][] = [60, 62, 64, 65, 67, 69, 71, 72].map((p, i) => [p, i, 1]);
		const chords: [number, number, number][] = [[48, 0, 4], [52, 0, 4], [55, 0, 4], [53, 4, 2], [55, 6, 2]];
		expect(estimateKey(song([{ type: 'synth', notes: [...scale, ...chords] }]))?.key).toBe('C major');
	});

	it('finds A minor from an Am - F - C - G progression with an A bassline', () => {
		const prog: [number, number, number][] = [
			[57, 0, 4], [60, 0, 4], [64, 0, 4],
			[53, 4, 4], [57, 4, 4], [60, 4, 4],
			[48, 8, 4], [52, 8, 4], [55, 8, 4],
			[55, 12, 4], [59, 12, 4], [62, 12, 4]
		];
		const bass: [number, number, number][] = [[33, 0, 2], [33, 2, 2], [40, 6, 1], [33, 16, 4], [36, 20, 2]];
		const k = estimateKey(song([{ type: 'synth', notes: prog }, { type: 'synth', notes: bass }]));
		expect(k?.key).toBe('A minor');
		expect(k!.confidence).toBeGreaterThan(0.5);
	});

	it('ignores drum tracks and returns null without enough pitched notes', () => {
		expect(estimateKey(song([{ type: 'drums', notes: [[36, 0, 0.25], [38, 1, 0.25], [42, 0.5, 0.25], [36, 2, 0.25]] }]))).toBeNull();
	});
});
