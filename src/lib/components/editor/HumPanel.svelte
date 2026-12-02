<script lang="ts">
	import { onDestroy } from 'svelte';
	import { HumRecorder, MicUnavailableError } from '#lib/audio/mic.ts';
	import { framesToNotes, fitToRegister, describeNotes } from '#lib/audio/pitch.ts';
	import type { AudioEngine } from '#lib/audio/engine.ts';
	import { midiToName } from '#lib/song/music.ts';
	import { beatsPerBar, type Note, type Track } from '#lib/song/schema.ts';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';
	import { analyseRecording, transposeNotes } from './hum.ts';
	import { describeError, keyedNotes } from './util.ts';

	let {
		id,
		store,
		track,
		busy = false,
		loadEngine,
		onplayfrom,
		onstopplayback,
		onselecttrack,
		onask,
		onactivechange,
		onclose
	}: {
		id: string;
		store: ProjectStore;
		/** the editor's selected track */
		track: Track | undefined;
		/** true while the assistant is working on another request */
		busy?: boolean;
		loadEngine: () => Promise<AudioEngine>;
		onplayfrom: (beat: number) => Promise<void> | void;
		onstopplayback: () => void;
		onselecttrack?: (id: string) => void;
		onask: (prompt: string, context: string) => void;
		/** true while the mic is in use, so the editor can ignore its own shortcuts */
		onactivechange?: (active: boolean) => void;
		onclose: () => void;
	} = $props();

	type Phase = 'setup' | 'starting' | 'countin' | 'recording' | 'analysing' | 'result';
	interface Take {
		bpm: number;
		bpb: number;
		startBeat: number;
		lengthBeats: number;
		grid: number;
	}

	const BAR_CHOICES = [1, 2, 4, 8];
	const GRID_CHOICES = [
		{ value: 0.25, label: '1/16' },
		{ value: 0.5, label: '1/8' },
		{ value: 0, label: 'Off' }
	];
	const REGISTERS = [
		{ label: 'Bass', midi: 40 },
		{ label: 'Lead', midi: 67 },
		{ label: 'Pad', midi: 60 }
	];

	// setup
	let bars = $state(2);
	let startBar = $state(1);
	let grid = $state(0.25);
	let playAlong = $state(true);

	// recording
	let phase = $state<Phase>('setup');
	let countdown = $state(0);
	let beat = $state(0);
	let level = $state(0);
	let liveMidi = $state<number | null>(null);
	let error = $state<string | null>(null);
	let announcement = $state('');

	// result
	let take = $state.raw<Take | null>(null);
	let detected = $state.raw<Note[]>([]);
	let fitTarget = $state<number | null>(null);
	let octave = $state(0);
	let askText = $state('Turn this hummed melody into a bassline that fits the song');
	let listening = $state(false);

	let recorder: HumRecorder | null = null;
	let starting: HumRecorder | null = null;
	let playingAlong = false;
	let analysis: AbortController | null = null;
	let listenTimers: ReturnType<typeof setTimeout>[] = [];

	const song = $derived(store.song);
	const bpb = $derived(beatsPerBar(song));
	const active = $derived(phase === 'starting' || phase === 'countin' || phase === 'recording' || phase === 'analysing');
	const notes = $derived(transposeNotes(fitTarget === null ? detected : fitToRegister(detected, fitTarget), octave * 12));
	const noteText = $derived(notes.map((n) => midiToName(n.pitch)).join(' '));
	const levelPct = $derived(Math.round(Math.min(1, Math.max(0, (20 * Math.log10(Math.max(level, 1e-6)) + 60) / 54)) * 100));
	const progress = $derived.by(() => {
		if (!take) return { label: '', pct: 0 };
		const songBeat = take.startBeat + beat;
		return {
			label: `${Math.floor(songBeat / take.bpb) + 1}.${(songBeat % take.bpb) + 1}`,
			pct: Math.round(((beat + 1) / take.lengthBeats) * 100)
		};
	});
	/** Drum voices would play the notes as drum hits, so audition on a melodic track. */
	const auditionTrack = $derived(
		track && track.instrument.type !== 'drums' ? track : song.tracks.find((t) => t.instrument.type !== 'drums')
	);
	const insertBlocked = $derived(
		!track
			? 'Select a synth or sampler track first.'
			: track.instrument.type === 'drums'
				? `"${track.name}" is a drum track. Select a synth or sampler track, or add a new track.`
				: null
	);

	// tell the editor (it only stores a plain flag, no reactive state is written here)
	$effect(() => {
		onactivechange?.(active);
	});

	function announce(text: string) {
		announcement = text;
	}

	async function record() {
		if (active) return;
		error = null;
		stopListening();
		onstopplayback();
		const bar = Math.min(Math.max(1, Math.round(startBar) || 1), song.lengthBars);
		startBar = bar;
		const t: Take = { bpm: song.bpm, bpb, startBeat: (bar - 1) * bpb, lengthBeats: bars * bpb, grid };
		take = t;
		detected = [];
		countdown = t.bpb;
		beat = 0;
		level = 0;
		liveMidi = null;
		phase = 'starting';
		announce('Waiting for the microphone.');

		// Unlock song audio while we still have the click's user activation.
		if (playAlong) await loadEngine().then((e) => e.start()).catch(() => {});
		if (phase !== 'starting') return; // cancelled meanwhile

		const rec = new HumRecorder();
		recorder = starting = rec;
		try {
			await rec.start({
				bpm: t.bpm,
				beatsPerBar: t.bpb,
				countInBeats: t.bpb,
				lengthBeats: t.lengthBeats,
				onBeat: (b) => {
					if (rec !== recorder) return;
					if (b < 0) countdown = -b;
					else beat = b;
				},
				onLevel: (rms, midi) => {
					if (rec !== recorder) return;
					level = rms;
					liveMidi = midi;
				},
				onRecordingStart: () => {
					if (rec !== recorder) return;
					phase = 'recording';
					announce(`Recording ${bars} ${bars === 1 ? 'bar' : 'bars'}. Hum now.`);
					if (playAlong) {
						playingAlong = true;
						void onplayfrom(t.startBeat);
					}
				},
				onAutoStop: () => {
					if (rec === recorder) void finish();
				}
			});
		} catch (e) {
			starting = null;
			void rec.cancel();
			if (rec !== recorder) return;
			recorder = null;
			phase = 'setup';
			error = e instanceof MicUnavailableError ? e.message : `Could not start recording: ${describeError(e)}`;
			return;
		}
		starting = null;
		// cancelled while the permission prompt was open
		if (rec !== recorder) {
			void rec.cancel();
			return;
		}
		phase = 'countin';
		announce(`Count-in. Recording starts after ${t.bpb} beats.`);
	}

	function stopPlayAlong() {
		if (!playingAlong) return;
		playingAlong = false;
		onstopplayback();
	}

	/** Stop recording (button or auto-stop) and analyse what was captured. */
	async function finish() {
		const rec = recorder;
		const t = take;
		if (!rec || !t) return;
		if (phase !== 'recording') {
			// nothing captured yet: treat as cancel
			cancel();
			return;
		}
		recorder = null;
		stopPlayAlong();
		phase = 'analysing';
		announce('Recording stopped. Finding notes.');
		const controller = (analysis = new AbortController());
		try {
			const recording = await rec.stop();
			const { frames, beatZeroTime } = await analyseRecording(recording, controller.signal);
			if (controller.signal.aborted) return;
			const end = t.startBeat + t.lengthBeats;
			detected = framesToNotes(frames, { bpm: t.bpm, beatZeroTime, startBeat: t.startBeat, grid: t.grid, transpose: 0 })
				.filter((n) => n.start < end)
				.map((n) => ({ ...n, duration: Math.min(n.duration, end - n.start) }));
		} catch (e) {
			if (controller.signal.aborted) return;
			detected = [];
			error = `Could not analyse the recording: ${describeError(e)}`;
		} finally {
			if (analysis === controller) analysis = null;
		}
		fitTarget = null;
		octave = 0;
		phase = 'result';
		announce(
			detected.length
				? `Found ${detected.length} ${detected.length === 1 ? 'note' : 'notes'}: ${noteText}.`
				: 'No clear notes detected.'
		);
	}

	/** Abort recording or analysis without keeping anything. */
	function cancel() {
		const rec = recorder;
		recorder = null;
		// if start() is still waiting on the mic, record() cleans up when it resolves
		if (rec && rec !== starting) void rec.cancel();
		analysis?.abort();
		analysis = null;
		stopPlayAlong();
		if (active) {
			phase = 'setup';
			announce('Recording cancelled.');
		}
	}

	function discard() {
		cancel();
		stopListening();
		detected = [];
		take = null;
		error = null;
		phase = 'setup';
		announce('Hummed melody discarded.');
	}

	function close() {
		cancel();
		stopListening();
		onclose();
	}

	function stopListening() {
		listenTimers.forEach(clearTimeout);
		listenTimers = [];
		listening = false;
	}

	async function listen() {
		if (listening) {
			stopListening();
			return;
		}
		const target = auditionTrack;
		if (!target || !take || !notes.length) return;
		onstopplayback();
		const engine = await loadEngine();
		await engine.start();
		listening = true;
		const msPerBeat = 60_000 / song.bpm;
		const from = take.startBeat;
		for (const n of notes) {
			listenTimers.push(setTimeout(() => void engine.preview(target.id, n.pitch, n.velocity, (n.duration * msPerBeat) / 1000), (n.start - from) * msPerBeat));
		}
		const end = Math.max(...notes.map((n) => n.start + n.duration)) - from;
		listenTimers.push(setTimeout(stopListening, end * msPerBeat + 300));
	}

	function addToSelected() {
		if (!take || insertBlocked || !track || !notes.length) return;
		store.replaceNotesInRange(track.id, take.startBeat, take.startBeat + take.lengthBeats, notes);
		store.toast(`Added ${notes.length} hummed notes to ${track.name}`, 'success');
		announce(`Added ${notes.length} notes to ${track.name}.`);
	}

	function addNewTrack() {
		if (!take || !notes.length) return;
		const t = store.addTrack('lead');
		store.updateTrack(t.id, { name: 'Hummed melody' });
		store.replaceNotesInRange(t.id, take.startBeat, take.startBeat + take.lengthBeats, notes);
		onselecttrack?.(t.id);
		store.toast('Added a "Hummed melody" track', 'success');
		announce(`Created track Hummed melody with ${notes.length} notes.`);
	}

	function ask() {
		const prompt = askText.trim();
		if (!prompt || !take || !notes.length || busy) return;
		const context = `The user hummed this melody (format NOTE@startBeat+durationBeats, song beats, quantized, ${take.bpm} bpm): ${describeNotes(notes, midiToName)}. It may be slightly out of tune or rhythmically loose - interpret the intent.`;
		stopListening();
		onask(prompt, context);
	}

	function fit(midi: number) {
		fitTarget = midi;
		octave = 0;
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !active) return;
		e.preventDefault();
		cancel();
	}

	onDestroy(() => {
		cancel();
		stopListening();
		onactivechange?.(false);
	});

	// ---- preview geometry -------------------------------------------------
	const roll = $derived.by(() => {
		if (!take) return null;
		const pitches = notes.map((n) => n.pitch);
		let lo = pitches.length ? Math.min(...pitches) - 2 : 58;
		let hi = pitches.length ? Math.max(...pitches) + 2 : 70;
		if (hi - lo < 12) {
			const pad = (12 - (hi - lo)) / 2;
			lo -= Math.floor(pad);
			hi += Math.ceil(pad);
		}
		return { lo, hi, rows: hi - lo + 1, beats: take.lengthBeats, from: take.startBeat, bpb: take.bpb };
	});
