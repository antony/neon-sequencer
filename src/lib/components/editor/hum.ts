import { analyse, type PitchFrame } from '#lib/audio/pitch.ts';
import type { Recording } from '#lib/audio/mic.ts';
import type { Note } from '#lib/song/schema.ts';

const FRAME = 2048;
const HOP = 256;
/** frames per slice: roughly 50-100ms of main-thread work each */
const SLICE_FRAMES = 32;

/**
 * Same output as `analyse(samples, sampleRate)`, but run in slices that yield to the
 * browser between them so the UI stays responsive (YIN over 8 bars takes a few seconds).
 * Audio before the count-in ends is dropped first; `beatZeroTime` is adjusted to match.
 */
export async function analyseRecording(rec: Recording, signal?: AbortSignal): Promise<{ frames: PitchFrame[]; beatZeroTime: number }> {
	const skip = Math.max(0, Math.floor((rec.beatZeroTime - 0.1) * rec.sampleRate));
	const samples = rec.samples.subarray(skip);
	const beatZeroTime = rec.beatZeroTime - skip / rec.sampleRate;
	const frames: PitchFrame[] = [];
	for (let off = 0; off + FRAME <= samples.length; off += SLICE_FRAMES * HOP) {
		if (signal?.aborted) break;
		const slice = samples.subarray(off, off + SLICE_FRAMES * HOP + FRAME - HOP);
		const dt = off / rec.sampleRate;
		// analyse's defaults equal FRAME/HOP in original samples (it may halve the rate internally)
		for (const f of analyse(slice, rec.sampleRate)) frames.push({ ...f, time: f.time + dt });
		await new Promise((r) => setTimeout(r, 0));
	}
	return { frames, beatZeroTime };
}

export function transposeNotes(notes: Note[], semitones: number): Note[] {
	if (!semitones) return notes;
	return notes.map((n) => ({ ...n, pitch: Math.min(127, Math.max(0, n.pitch + semitones)) }));
}
