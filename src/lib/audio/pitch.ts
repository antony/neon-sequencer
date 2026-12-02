import type { Note } from '#lib/song/schema.ts';

/**
 * Hum/sing-to-notes. Pure functions (no DOM, no Web Audio) so they can run in tests,
 * a worker or the main thread.
 *
 * 1. `analyse` runs the YIN pitch detector over overlapping frames.
 * 2. `framesToNotes` smooths the pitch track, splits it into notes and quantizes them
 *    to the song grid.
 */

export interface PitchFrame {
	/** seconds from the start of the recording (frame centre) */
	time: number;
	/** detected fundamental in Hz, or null when unvoiced */
	freq: number | null;
	/** 0..1, how periodic the frame is (1 - YIN aperiodicity) */
	clarity: number;
	rms: number;
}

export interface YinOptions {
	threshold?: number;
	minHz?: number;
	maxHz?: number;
}

/** YIN fundamental frequency estimator (de Cheveigné & Kawahara, 2002). */
export function yin(frame: Float32Array, sampleRate: number, opts: YinOptions = {}): { freq: number; clarity: number } | null {
	const threshold = opts.threshold ?? 0.15;
	const minLag = Math.max(2, Math.floor(sampleRate / (opts.maxHz ?? 1100)));
	const maxLag = Math.min(Math.floor(frame.length / 2), Math.ceil(sampleRate / (opts.minHz ?? 65)));
	if (maxLag <= minLag + 2) return null;

	const W = frame.length - maxLag;
	const d = new Float32Array(maxLag + 1);
	for (let tau = 1; tau <= maxLag; tau++) {
		let sum = 0;
		for (let i = 0; i < W; i++) {
			const diff = frame[i] - frame[i + tau];
			sum += diff * diff;
		}
		d[tau] = sum;
	}
	// cumulative mean normalised difference
	const cmnd = new Float32Array(maxLag + 1);
	cmnd[0] = 1;
	let running = 0;
	for (let tau = 1; tau <= maxLag; tau++) {
		running += d[tau];
		cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
	}

	let tau = -1;
	for (let t = minLag; t < maxLag; t++) {
		if (cmnd[t] < threshold) {
			while (t + 1 < maxLag && cmnd[t + 1] < cmnd[t]) t++;
			tau = t;
			break;
		}
	}
	if (tau === -1) {
		// no dip under the threshold: take the global minimum but report low clarity
		let best = minLag;
		for (let t = minLag; t < maxLag; t++) if (cmnd[t] < cmnd[best]) best = t;
		if (cmnd[best] > 0.35) return null;
		tau = best;
	}

	// parabolic interpolation around the dip for sub-sample accuracy
	const x0 = cmnd[tau - 1] ?? cmnd[tau];
	const x2 = cmnd[tau + 1] ?? cmnd[tau];
	const denom = x0 - 2 * cmnd[tau] + x2;
	const shift = denom !== 0 ? (0.5 * (x0 - x2)) / denom : 0;
	const betterTau = tau + (Math.abs(shift) < 1 ? shift : 0);
	return { freq: sampleRate / betterTau, clarity: Math.max(0, 1 - cmnd[tau]) };
}

export function rmsOf(frame: Float32Array): number {
	let s = 0;
	for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
	return Math.sqrt(s / frame.length);
}

export function analyse(
	samples: Float32Array,
	sampleRate: number,
	opts: { frameSize?: number; hop?: number } & YinOptions = {}
): PitchFrame[] {
	// Voice fundamentals are under ~1.1 kHz, so at 44.1/48 kHz we can halve the rate first
	// (2-tap average as a crude low-pass). YIN cost scales with rate squared, so this is ~4x faster.
	if (sampleRate > 30000) {
		const half = new Float32Array(samples.length >> 1);
		for (let i = 0; i < half.length; i++) half[i] = 0.5 * (samples[2 * i] + samples[2 * i + 1]);
		samples = half;
		sampleRate /= 2;
	}
	const frameSize = opts.frameSize ?? (sampleRate > 30000 ? 2048 : 1024);
	const hop = opts.hop ?? (sampleRate > 30000 ? 256 : 128);
	const frames: PitchFrame[] = [];
	for (let start = 0; start + frameSize <= samples.length; start += hop) {
		const frame = samples.subarray(start, start + frameSize);
		const rms = rmsOf(frame);
		const time = (start + frameSize / 2) / sampleRate;
		// skip silence early; YIN is the expensive part
		const p = rms > 0.003 ? yin(frame, sampleRate, opts) : null;
		frames.push({ time, freq: p?.freq ?? null, clarity: p?.clarity ?? 0, rms });
	}
	return frames;
}

