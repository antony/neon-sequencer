import { describe, expect, it } from 'vitest';
import { LIMITS, VoiceLimiter, oneShotLength, type PlayingVoice } from './voices.ts';

const voice = (end: number, stops: number[]): PlayingVoice => ({ end, stop: (at) => stops.push(at) });

describe('VoiceLimiter', () => {
	it('never lets sounding voices exceed the limit, stealing the oldest', () => {
		const lim = new VoiceLimiter(3);
		const stops: number[] = [];
		for (let i = 0; i < 10; i++) {
			lim.admit(i);
			lim.add(voice(i + 90, stops)); // 90-second one-shots, like the long piano sample
			expect(lim.count(i)).toBeLessThanOrEqual(3);
		}
		expect(stops).toEqual([3, 4, 5, 6, 7, 8, 9]); // 7 oldest voices stopped as new ones arrived
	});

	it('reproduces the freeze scenario without growth: 96 one-shots per loop, many loops', () => {
		const lim = new VoiceLimiter(LIMITS.samplerVoices);
		const loopSec = 16 * 4 * (60 / 140); // 16 bars at 140 bpm
		let maxSounding = 0;
		for (let loop = 0; loop < 20; loop++) {
			for (let n = 0; n < 96; n++) {
				const t = loop * loopSec + (n / 96) * loopSec;
				lim.admit(t);
				lim.add(voice(t + 90, []));
				maxSounding = Math.max(maxSounding, lim.count(t));
			}
		}
		expect(maxSounding).toBe(LIMITS.samplerVoices);
	});

	it('forgets voices that have finished without stopping them', () => {
		const lim = new VoiceLimiter(2);
		const stops: number[] = [];
		lim.add(voice(1, stops));
		lim.add(voice(1.5, stops));
		expect(lim.admit(2)).toBe(0);
		expect(stops).toEqual([]);
		expect(lim.count(2)).toBe(0);
	});

	it('chokes a drum lane: each hit stops the previous one', () => {
		const lim = new VoiceLimiter(LIMITS.drumLaneVoices);
		const stops: number[] = [];
		lim.admit(0);
		lim.add(voice(2, stops));
		lim.admit(0.25);
		lim.add(voice(2.25, stops));
		expect(stops).toEqual([0.25]);
	});

	it('stopAll silences everything', () => {
		const lim = new VoiceLimiter(4);
		const stops: number[] = [];
		[5, 6, 7].forEach((e) => lim.add(voice(e, stops)));
		lim.stopAll(1);
		expect(stops).toEqual([1, 1, 1]);
		expect(lim.count(1)).toBe(0);
	});
});

describe('oneShotLength', () => {
	it('caps long one-shots and follows note length in sustain mode', () => {
		expect(oneShotLength(90, 1)).toBe(LIMITS.maxOneShotSec);
		expect(oneShotLength(0.4, 1)).toBeCloseTo(0.4);
		expect(oneShotLength(2, 2)).toBeCloseTo(1); // pitched up an octave plays twice as fast
		expect(oneShotLength(90, 1, { sustain: true, noteSec: 1.5 })).toBeCloseTo(1.58);
		expect(oneShotLength(90, 1, { sustain: true, noteSec: 30 })).toBe(LIMITS.maxOneShotSec);
	});
});
