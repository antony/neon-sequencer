import {
	NEON_COLORS,
	beatsPerBar,
	type Effects,
	type Instrument,
	type Note,
	type Song,
	type Track
} from '#lib/song/schema.ts';

/** Client-side view of a sample (mirrors SampleInfo from the samples API). */
export interface Sample {
	id: string;
	name: string;
	path: string;
	tags: string[];
	contentType: string;
	size: number;
	/** set for samples added from an online provider such as Freesound */
	source?: SampleSource | null;
}

export interface SampleSource {
	provider: string;
	id: string;
	url: string | null;
	licence: string | null;
	author: string | null;
	/** 'original' or 'preview' (128 kbps MP3) */
	quality: string | null;
}

export type SongSource = 'editor' | 'mcp' | 'assistant';

export interface SongEvent {
	type: 'song';
	projectId: string;
	version: number;
	song: Song;
	source: SongSource | string;
	clientId?: string;
	note?: string;
}

export type ToastKind = 'info' | 'success' | 'warning' | 'error';
export interface Toast {
	id: number;
	text: string;
	kind: ToastKind;
}

export type NewTrackKind = 'drums' | 'bass' | 'lead' | 'pad' | 'sampler';
export type SongSettings = Partial<Pick<Song, 'title' | 'bpm' | 'lengthBars' | 'swing'>>;
export type TrackPatch = Partial<Pick<Track, 'name' | 'color' | 'volume' | 'pan' | 'mute' | 'solo'>>;

const SAVE_DELAY_MS = 400;
const EPS = 1e-6;

