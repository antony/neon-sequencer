const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Parse "C4", "F#2", "Bb3" or a number into a MIDI pitch (C4 = 60). */
export function toMidi(pitch: number | string): number {
	if (typeof pitch === 'number') return Math.round(pitch);
	const trimmed = pitch.trim();
	if (/^\d+$/.test(trimmed)) return Number(trimmed);
	const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(trimmed);
	if (!m) {
		const drum = DRUM_LANES[trimmed.toLowerCase()];
		if (drum !== undefined) return drum;
		throw new Error(`Cannot parse pitch "${pitch}". Use MIDI numbers, note names like C4/F#2/Bb3, or drum lane names.`);
	}
	let n = NOTE_INDEX[m[1].toUpperCase()];
	if (m[2] === '#') n += 1;
	if (m[2] === 'b') n -= 1;
	return (Number(m[3]) + 1) * 12 + n;
}

export function midiToName(midi: number): string {
	return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function midiToFreq(midi: number): number {
	return 440 * Math.pow(2, (midi - 69) / 12);
}

/** General MIDI drum map, keyed by friendly lane name. */
export const DRUM_LANES: Record<string, number> = {
	kick: 36,
	rim: 37,
	snare: 38,
	clap: 39,
	snare2: 40,
	tom_low: 45,
	hat: 42,
	closed_hat: 42,
	pedal_hat: 44,
	open_hat: 46,
	tom_mid: 47,
	tom_high: 50,
	crash: 49,
	ride: 51,
	cowbell: 56,
	shaker: 70
};

export const DRUM_PITCH_NAMES: Record<number, string> = {
	36: 'kick',
	37: 'rim',
	38: 'snare',
	39: 'clap',
	40: 'snare2',
	42: 'closed hat',
	44: 'pedal hat',
	45: 'tom low',
	46: 'open hat',
	47: 'tom mid',
	49: 'crash',
	50: 'tom high',
	51: 'ride',
	56: 'cowbell',
	70: 'shaker'
};

/** Default lanes shown in the drum grid. */
export const DEFAULT_DRUM_ROWS = [36, 38, 39, 42, 46, 45, 50, 49];

/** Guess a drum lane pitch from a sample file name, e.g. "808_Kick_01.wav" -> 36. */
export function guessDrumPitch(name: string): number | undefined {
	const n = name.toLowerCase();
	if (/kick|bd|bass ?drum/.test(n)) return 36;
	if (/clap|cp/.test(n)) return 39;
	if (/rim/.test(n)) return 37;
	if (/snare|sd/.test(n)) return 38;
	if (/open|oh/.test(n)) return 46;
	if (/hat|hh|ch/.test(n)) return 42;
	if (/crash|cymbal/.test(n)) return 49;
	if (/ride/.test(n)) return 51;
	if (/tom/.test(n)) return /hi|high/.test(n) ? 50 : /mid/.test(n) ? 47 : 45;
	if (/shaker|shk/.test(n)) return 70;
	if (/cowbell/.test(n)) return 56;
	return undefined;
}

/** Infer tags from a sample's file path, e.g. "Drums/Kicks/808 Kick.wav" -> ["drums","kicks","808","kick"]. */
export function inferTags(path: string): string[] {
	const words = path
		.toLowerCase()
		.replace(/\.[a-z0-9]+$/, '')
		.split(/[^a-z0-9#]+/)
		// keep words and meaningful numbers like 808/909, drop take numbers like 01
		.filter((w) => w.length > 1 && !/^\d{1,2}$/.test(w));
	return [...new Set(words)].slice(0, 12);
}
