import { describe, expect, it } from 'vitest';
import { analyse, fitToRegister, framesToNotes, yin } from './pitch.ts';

const SR = 44100;
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Deterministic pseudo-random noise so tests are stable. */
function rng(seed = 1) {
	return () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647 - 0.5;
	};
}

/**
 * Synthesize a hum: harmonics (like a voice), vibrato, soft attack/release,
 * background noise and silence between notes.
 */
function hum(
	notes: { midi: number; start: number; dur: number }[],
	totalSec: number,
	{ vibratoCents = 25, noise = 0.01, level = 0.3 } = {}
): Float32Array {
	const out = new Float32Array(Math.ceil(totalSec * SR));
	const rand = rng(7);
	for (let i = 0; i < out.length; i++) out[i] = rand() * noise * 2;
	for (const n of notes) {
		let phase = 0;
		const s0 = Math.round(n.start * SR);
		const len = Math.round(n.dur * SR);
		for (let i = 0; i < len && s0 + i < out.length; i++) {
			const t = i / SR;
			const cents = vibratoCents * Math.sin(2 * Math.PI * 5.5 * t);
			const f = midiHz(n.midi) * Math.pow(2, cents / 1200);
			phase += (2 * Math.PI * f) / SR;
			const env = Math.min(1, t / 0.02, (n.dur - t) / 0.03);
			const v = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase) + 0.1 * Math.sin(4 * phase);
			out[s0 + i] += level * env * v * 0.55;
		}
	}
	return out;
}

describe('yin', () => {
	it.each([
		[45, 'A2 (low hum)'],
		[57, 'A3'],
		[69, 'A4'],
		[76, 'E5']
	])('detects MIDI %i (%s) within 15 cents', (midi) => {
		const frame = hum([{ midi, start: 0, dur: 0.2 }], 0.2, { vibratoCents: 0, noise: 0 }).subarray(2000, 4048);
		const r = yin(frame, SR);
		expect(r).not.toBeNull();
		const cents = 1200 * Math.log2(r!.freq / midiHz(midi));
		expect(Math.abs(cents)).toBeLessThan(15);
	});

	it('returns null for noise', () => {
		const rand = rng(3);
		const frame = new Float32Array(2048).map(() => rand());
		expect(yin(frame, SR)).toBeNull();
	});
});

describe('framesToNotes', () => {
	const bpm = 120; // 1 beat = 0.5 s, 16th = 0.125 s

	it('turns a hummed phrase into quantized notes on the grid', () => {
		// A3 C4 E4 D4 on beats 0, 1, 2, 2.5 - sung slightly early/late
		const phrase = [
			{ midi: 57, start: 0.02, dur: 0.42 },
			{ midi: 60, start: 0.49, dur: 0.45 },
			{ midi: 64, start: 1.03, dur: 0.2 },
			{ midi: 62, start: 1.26, dur: 0.6 }
		];
		const audio = hum(phrase, 2.2);
		const notes = framesToNotes(analyse(audio, SR), { bpm, beatZeroTime: 0 });
		expect(notes.map((n) => n.pitch)).toEqual([57, 60, 64, 62]);
		expect(notes.map((n) => n.start)).toEqual([0, 1, 2, 2.5]);
		expect(notes[3].duration).toBeCloseTo(1.25, 1);
	});

	it('splits repeated notes of the same pitch separated by short breaths', () => {
		const phrase = [0, 0.5, 1, 1.5].map((s) => ({ midi: 55, start: s, dur: 0.38 }));
		const notes = framesToNotes(analyse(hum(phrase, 2.1), SR), { bpm, beatZeroTime: 0 });
		expect(notes.map((n) => [n.pitch, n.start])).toEqual([
			[55, 0],
			[55, 1],
			[55, 2],
			[55, 3]
		]);
	});

	it('honours beatZeroTime (count-in) and startBeat', () => {
		const audio = hum([{ midi: 62, start: 2.0, dur: 0.4 }], 2.6);
		const notes = framesToNotes(analyse(audio, SR), { bpm, beatZeroTime: 2.0, startBeat: 16 });
		expect(notes).toHaveLength(1);
		expect(notes[0].start).toBe(16);
	});

	it('ignores sound before beat zero (the count-in)', () => {
		const audio = hum(
			[
				{ midi: 70, start: 0.1, dur: 0.3 },
				{ midi: 60, start: 1.0, dur: 0.4 }
			],
			1.6
		);
		const notes = framesToNotes(analyse(audio, SR), { bpm, beatZeroTime: 1.0 });
		expect(notes.map((n) => n.pitch)).toEqual([60]);
	});

	it('drops short blips and silence', () => {
		const audio = hum(
			[
				{ midi: 60, start: 0.0, dur: 0.03 },
				{ midi: 64, start: 0.5, dur: 0.4 }
			],
			1.2
		);
		const notes = framesToNotes(analyse(audio, SR), { bpm, beatZeroTime: 0 });
		expect(notes.map((n) => n.pitch)).toEqual([64]);
	});

	it('produces nothing from pure noise', () => {
		const notes = framesToNotes(analyse(hum([], 1, { noise: 0.05 }), SR), { bpm, beatZeroTime: 0 });
		expect(notes).toEqual([]);
	});

	it('splits legato notes that glide straight into each other (no gap)', () => {
		const phrase = [
			{ midi: 57, start: 0, dur: 0.5 },
			{ midi: 60, start: 0.5, dur: 0.5 },
			{ midi: 59, start: 1.0, dur: 0.5 }
		];
		const notes = framesToNotes(analyse(hum(phrase, 1.7), SR), { bpm, beatZeroTime: 0 });
		expect(notes.map((n) => [n.pitch, n.start])).toEqual([
			[57, 0],
			[60, 1],
			[59, 2]
		]);
	});

	it('copes with a quiet, noisy take', () => {
		const phrase = [
			{ midi: 52, start: 0, dur: 0.4 },
			{ midi: 55, start: 0.5, dur: 0.4 },
			{ midi: 59, start: 1.0, dur: 0.4 }
		];
		const audio = hum(phrase, 1.6, { level: 0.05, noise: 0.01, vibratoCents: 40 });
		const notes = framesToNotes(analyse(audio, SR), { bpm, beatZeroTime: 0 });
		expect(notes.map((n) => n.pitch)).toEqual([52, 55, 59]);
	});

	it('applies transpose', () => {
		const notes = framesToNotes(analyse(hum([{ midi: 57, start: 0, dur: 0.4 }], 0.6), SR), {
			bpm,
			beatZeroTime: 0,
			transpose: -12
		});
		expect(notes[0].pitch).toBe(45);
	});
});

describe('fitToRegister', () => {
	it('moves a phrase by whole octaves towards a target register', () => {
		const notes = [57, 60, 64].map((pitch, i) => ({ pitch, start: i, duration: 1, velocity: 0.8 }));
		expect(fitToRegister(notes, 36).map((n) => n.pitch)).toEqual([33, 36, 40]);
		expect(fitToRegister(notes, 60).map((n) => n.pitch)).toEqual([57, 60, 64]);
	});
});
