/**
 * Voice bookkeeping for sample playback, kept free of Tone.js so it can be unit-tested.
 *
 * Every sample hit becomes a PlayingVoice with a known end time. A VoiceLimiter caps how many
 * of them a track (or a drum lane) can have sounding at once: new voices steal the oldest.
 * Without this, one-shot samples longer than the gap between notes pile up on every loop
 * until the audio thread is overwhelmed.
 */

export interface PlayingVoice {
	/** audio-clock time the voice finishes on its own */
	end: number;
	/** stop early at `at` (audio-clock seconds), with a short fade */
	stop(at: number): void;
}

/** Hard limits applied to every song, whatever the instrument settings say. */
export const LIMITS = {
	/** sounding voices per sampler track */
	samplerVoices: 12,
	/** sounding voices per drum lane: 1 = a new hit chokes the previous one, like a drum machine */
	drumLaneVoices: 1,
	/** polyphony per synth track */
	synthVoices: 16,
	/** longest a one-shot sample or drum hit may ring, seconds */
	maxOneShotSec: 6,
	/** samples longer than this are trimmed when loaded (memory: ~10 MB per stereo minute) */
	maxSampleSec: 30,
	/** longest synth release, seconds (the song format allows up to 10) */
	maxReleaseSec: 4
} as const;

export class VoiceLimiter {
	private active: PlayingVoice[] = [];
	readonly max: number;

	constructor(max: number) {
		if (max < 1) throw new Error('VoiceLimiter needs room for at least one voice');
		this.max = max;
	}

	/** Voices still sounding at `now`. */
	count(now: number): number {
		this.prune(now);
		return this.active.length;
	}

	/**
	 * Make room for a voice starting at `t`: forget voices that have ended, then stop the
	 * oldest until there is a free slot. Returns how many voices were stolen.
	 */
	admit(t: number): number {
		this.prune(t);
		let stolen = 0;
		while (this.active.length >= this.max) {
			this.active.shift()!.stop(t);
			stolen++;
		}
		return stolen;
	}

	add(v: PlayingVoice) {
		this.active.push(v);
	}

	/** Stop everything at `at` (used on pause/stop and when an instrument is replaced). */
	stopAll(at: number) {
		for (const v of this.active) v.stop(at);
		this.active = [];
	}

	private prune(now: number) {
		if (this.active.length) this.active = this.active.filter((v) => v.end > now);
	}
}

/** How long a sample hit should ring. */
export function oneShotLength(bufferSec: number, playbackRate: number, opts: { sustain?: boolean; noteSec?: number } = {}) {
	const natural = bufferSec / Math.max(playbackRate, 1e-6);
	const wanted = opts.sustain && opts.noteSec !== undefined ? opts.noteSec + 0.08 : natural;
	return Math.max(0.01, Math.min(natural, wanted, LIMITS.maxOneShotSec));
}