export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);

export interface NoteOptions {
	bpm: number;
	/** recording time (seconds) that corresponds to beat `startBeat` */
	beatZeroTime: number;
	/** song beat the recording's beat zero maps to (default 0) */
	startBeat?: number;
	/** quantize grid in beats (default 0.25 = 16th notes); 0 disables quantizing */
	grid?: number;
	/** drop notes shorter than this (seconds) */
	minNoteSec?: number;
	/** semitones to add, e.g. -12 to move a hummed line down an octave for a bass */
	transpose?: number;
	/** minimum clarity for a frame to count as voiced */
	minClarity?: number;
}

function median(xs: number[]): number {
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

interface Segment {
	start: number;
	end: number;
	pitches: number[];
	peakRms: number;
}

/** Turn a pitch track into quantized notes (times in song beats). */
export function framesToNotes(frames: PitchFrame[], opts: NoteOptions): Note[] {
	if (!frames.length) return [];
	const hopSec = frames.length > 1 ? frames[1].time - frames[0].time : 0.01;
	const maxRms = Math.max(...frames.map((f) => f.rms));
	const gate = Math.max(0.006, maxRms * 0.12);
	const minClarity = opts.minClarity ?? 0.6;

	// 1. voiced pitch per frame
	const raw: (number | null)[] = frames.map((f) =>
		f.freq !== null && f.rms >= gate && f.clarity >= minClarity ? freqToMidi(f.freq) : null
	);

	// 2. octave-jump repair + median smoothing over voiced neighbours
	const smooth: (number | null)[] = raw.map((m, i) => {
		if (m === null) return null;
		const win: number[] = [];
		for (let j = i - 3; j <= i + 3; j++) {
			const v = raw[j];
			if (v !== null && v !== undefined) win.push(v);
		}
		const med = median(win);
		// a single frame an octave off its neighbours is almost always a detector error
		if (Math.abs(m - med) > 9) return med;
		return median(win.length >= 3 ? win : [m]);
	});

	// 3. segment on unvoiced gaps, pitch changes and re-articulations (volume dips)
	// A pitch change must persist for `confirmFrames` consecutive frames before it splits the
	// note, measured against the whole note's median so that glides between legato notes
	// can't drag the reference along. Vibrato (typically under 50 cents) stays inside one note.
	const segments: Segment[] = [];
	let cur: Segment | null = null;
	let gapFrames = 0;
	const maxGap = Math.max(1, Math.round(0.03 / hopSec));
	const confirmFrames = Math.max(2, Math.round(0.025 / hopSec));
	let pending: { m: number; f: PitchFrame }[] = [];
	const add = (seg: Segment, m: number, f: PitchFrame) => {
		seg.pitches.push(m);
		seg.end = f.time + hopSec / 2;
		seg.peakRms = Math.max(seg.peakRms, f.rms);
	};
	const open = (f: PitchFrame): Segment => ({ start: f.time - hopSec / 2, end: f.time + hopSec / 2, pitches: [], peakRms: 0 });
	const close = () => {
		if (cur) {
			for (const p of pending) add(cur, p.m, p.f);
			segments.push(cur);
		}
		pending = [];
		cur = null;
	};
	for (let i = 0; i < frames.length; i++) {
		const m = smooth[i];
		const f = frames[i];
		if (m === null) {
			if (cur && ++gapFrames > maxGap) close();
			continue;
		}
		gapFrames = 0;
		if (!cur) {
			cur = open(f);
			add(cur, m, f);
			continue;
		}
		const c: Segment = cur;
		// re-articulation on the same pitch: level fell well below the note's peak and is rising again
		const prev = frames[i - 1];
		if (prev && f.rms > prev.rms * 1.6 && prev.rms < c.peakRms * 0.45) {
			close();
			cur = open(f);
			add(cur, m, f);
			continue;
		}
		const centre = median(c.pitches);
		if (Math.abs(m - centre) > 0.6) {
			pending.push({ m, f });
			const ps = pending.map((p) => p.m);
			if (Math.max(...ps) - Math.min(...ps) > 1) pending = [{ m, f }]; // still gliding
			if (pending.length >= confirmFrames) {
				const next = pending;
				pending = [];
				segments.push(c);
				cur = open(next[0].f);
				for (const p of next) add(cur, p.m, p.f);
			}
		} else {
			// a brief wobble: it belongs to the current note after all
			for (const p of pending) add(c, p.m, p.f);
			pending = [];
			add(c, m, f);
		}
	}
	close();

	// 4. drop blips, merge same-pitch fragments separated by tiny gaps
	const minNoteSec = opts.minNoteSec ?? 0.07;
	type Raw = { start: number; end: number; pitch: number; level: number };
	const rawNotes: Raw[] = [];
	for (const s of segments) {
		if (s.end - s.start < minNoteSec) continue;
		const pitch = Math.round(median(s.pitches)) + (opts.transpose ?? 0);
		const last = rawNotes[rawNotes.length - 1];
		if (last && last.pitch === pitch && s.start - last.end < 0.03) {
			last.end = s.end;
			last.level = Math.max(last.level, s.peakRms);
		} else {
			rawNotes.push({ start: s.start, end: s.end, pitch, level: s.peakRms });
		}
	}

	// 5. convert to beats and quantize
	const beatsPerSec = opts.bpm / 60;
	const grid = opts.grid ?? 0.25;
	const startBeat = opts.startBeat ?? 0;
	const q = (b: number) => (grid > 0 ? Math.round(b / grid) * grid : b);
	const peak = Math.max(...rawNotes.map((n) => n.level), 1e-6);
	const notes: Note[] = [];
	for (const n of rawNotes) {
		const s = q((n.start - opts.beatZeroTime) * beatsPerSec);
		let e = q((n.end - opts.beatZeroTime) * beatsPerSec);
		if (grid > 0 && e <= s) e = s + grid;
		if (s < 0 || n.pitch < 0 || n.pitch > 127) continue;
		const prev = notes[notes.length - 1];
		if (prev && prev.start === s + startBeat) {
			// two notes landed on one grid step: keep the longer/louder one
			if (n.end - n.start > prev.duration / beatsPerSec) {
				prev.pitch = n.pitch;
			}
			continue;
		}
		if (prev && prev.start + prev.duration > s + startBeat) prev.duration = s + startBeat - prev.start;
		notes.push({
			pitch: n.pitch,
			start: s + startBeat,
			duration: e - s,
			velocity: Math.round((0.55 + 0.45 * Math.min(1, n.level / peak)) * 100) / 100
		});
	}
	return notes;
}

/** Shift notes by whole octaves so their median sits nearest `targetMidi` (e.g. 40 for bass, 67 for a lead). */
export function fitToRegister(notes: Note[], targetMidi: number): Note[] {
	if (!notes.length) return notes;
	const med = median(notes.map((n) => n.pitch));
	const octaves = Math.round((targetMidi - med) / 12);
	return notes.map((n) => ({ ...n, pitch: Math.min(127, Math.max(0, n.pitch + octaves * 12)) }));
}

/** Compact text for handing a hummed phrase to Claude. */
export function describeNotes(notes: Note[], noteName: (m: number) => string): string {
	return notes.map((n) => `${noteName(n.pitch)}@${n.start}+${n.duration}`).join(' ');
}
