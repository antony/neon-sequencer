import * as Tone from 'tone';
import type { Instrument, Song, Track } from '#lib/song/schema.ts';
import { songLengthBeats } from '#lib/song/schema.ts';
import { midiToFreq, midiToName } from '#lib/song/music.ts';

/**
 * Browser playback engine built on Tone.js.
 * Call `update(song)` whenever the song changes; it rebuilds note scheduling and
 * reuses instruments whose settings haven't changed (so samples aren't reloaded).
 */

type Voice = {
	trigger: (pitch: number, time: number, durationSec: number, velocity: number) => void;
	dispose: () => void;
};

type Channel = {
	key: string; // JSON of instrument, to detect changes
	voice: Voice;
	input: Tone.Gain;
	distortion: Tone.Distortion;
	channel: Tone.Channel;
	reverbSend: Tone.Gain;
	delaySend: Tone.Gain;
	part?: Tone.Part;
};

const sampleUrl = (id: string) => `/api/samples/${id}`;

function synthVoice(inst: Extract<Instrument, { type: 'synth' }>, out: Tone.ToneAudioNode): Voice {
	const env = {
		attack: inst.attack,
		decay: inst.decay,
		sustain: inst.sustain,
		release: inst.release
	};
	const clean = <T extends object>(o: T) =>
		Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

	let synth: Tone.PolySynth;
	let filterHz = inst.cutoff ?? 8000;
	switch (inst.preset) {
		case 'bass':
			synth = new Tone.PolySynth(Tone.MonoSynth, {
				oscillator: { type: inst.oscillator ?? 'sawtooth' },
				envelope: { attack: 0.005, decay: 0.2, sustain: 0.6, release: 0.15, ...clean(env) },
				filterEnvelope: { attack: 0.005, decay: 0.15, sustain: 0.4, baseFrequency: 120, octaves: 3 }
			});
			filterHz = inst.cutoff ?? 2500;
			break;
		case 'acid':
			synth = new Tone.PolySynth(Tone.MonoSynth, {
				oscillator: { type: inst.oscillator ?? 'square' },
				envelope: { attack: 0.002, decay: 0.15, sustain: 0.3, release: 0.1, ...clean(env) },
				filter: { Q: 12, type: 'lowpass', rolloff: -24 },
				filterEnvelope: { attack: 0.002, decay: 0.2, sustain: 0.1, baseFrequency: 200, octaves: 4.5 }
			});
			break;
		case 'pad':
			synth = new Tone.PolySynth(Tone.Synth, {
				oscillator: { type: inst.oscillator ?? 'sawtooth' },
				envelope: { attack: 0.8, decay: 0.5, sustain: 0.8, release: 2.5, ...clean(env) }
			});
			filterHz = inst.cutoff ?? 2200;
			break;
		case 'pluck':
			synth = new Tone.PolySynth(Tone.Synth, {
				oscillator: { type: inst.oscillator ?? 'triangle' },
				envelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.3, ...clean(env) }
			});
			break;
		case 'fm':
			synth = new Tone.PolySynth(Tone.FMSynth, {
				harmonicity: 3,
				modulationIndex: 10,
				envelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 0.8, ...clean(env) }
			});
			break;
		case 'keys':
			synth = new Tone.PolySynth(Tone.AMSynth, {
				harmonicity: 2,
				envelope: { attack: 0.005, decay: 0.6, sustain: 0.3, release: 1.2, ...clean(env) }
			});
			break;
		case 'lead':
		default:
			synth = new Tone.PolySynth(Tone.Synth, {
				oscillator: { type: inst.oscillator ?? 'sawtooth' },
				envelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.4, ...clean(env) }
			});
	}
	synth.maxPolyphony = 24;
	const filter = new Tone.Filter(filterHz, 'lowpass');
	synth.chain(filter, out);
	synth.volume.value = -8;
	return {
		trigger: (pitch, time, dur, vel) => synth.triggerAttackRelease(midiToFreq(pitch), dur, time, vel),
		dispose: () => {
			synth.dispose();
			filter.dispose();
		}
	};
}