</script>

<svelte:window {onkeydown} />

<section class="hum" {id} aria-labelledby="{id}-title" aria-busy={phase === 'analysing'}>
	<header>
		<h3 id="{id}-title">Hum a melody</h3>
		<button type="button" class="btn btn-ghost btn-sm" onclick={close} aria-label="Close hum panel">✕</button>
	</header>

	<p class="visually-hidden" role="status" aria-live="polite">{announcement}</p>

	{#if error}
		<p class="error-text msg-error" role="alert">{error}</p>
	{/if}

	{#if phase === 'setup'}
		<div class="setup">
			<label class="field">
				<span>Length</span>
				<select bind:value={bars}>
					{#each BAR_CHOICES as b (b)}
						<option value={b}>{b} {b === 1 ? 'bar' : 'bars'}</option>
					{/each}
				</select>
			</label>
			<label class="field">
				<span>Start bar</span>
				<input type="number" min="1" max={song.lengthBars} step="1" bind:value={startBar} />
			</label>
			<label class="field">
				<span>Quantize</span>
				<select bind:value={grid}>
					{#each GRID_CHOICES as g (g.value)}
						<option value={g.value}>{g.label}</option>
					{/each}
				</select>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={playAlong} />
				Play the song while I hum
			</label>
		</div>
		<p class="muted hint">1 bar count-in at {song.bpm} bpm. Hum on "doo" or "mm". Esc cancels.</p>
	{/if}

	{#if phase === 'setup' || active}
		<div class="rec-row">
			<button
				type="button"
				class={['rec', { on: phase === 'countin' || phase === 'recording' }]}
				disabled={phase === 'analysing'}
				aria-label={active ? 'Stop recording' : 'Start recording'}
				onclick={() => (active ? void finish() : void record())}
			>
				<span class="dot" aria-hidden="true"></span>
			</button>
			<div class="readout">
				{#if phase === 'setup'}
					<span class="muted">Press record, wait for the count-in, then hum.</span>
				{:else if phase === 'starting'}
					<span class="muted">Waiting for the microphone…</span>
				{:else if phase === 'countin'}
					<span class="countdown mono" aria-hidden="true">{countdown}</span>
					<span class="muted">Get ready…</span>
				{:else if phase === 'recording'}
					<div class="live">
						<span class="note mono" aria-label="Detected note">{liveMidi === null ? '-' : midiToName(liveMidi)}</span>
						<span class="pos mono" aria-label="Song position">{progress.label}</span>
					</div>
					<div class="meter" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={levelPct}>
						<i style:width="{levelPct}%"></i>
					</div>
					<div class="progress" aria-hidden="true"><i style:width="{progress.pct}%"></i></div>
				{:else if phase === 'analysing'}
					<span class="muted">Finding notes…</span>
				{/if}
			</div>
		</div>
	{/if}

	{#if phase === 'result' && take && roll}
		{#if detected.length === 0}
			<p class="empty">No clear notes detected - try humming louder and more steadily on 'doo' or 'mm'.</p>
			<div class="actions">
				<button type="button" class="btn btn-primary btn-sm" onclick={record}>Retry</button>
				<button type="button" class="btn btn-ghost btn-sm" onclick={discard}>Discard</button>
			</div>
		{:else}
			<svg
				class="roll"
				viewBox="0 0 {roll.beats} {roll.rows}"
				preserveAspectRatio="none"
				role="img"
				aria-label="Preview of {notes.length} notes: {noteText}"
			>
				{#each { length: roll.beats + 1 }, i (i)}
					<line
						x1={i}
						x2={i}
						y1="0"
						y2={roll.rows}
						class={{ bar: i % roll.bpb === 0 }}
						vector-effect="non-scaling-stroke"
					/>
				{/each}
				{#each keyedNotes(notes) as { key, note } (key)}
					<rect
						x={note.start - roll.from}
						y={roll.hi - note.pitch}
						width={Math.max(0.05, note.duration - 0.04)}
						height="0.9"
						rx="0.08"
						opacity={0.5 + note.velocity * 0.5}
					/>
				{/each}
			</svg>
			<p class="notes mono">{noteText}</p>

			<div class="shape">
				<div class="octave" role="group" aria-label="Octave">
					<button type="button" class="btn btn-sm" disabled={octave <= -2} onclick={() => octave--} aria-label="Octave down">−</button>
					<output class="mono" aria-live="polite">Oct {octave > 0 ? '+' : ''}{octave}</output>
					<button type="button" class="btn btn-sm" disabled={octave >= 2} onclick={() => octave++} aria-label="Octave up">+</button>
				</div>
				<div class="fit" role="group" aria-label="Fit to register">
					<span class="muted">Fit to</span>
					{#each REGISTERS as r (r.label)}
						<button type="button" class="btn btn-sm" aria-pressed={fitTarget === r.midi} onclick={() => fit(r.midi)}>{r.label}</button>
					{/each}
				</div>
			</div>

			<div class="actions">
				<button
					type="button"
					class="btn btn-sm"
					disabled={!auditionTrack}
					aria-pressed={listening}
					title={auditionTrack ? `Plays on ${auditionTrack.name}` : 'Add a synth or sampler track to listen'}
					onclick={listen}>{listening ? 'Stop' : 'Listen'}</button
				>
				<button
					type="button"
					class="btn btn-sm"
					disabled={!!insertBlocked}
					aria-describedby={insertBlocked ? `${id}-blocked` : undefined}
					onclick={addToSelected}>Add to {track && !insertBlocked ? track.name : 'selected track'}</button
				>
				<button type="button" class="btn btn-sm" onclick={addNewTrack}>New track</button>
			</div>
			{#if insertBlocked}
				<p id="{id}-blocked" class="muted small">{insertBlocked}</p>
			{/if}

			<form
				class="ask"
				onsubmit={(e) => {
					e.preventDefault();
					ask();
				}}
			>
				<label class="field">
					<span>Ask Claude</span>
					<input type="text" bind:value={askText} />
				</label>
				<button class="btn btn-primary btn-sm" disabled={busy || !askText.trim()}>{busy ? 'Working…' : 'Send'}</button>
			</form>

			<div class="actions">
				<button type="button" class="btn btn-ghost btn-sm" onclick={record}>Record again</button>
				<button type="button" class="btn btn-ghost btn-sm" onclick={discard}>Discard</button>
			</div>
		{/if}
	{/if}
</section>

<style>
	.hum {
		border-top: 1px solid var(--border);
		padding: 0.5rem 0.6rem 0.6rem;
		display: grid;
		gap: 0.5rem;
		max-height: 60%;
		overflow-y: auto;
		background: rgba(255, 43, 214, 0.03);
		box-shadow: inset 0 8px 14px -12px rgba(255, 43, 214, 0.5);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 0.75rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--magenta);
		text-shadow: 0 0 8px rgba(255, 43, 214, 0.5);
	}
	p {
		margin: 0;
		font-size: 0.85rem;
	}
	.hint,
	.small {
		font-size: 0.75rem;
	}
	.setup {
		display: grid;
		grid-template-columns: 1fr 1fr 1fr;
		gap: 0.4rem;
		align-items: end;
	}
	.setup .field > span {
		font-size: 0.7rem;
	}
	.setup select,
	.setup input[type='number'] {
		width: 100%;
		min-width: 0;
	}
	.check {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.85rem;
	}
	.check input {
		accent-color: var(--magenta);
	}
	.rec-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.rec {
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: 50%;
		border: 2px solid var(--magenta);
		background: rgba(255, 43, 214, 0.08);
		display: grid;
		place-items: center;
		cursor: pointer;
		box-shadow: var(--glow-magenta);
		transition: background 0.15s;
	}
	.rec:hover:not(:disabled) {
		background: rgba(255, 43, 214, 0.2);
	}
	.rec:disabled {
		opacity: 0.45;
		cursor: progress;
	}
	.dot {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--magenta);
		transition:
			border-radius 0.15s,
			width 0.15s,
			height 0.15s;
	}
	.rec.on .dot {
		width: 18px;
		height: 18px;
		border-radius: 3px;
		animation: rec-pulse 1s infinite ease-in-out;
	}
	@keyframes rec-pulse {
		50% {
			opacity: 0.55;
		}
	}
	.readout {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 0.3rem;
		font-size: 0.85rem;
	}
	.countdown {
		font-size: 2rem;
		line-height: 1;
		color: var(--amber);
		text-shadow: 0 0 12px rgba(255, 184, 0, 0.6);
	}
	.live {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	.note {
		font-size: 1.4rem;
		color: var(--cyan);
		text-shadow: 0 0 10px rgba(0, 240, 255, 0.6);
	}
	.pos {
		color: var(--muted);
	}
	.meter,
	.progress {
		height: 6px;
		border-radius: 3px;
		background: rgba(255, 255, 255, 0.06);
		overflow: hidden;
	}
	.meter i,
	.progress i {
		display: block;
		height: 100%;
	}
	.meter i {
		background: linear-gradient(90deg, var(--lime), var(--amber) 80%, var(--magenta));
		box-shadow: 0 0 8px rgba(182, 255, 0, 0.5);
		transition: width 0.05s linear;
	}
	.progress {
		height: 3px;
	}
	.progress i {
		background: var(--magenta);
	}
	.roll {
		width: 100%;
		height: 96px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: rgba(5, 6, 10, 0.6);
	}
	.roll line {
		stroke: rgba(0, 240, 255, 0.08);
		stroke-width: 1;
	}
	.roll line.bar {
		stroke: rgba(0, 240, 255, 0.3);
	}
	.roll rect {
		fill: var(--cyan);
		filter: drop-shadow(0 0 0.15px var(--cyan));
	}
	.notes {
		font-size: 0.8rem;
		color: var(--lime);
		overflow-wrap: anywhere;
	}
	.empty {
		color: var(--amber);
	}
	.shape,
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}
	.shape {
		justify-content: space-between;
	}
	.octave,
	.fit {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.8rem;
	}
	.octave output {
		min-width: 3.2em;
		text-align: center;
	}
	.fit [aria-pressed='true'] {
		border-color: var(--cyan);
		color: var(--cyan);
		box-shadow: var(--glow-cyan);
	}
	.ask {
		display: flex;
		align-items: end;
		gap: 0.4rem;
	}
	.ask .field {
		flex: 1;
		min-width: 0;
	}
	.ask .field > span {
		font-size: 0.7rem;
	}
	.ask input {
		width: 100%;
		font-size: 0.85rem;
	}
	.msg-error {
		font-size: 0.85rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.rec.on .dot {
			animation: none;
		}
		.meter i {
			transition: none;
		}
	}
</style>
