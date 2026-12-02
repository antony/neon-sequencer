import { rmsOf, yin, freqToMidi } from './pitch.ts';

/**
 * Records the microphone as raw PCM (via an AudioWorklet) with a metronome count-in,
 * so the hummed phrase can be lined up with the song grid.
 */

const WORKLET = `
class HumCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('hum-capture', HumCapture);
`;

export interface RecordOptions {
	bpm: number;
	beatsPerBar: number;
	/** count-in length in beats (0 for none) */
	countInBeats: number;
	/** stop automatically after this many beats of recording (after the count-in) */
	lengthBeats: number;
	/** click on every beat while recording, not only during the count-in */
	clickWhileRecording?: boolean;
	/** called on each metronome beat; beat < 0 during count-in (-4, -3, -2, -1), then 0, 1, 2 ... */
	onBeat?: (beat: number) => void;
	/** called ~20x/second with the input level and the currently detected pitch */
	onLevel?: (rms: number, midi: number | null) => void;
	/** called when the count-in ends and capture of the phrase begins */
	onRecordingStart?: () => void;
	/** called when recording stops by itself (length reached) */
	onAutoStop?: () => void;
}

export interface Recording {
	samples: Float32Array;
	sampleRate: number;
	/** time in `samples` (seconds) where beat 0 of the phrase falls */
	beatZeroTime: number;
}

export class MicUnavailableError extends Error {}

export class HumRecorder {
	private ctx?: AudioContext;
	private stream?: MediaStream;
	private chunks: Float32Array[] = [];
	private timers: ReturnType<typeof setTimeout>[] = [];
	private beatZeroTime = 0;
	private stopping?: Promise<Recording>;
	private starting?: Promise<void>;
	recording = false;

	start(opts: RecordOptions): Promise<void> {
		this.starting = this.doStart(opts);
		return this.starting;
	}

	private async doStart(opts: RecordOptions) {
		if (!navigator.mediaDevices?.getUserMedia) {
			throw new MicUnavailableError('This browser cannot access a microphone (it needs https or localhost).');
		}
		try {
			this.stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }
			});
		} catch (e) {
			throw new MicUnavailableError(
				e instanceof DOMException && e.name === 'NotAllowedError'
					? 'Microphone access was blocked. Allow it in the browser to hum a melody.'
					: 'Could not open the microphone.'
			);
		}

		if (this.stopping) {
			// stop() was called while the permission prompt was open: release the mic straight away
			this.stream.getTracks().forEach((t) => t.stop());
			return;
		}
		const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
		await ctx.resume();
		const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
		await ctx.audioWorklet.addModule(url);
		URL.revokeObjectURL(url);

		const source = ctx.createMediaStreamSource(this.stream);
		const node = new AudioWorkletNode(ctx, 'hum-capture');
		const sink = ctx.createGain();
		sink.gain.value = 0;
		source.connect(node).connect(sink).connect(ctx.destination);

		// live level + pitch readout from the most recent ~2048 samples
		let recent = new Float32Array(2048);
		let sinceLevel = 0;
		const levelEvery = Math.round(ctx.sampleRate / 20);
		this.chunks = [];
		const captureStart = ctx.currentTime;
		node.port.onmessage = (e: MessageEvent<Float32Array>) => {
			const chunk = e.data;
			this.chunks.push(chunk);
			const next = new Float32Array(recent.length);
			next.set(recent.subarray(chunk.length));
			next.set(chunk, recent.length - chunk.length);
			recent = next;
			sinceLevel += chunk.length;
			if (opts.onLevel && sinceLevel >= levelEvery) {
				sinceLevel = 0;
				const rms = rmsOf(recent);
				const p = rms > 0.01 ? yin(recent, ctx.sampleRate) : null;
				opts.onLevel(rms, p && p.clarity > 0.7 ? Math.round(freqToMidi(p.freq)) : null);
			}
		};

		// metronome, scheduled on the audio clock
		const beatSec = 60 / opts.bpm;
		const t0 = ctx.currentTime + 0.15;
		const totalBeats = opts.countInBeats + opts.lengthBeats;
		for (let i = 0; i < totalBeats; i++) {
			const beat = i - opts.countInBeats;
			const at = t0 + i * beatSec;
			if (beat < 0 || opts.clickWhileRecording) this.click(at, beat % opts.beatsPerBar === 0 || (beat < 0 && (i % opts.beatsPerBar) === 0));
			this.at(at, () => opts.onBeat?.(beat));
		}
		// beat zero relative to the first captured sample
		this.beatZeroTime = t0 + opts.countInBeats * beatSec - captureStart;
		this.at(t0 + opts.countInBeats * beatSec, () => opts.onRecordingStart?.());
		this.at(t0 + totalBeats * beatSec, () => {
			if (this.recording) {
				void this.stop();
				opts.onAutoStop?.();
			}
		});
		this.recording = true;
	}

	private click(at: number, accent: boolean) {
		const ctx = this.ctx!;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.frequency.value = accent ? 1760 : 1100;
		gain.gain.setValueAtTime(0.0001, at);
		gain.gain.exponentialRampToValueAtTime(0.4, at + 0.002);
		gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
		osc.connect(gain).connect(ctx.destination);
		osc.start(at);
		osc.stop(at + 0.06);
	}

	private at(audioTime: number, fn: () => void) {
		const ms = Math.max(0, (audioTime - this.ctx!.currentTime) * 1000);
		this.timers.push(setTimeout(fn, ms));
	}

	/** Stop recording and return the captured audio. Safe to call more than once. */
	stop(): Promise<Recording> {
		this.stopping ??= (async () => {
			this.recording = false;
			// if start() is still waiting on the mic permission prompt, let it finish (it will see `stopping`)
			await this.starting?.catch(() => {});
			this.timers.forEach(clearTimeout);
			this.timers = [];
			const sampleRate = this.ctx?.sampleRate ?? 48000;
			// let the last worklet messages arrive
			await new Promise((r) => setTimeout(r, 60));
			this.stream?.getTracks().forEach((t) => t.stop());
			await this.ctx?.close();
			const length = this.chunks.reduce((n, c) => n + c.length, 0);
			const samples = new Float32Array(length);
			let off = 0;
			for (const c of this.chunks) {
				samples.set(c, off);
				off += c.length;
			}
			this.chunks = [];
			return { samples, sampleRate, beatZeroTime: this.beatZeroTime };
		})();
		return this.stopping;
	}

	/** Abort without keeping the recording. */
	async cancel() {
		await this.stop();
	}
}
