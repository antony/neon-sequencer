import type { Song } from './schema.ts';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Krumhansl-Kessler key profiles (major, minor), starting at the tonic.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a: number[], b: number[]) {
	const n = a.length;
	const ma = a.reduce((s, x) => s + x, 0) / n;
	const mb = b.reduce((s, x) => s + x, 0) / n;
	let num = 0, da = 0, db = 0;
	for (let i = 0; i < n; i++) {
		num += (a[i] - ma) * (b[i] - mb);
		da += (a[i] - ma) ** 2;
		db += (b[i] - mb) ** 2;
	}
	return da && db ? num / Math.sqrt(da * db) : 0;
}

export interface KeyEstimate {
	/** in Freesound's format, e.g. "A minor", "F# major" */
	key: string;
	tonic: string;
	mode: 'major' | 'minor';
	/** correlation with the best key profile, -1..1; under ~0.5 is a weak guess */
	confidence: number;
}

/** Estimate the song's key from its pitched (non-drum) notes, weighted by length and velocity. */
export function estimateKey(song: Song): KeyEstimate | null {
	const hist = new Array(12).fill(0);
	let notes = 0;
	for (const t of song.tracks) {
		if (t.instrument.type === 'drums') continue;
		for (const n of t.notes) {
			hist[((n.pitch % 12) + 12) % 12] += n.duration * (0.5 + n.velocity / 2);
			notes++;
		}
	}
	if (notes < 3 || hist.every((v) => v === 0)) return null;
	let best: KeyEstimate | null = null;
	for (let tonic = 0; tonic < 12; tonic++) {
		const rotated = hist.slice(tonic).concat(hist.slice(0, tonic));
		for (const [mode, profile] of [['major', MAJOR], ['minor', MINOR]] as const) {
			const r = correlate(rotated, profile);
			if (!best || r > best.confidence) best = { key: `${NAMES[tonic]} ${mode}`, tonic: NAMES[tonic], mode, confidence: Math.round(r * 100) / 100 };
		}
	}
	return best;
}
