import { describe, expect, it } from 'vitest';
import { analyse } from '#lib/audio/pitch.ts';
import { analyseRecording } from './hum.ts';

describe('analyseRecording', () => {
	it('matches a single analyse() call frame for frame', async () => {
		const sr = 48000;
		const samples = new Float32Array(sr * 3).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr) * (i % sr < sr * 0.8 ? 1 : 0));
		const whole = analyse(samples, sr);
		const { frames, beatZeroTime } = await analyseRecording({ samples, sampleRate: sr, beatZeroTime: 0 });
		expect(beatZeroTime).toBe(0);
		expect(frames.length).toBe(whole.length);
		for (let i = 0; i < frames.length; i++) {
			expect(frames[i].time).toBeCloseTo(whole[i].time, 6);
			expect(frames[i].freq ?? 0).toBeCloseTo(whole[i].freq ?? 0, 3);
		}
	});
});