/** Built-in synthesized drums used when no sample is mapped to a lane. */
function synthDrum(pitch: number, out: Tone.ToneAudioNode): Voice {
	if (pitch === 36 || pitch === 35) {
		const k = new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 6, envelope: { attack: 0.001, decay: 0.4, sustain: 0 } }).connect(out);
		return { trigger: (_, t, _d, v) => k.triggerAttackRelease('C1', 0.4, t, v), dispose: () => k.dispose() };
	}
	if ([41, 43, 45, 47, 48, 50].includes(pitch)) {
		const tom = new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 3, envelope: { attack: 0.001, decay: 0.3, sustain: 0 } }).connect(out);
		const note = pitch >= 50 ? 'A2' : pitch >= 47 ? 'E2' : 'A1';
		return { trigger: (_, t, _d, v) => tom.triggerAttackRelease(note, 0.3, t, v), dispose: () => tom.dispose() };
	}
	if ([42, 44, 46, 49, 51, 70].includes(pitch)) {
		const open = pitch === 46 || pitch === 49 || pitch === 51;
		const hp = new Tone.Filter(pitch === 70 ? 5000 : 7000, 'highpass').connect(out);
		const noise = new Tone.NoiseSynth({
			noise: { type: 'white' },
			envelope: { attack: 0.001, decay: open ? (pitch === 49 ? 1.2 : 0.35) : 0.05, sustain: 0 }
		}).connect(hp);
		noise.volume.value = pitch === 70 ? -14 : -10;
		return { trigger: (_, t, _d, v) => noise.triggerAttackRelease(0.05, t, v), dispose: () => (noise.dispose(), hp.dispose()) };
	}
	if (pitch === 39) {
		const bp = new Tone.Filter(1500, 'bandpass').connect(out);
		const clap = new Tone.NoiseSynth({ envelope: { attack: 0.001, decay: 0.18, sustain: 0 } }).connect(bp);
		return { trigger: (_, t, _d, v) => clap.triggerAttackRelease(0.1, t, v), dispose: () => (clap.dispose(), bp.dispose()) };
	}
	if (pitch === 56 || pitch === 37) {
		const m = new Tone.MetalSynth({ envelope: { attack: 0.001, decay: 0.1, release: 0.05 }, harmonicity: 5.1, resonance: 3000 }).connect(out);
		m.volume.value = -18;
		return { trigger: (_, t, _d, v) => m.triggerAttackRelease(pitch === 56 ? 560 : 1700, 0.05, t, v), dispose: () => m.dispose() };
	}
	// snare (38, 40) and anything else
	const body = new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 2, envelope: { attack: 0.001, decay: 0.12, sustain: 0 } }).connect(out);
	const hp = new Tone.Filter(1800, 'highpass').connect(out);
	const snap = new Tone.NoiseSynth({ envelope: { attack: 0.001, decay: 0.16, sustain: 0 } }).connect(hp);
	body.volume.value = -6;
	return {
		trigger: (_, t, _d, v) => {
			body.triggerAttackRelease('G2', 0.1, t, v);
			snap.triggerAttackRelease(0.15, t, v);
		},
		dispose: () => (body.dispose(), snap.dispose(), hp.dispose())
	};
}

function drumVoice(inst: Extract<Instrument, { type: 'drums' }>, out: Tone.ToneAudioNode): Voice {
	const lanes = new Map<number, Voice>();
	const players = new Map<number, Tone.Player>();
	for (const [p, id] of Object.entries(inst.kit)) {
		const player = new Tone.Player(sampleUrl(id)).connect(out);
		players.set(Number(p), player);
	}
	const get = (pitch: number): Voice => {
		const player = players.get(pitch);
		if (player) {
			return {
				trigger: (_, t, _d, v) => {
					if (!player.loaded) return;
					player.volume.setValueAtTime(Tone.gainToDb(Math.max(v, 0.01)), t);
					player.start(t);
				},
				dispose: () => player.dispose()
			};
		}
		let v = lanes.get(pitch);
		if (!v) lanes.set(pitch, (v = synthDrum(pitch, out)));
		return v;
	};
	return {
		trigger: (pitch, t, d, v) => get(pitch).trigger(pitch, t, d, v),
		dispose: () => {
			lanes.forEach((l) => l.dispose());
			players.forEach((p) => p.dispose());
		}
	};
}

function samplerVoice(inst: Extract<Instrument, { type: 'sampler' }>, out: Tone.ToneAudioNode): Voice {
	const sampler = new Tone.Sampler({ urls: { [midiToName(inst.rootPitch)]: sampleUrl(inst.sampleId) }, release: 0.05 }).connect(out);
	return {
		trigger: (pitch, t, dur, vel) => {
			if (!sampler.loaded) return;
			if (inst.mode === 'sustain') sampler.triggerAttackRelease(midiToFreq(pitch), dur, t, vel);
			else sampler.triggerAttack(midiToFreq(pitch), t, vel);
		},
		dispose: () => sampler.dispose()
	};
}

function makeVoice(inst: Instrument, out: Tone.ToneAudioNode): Voice {
	if (inst.type === 'drums') return drumVoice(inst, out);
	if (inst.type === 'sampler') return samplerVoice(inst, out);
	return synthVoice(inst, out);
}

export class AudioEngine {
	private channels = new Map<string, Channel>();
	private reverb?: Tone.Reverb;
	private delay?: Tone.FeedbackDelay;
	private master?: Tone.Limiter;
	private song?: Song;
	private started = false;