export function uid(): string {
	return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const SOURCE_LABEL: Record<string, string> = {
	mcp: 'Claude (MCP)',
	assistant: 'Claude (assistant)',
	editor: 'another editor tab'
};

/**
 * Holds the open project's song and keeps it in sync with the server:
 * local edits are saved with optimistic concurrency (debounced PUT with baseVersion),
 * and edits made elsewhere (MCP, assistant, other tabs) arrive over server-sent events.
 */
export class ProjectStore {
	readonly id: string;
	readonly clientId = uid();

	song: Song = $state()!;
	version = $state(0);
	/** True while a save is queued or in flight. */
	dirty = $state(false);
	saving = $state(false);
	saveError = $state<string | null>(null);
	connected = $state(false);
	toasts = $state<Toast[]>([]);

	#timer: ReturnType<typeof setTimeout> | undefined;
	#inflight: Promise<void> | null = null;
	#again = false;
	#toastId = 0;

	constructor(id: string, song: Song, version: number) {
		this.id = id;
		this.song = structuredClone(song);
		this.version = version;
	}

	// ---- sync ---------------------------------------------------------------

	/** Subscribe to live updates. Returns a cleanup function that closes the stream. */
	connect(): () => void {
		let opened = false;
		const es = new EventSource(`/api/projects/${this.id}/events`);
		es.onopen = () => {
			this.connected = true;
			// After a reconnect we may have missed events, so fetch the latest copy.
			if (opened) void this.#refresh();
			opened = true;
		};
		es.onerror = () => {
			this.connected = false;
		};
		es.onmessage = (msg) => {
			let event: SongEvent;
			try {
				event = JSON.parse(msg.data);
			} catch {
				return;
			}
			if (event.type !== 'song' || event.projectId !== this.id) return;
			if (event.clientId && event.clientId === this.clientId) return;
			if (event.version <= this.version) return;
			this.#adopt(event.song, event.version);
			const who = SOURCE_LABEL[event.source] ?? event.source;
			this.toast(`Updated by ${who}${event.note ? `: ${event.note}` : ''}`, 'info');
		};
		return () => {
			es.close();
			this.connected = false;
		};
	}

	async #refresh() {
		try {
			const res = await fetch(`/api/projects/${this.id}`);
			if (!res.ok) return;
			const p: { version: number; song: Song } = await res.json();
			if (p.version > this.version && !this.dirty) this.#adopt(p.song, p.version);
		} catch {
			// offline; EventSource will keep retrying
		}
	}

	#adopt(song: Song, version: number) {
		clearTimeout(this.#timer);
		this.dirty = false;
		this.song = song;
		this.version = version;
	}

	/** Mark the song as changed locally and queue a debounced save. */
	#changed() {
		this.dirty = true;
		this.saveError = null;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
	}

	/** Save now (skipping the debounce). Resolves once everything queued has been saved. */
	async flush(): Promise<void> {
		clearTimeout(this.#timer);
		if (this.#inflight) {
			this.#again = true;
			return this.#inflight;
		}
		if (!this.dirty) return;
		this.#inflight = this.#save();
		try {
			await this.#inflight;
		} finally {
			this.#inflight = null;
		}
		if (this.#again) {
			this.#again = false;
			if (this.dirty) await this.flush();
		}
	}

	async #save() {
		this.saving = true;
		// Edits made while this request is in flight will set dirty again.
		this.dirty = false;
		const song = $state.snapshot(this.song);
		try {
			const res = await fetch(`/api/projects/${this.id}`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ song, baseVersion: this.version, clientId: this.clientId })
			});
			const body = await res.json().catch(() => ({}));
			if (res.status === 409) {
				this.#adopt(body.song, body.version);
				this.toast('This song was changed elsewhere. Loaded the latest version.', 'warning');
			} else if (!res.ok) {
				this.dirty = true;
				const issue = body?.issues?.[0];
				this.saveError = issue
					? `Invalid song: ${issue.path?.join('.') ?? ''} ${issue.message}`
					: body?.error || body?.message || `Save failed (${res.status})`;
				this.toast(this.saveError ?? 'Save failed', 'error');
			} else {
				this.version = body.version;
			}
		} catch {
			this.dirty = true;
			this.saveError = 'Offline - changes not saved yet';
			// retry later
			clearTimeout(this.#timer);
			this.#timer = setTimeout(() => void this.flush(), 3000);
		} finally {
			this.saving = false;
		}
	}

	// ---- toasts -------------------------------------------------------------

	toast(text: string, kind: ToastKind = 'info', ms = 4500) {
		const id = ++this.#toastId;
		this.toasts.push({ id, text, kind });
		setTimeout(() => this.dismiss(id), ms);
	}

	dismiss(id: number) {
		const i = this.toasts.findIndex((t) => t.id === id);
		if (i !== -1) this.toasts.splice(i, 1);
	}

	// ---- song mutations -----------------------------------------------------

	track(id: string): Track | undefined {
		return this.song.tracks.find((t) => t.id === id);
	}

	replaceSong(song: Song) {
		this.song = structuredClone(song);
		this.#changed();
	}

	updateSettings(patch: SongSettings) {
		Object.assign(this.song, patch);
		this.#changed();
	}

	addTrack(kind: NewTrackKind, sampleId?: string): Track {
		const names: Record<NewTrackKind, string> = { drums: 'Drums', bass: 'Bass', lead: 'Lead', pad: 'Pad', sampler: 'Sampler' };
		const instrument: Instrument =
			kind === 'drums'
				? { type: 'drums', kit: {} }
				: kind === 'sampler'
					? { type: 'sampler', sampleId: sampleId ?? '', rootPitch: 60, mode: 'oneshot' }
					: { type: 'synth', preset: kind };
		const track: Track = {
			id: uid(),
			name: names[kind],
			color: NEON_COLORS[this.song.tracks.length % NEON_COLORS.length],
			instrument,
			volume: kind === 'pad' ? -12 : -6,
			pan: 0,
			mute: false,
			solo: false,
			effects: { reverb: kind === 'pad' ? 0.35 : 0, delay: 0, distortion: 0 },
			notes: []
		};
		this.song.tracks.push(track);
		this.#changed();
		// return the reactive proxy, not the raw object we pushed
		return this.song.tracks[this.song.tracks.length - 1];
	}

	removeTrack(id: string) {
		const i = this.song.tracks.findIndex((t) => t.id === id);
		if (i === -1) return;
		this.song.tracks.splice(i, 1);
		this.#changed();
	}

	updateTrack(id: string, patch: TrackPatch) {
		const t = this.track(id);
		if (!t) return;
		Object.assign(t, patch);
		this.#changed();
	}

	updateEffects(id: string, patch: Partial<Effects>) {
		const t = this.track(id);
		if (!t) return;
		Object.assign(t.effects, patch);
		this.#changed();
	}

	setInstrument(id: string, instrument: Instrument) {
		const t = this.track(id);
		if (!t) return;
		t.instrument = instrument;
		this.#changed();
	}

	/** Map a drum lane (MIDI pitch) to a sample, or clear it with `undefined`. */
	assignKitSample(trackId: string, pitch: number, sampleId: string | undefined) {
		const t = this.track(trackId);
		if (!t || t.instrument.type !== 'drums') return;
		if (sampleId) t.instrument.kit[String(pitch)] = sampleId;
		else delete t.instrument.kit[String(pitch)];
		this.#changed();
	}

	/** Replace the whole kit map in one save. */
	setKit(trackId: string, kit: Record<string, string>) {
		const t = this.track(trackId);
		if (!t || t.instrument.type !== 'drums') return;
		t.instrument.kit = kit;
		this.#changed();
	}

	addNote(trackId: string, note: Note) {
		const t = this.track(trackId);
		if (!t) return;
		t.notes.push(note);
		this.#changed();
	}

	/**
	 * Replace the notes that start within [from, to) with `notes` in one edit
	 * (used for inserting a hummed phrase). Grows the song if the notes run past its end.
	 */
	replaceNotesInRange(trackId: string, from: number, to: number, notes: Note[]) {
		const t = this.track(trackId);
		if (!t) return;
		t.notes = t.notes.filter((n) => n.start < from - EPS || n.start >= to - EPS).concat(notes.map((n) => ({ ...n })));
		const end = Math.max(to, ...notes.map((n) => n.start + n.duration));
		const bars = Math.ceil(end / beatsPerBar(this.song) - EPS);
		if (bars > this.song.lengthBars) this.song.lengthBars = Math.min(512, bars);
		this.#changed();
	}

	removeNoteAt(trackId: string, index: number) {
		const t = this.track(trackId);
		if (!t || index < 0 || index >= t.notes.length) return;
		t.notes.splice(index, 1);
		this.#changed();
	}

	/** Index of the note on `pitch` that starts within [from, to). */
	findNoteStarting(trackId: string, pitch: number, from: number, to: number): number {
		const t = this.track(trackId);
		if (!t) return -1;
		return t.notes.findIndex((n) => n.pitch === pitch && n.start >= from - EPS && n.start < to - EPS);
	}

	/** Index of the note on `pitch` sounding at `beat`. */
	findNoteAt(trackId: string, pitch: number, beat: number): number {
		const t = this.track(trackId);
		if (!t) return -1;
		return t.notes.findIndex((n) => n.pitch === pitch && beat >= n.start - EPS && beat < n.start + n.duration - EPS);
	}

	/**
	 * Drum step toggle. Plain click toggles a normal hit; accent click adds an accent,
	 * or flips an existing hit between accent and normal.
	 */
	toggleStep(trackId: string, pitch: number, start: number, length: number, accent = false) {
		const t = this.track(trackId);
		if (!t) return;
		const i = this.findNoteStarting(trackId, pitch, start, start + length);
		if (i === -1) {
			t.notes.push({ pitch, start, duration: length, velocity: accent ? 1 : 0.8 });
		} else if (accent) {
			const n = t.notes[i];
			n.velocity = n.velocity >= 0.95 ? 0.8 : 1;
		} else {
			t.notes.splice(i, 1);
		}
		this.#changed();
	}
}