	/** Must be called from a user gesture (click) before audio can play. */
	async start() {
		if (this.started) return;
		await Tone.start();
		this.master = new Tone.Limiter(-1).toDestination();
		this.reverb = new Tone.Reverb({ decay: 3.5, wet: 1 }).connect(this.master);
		this.delay = new Tone.FeedbackDelay({ delayTime: '8n.', feedback: 0.35, wet: 1 }).connect(this.master);
		this.started = true;
		if (this.song) this.update(this.song);
	}

	get isStarted() {
		return this.started;
	}

	update(song: Song) {
		this.song = song;
		if (!this.started) return;
		const transport = Tone.getTransport();
		transport.bpm.value = song.bpm;
		transport.timeSignature = song.timeSignature;
		transport.swing = song.swing;
		transport.swingSubdivision = '16n';
		transport.loop = true;
		transport.loopStart = 0;
		transport.loopEnd = `${Math.round(songLengthBeats(song) * transport.PPQ)}i`;

		const anySolo = song.tracks.some((t) => t.solo);
		const seen = new Set<string>();
		for (const track of song.tracks) {
			seen.add(track.id);
			const ch = this.ensureChannel(track);
			ch.channel.volume.value = track.volume;
			ch.channel.pan.value = track.pan;
			ch.channel.mute = track.mute || (anySolo && !track.solo);
			ch.reverbSend.gain.value = track.effects.reverb;
			ch.delaySend.gain.value = track.effects.delay * 0.7;
			ch.distortion.distortion = track.effects.distortion;
			ch.distortion.wet.value = track.effects.distortion > 0 ? 1 : 0;
			this.schedule(ch, track);
		}
		for (const [id, ch] of this.channels) {
			if (!seen.has(id)) {
				this.disposeChannel(ch);
				this.channels.delete(id);
			}
		}
	}

	private ensureChannel(track: Track): Channel {
		const key = JSON.stringify(track.instrument);
		let ch = this.channels.get(track.id);
		if (ch && ch.key === key) return ch;
		if (ch) {
			ch.voice.dispose();
			ch.voice = makeVoice(track.instrument, ch.input);
			ch.key = key;
			return ch;
		}
		const channel = new Tone.Channel().connect(this.master!);
		const distortion = new Tone.Distortion(0).connect(channel);
		const input = new Tone.Gain(1).connect(distortion);
		const reverbSend = new Tone.Gain(0).connect(this.reverb!);
		const delaySend = new Tone.Gain(0).connect(this.delay!);
		channel.connect(reverbSend);
		channel.connect(delaySend);
		ch = { key, voice: makeVoice(track.instrument, input), input, distortion, channel, reverbSend, delaySend };
		this.channels.set(track.id, ch);
		return ch;
	}

	private schedule(ch: Channel, track: Track) {
		ch.part?.dispose();
		const ppq = Tone.getTransport().PPQ;
		const events = track.notes.map((n) => ({
			time: `${Math.round(n.start * ppq)}i`,
			pitch: n.pitch,
			durTicks: Math.max(1, Math.round(n.duration * ppq)),
			velocity: n.velocity
		}));
		const voice = () => ch.voice;
		ch.part = new Tone.Part((time, e) => {
			voice().trigger(e.pitch, time, Tone.Ticks(e.durTicks).toSeconds(), e.velocity);
		}, events).start(0);
	}

	private disposeChannel(ch: Channel) {
		ch.part?.dispose();
		ch.voice.dispose();
		for (const n of [ch.input, ch.distortion, ch.channel, ch.reverbSend, ch.delaySend]) n.dispose();
	}

	async play(fromBeat?: number) {
		await this.start();
		const t = Tone.getTransport();
		if (fromBeat !== undefined) t.ticks = Math.round(fromBeat * t.PPQ);
		t.start('+0.05');
	}

	pause() {
		Tone.getTransport().pause();
	}

	stop() {
		const t = Tone.getTransport();
		t.stop();
		t.ticks = 0;
	}

	get playing() {
		return Tone.getTransport().state === 'started';
	}

	/** Current playhead position in beats. */
	get positionBeats() {
		const t = Tone.getTransport();
		return t.ticks / t.PPQ;
	}

	/** Audition a single note on a track (e.g. when clicking the piano roll). */
	async preview(trackId: string, pitch: number, velocity = 0.8, durationSec = 0.25) {
		await this.start();
		const ch = this.channels.get(trackId);
		ch?.voice.trigger(pitch, Tone.now() + 0.01, durationSec, velocity);
	}

	/** Preview a sample from the library without adding it to a track. */
	async previewSample(id: string) {
		await this.start();
		const p = new Tone.Player(sampleUrl(id)).connect(this.master!);
		await Tone.loaded();
		p.onstop = () => p.dispose();
		p.start();
	}

	dispose() {
		this.stop();
		for (const ch of this.channels.values()) this.disposeChannel(ch);
		this.channels.clear();
		this.reverb?.dispose();
		this.delay?.dispose();
		this.master?.dispose();
		this.started = false;
	}
}
