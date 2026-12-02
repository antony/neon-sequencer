<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { Song } from '#lib/song/schema.ts';
	import type { AudioEngine } from '#lib/audio/engine.ts';
	import { ProjectStore, type Sample } from '#lib/client/project.svelte.ts';
	import Transport from './Transport.svelte';
	import TrackList from './TrackList.svelte';
	import Overview from './Overview.svelte';
	import DrumGrid from './DrumGrid.svelte';
	import PianoRoll from './PianoRoll.svelte';
	import AssistantPanel from './AssistantPanel.svelte';
	import SamplesPanel from './SamplesPanel.svelte';
	import Toasts from './Toasts.svelte';
	import { isTypingTarget } from './util.ts';

	let {
		project,
		samples: initialSamples
	}: {
		project: { id: string; title: string; version: number; song: Song };
		samples: Sample[];
	} = $props();

	// The page remounts this component per project ({#key}), so reading the initial props once is intended.
	const store = untrack(() => new ProjectStore(project.id, project.song, project.version));
	let samples = $state<Sample[]>(untrack(() => initialSamples));
	let selectedId = $state<string | undefined>(untrack(() => project.song.tracks[0]?.id));
	let tab = $state<'assistant' | 'samples'>('assistant');

	let engine = $state.raw<AudioEngine | null>(null);
	let enginePromise: Promise<AudioEngine> | null = null;
	let destroyed = false;
	let playing = $state(false);
	let position = $state(0);
	let pendingSeek: number | null = null;
	/** a hum recording owns the transport while it runs */
	let humActive = false;

	const selected = $derived(store.song.tracks.find((t) => t.id === selectedId) ?? store.song.tracks[0]);

	/** Tone.js is browser-only, so the engine is imported lazily on the client. */
	function loadEngine(): Promise<AudioEngine> {
		enginePromise ??= import('#lib/audio/engine.ts').then(({ AudioEngine }) => {
			const e = new AudioEngine();
			e.update($state.snapshot(store.song));
			if (destroyed) e.dispose();
			else engine = e;
			return e;
		});
		return enginePromise;
	}

	onMount(() => {
		const disconnect = store.connect();
		void loadEngine();
		const onHide = () => {
			if (document.visibilityState === 'hidden') void store.flush();
		};
		document.addEventListener('visibilitychange', onHide);
		return () => {
			destroyed = true;
			disconnect();
			document.removeEventListener('visibilitychange', onHide);
			void store.flush();
			engine?.dispose();
		};
	});

	// Push song changes to the audio engine, at most every ~50ms (slider drags fire a lot).
	let updateTimer: ReturnType<typeof setTimeout> | undefined;
	let lastUpdate = 0;
	let latest: Song | undefined;
	$effect(() => {
		const e = engine;
		if (!e) return;
		latest = $state.snapshot(store.song);
		if (updateTimer) return;
		const wait = Math.max(0, 50 - (performance.now() - lastUpdate));
		updateTimer = setTimeout(() => {
			updateTimer = undefined;
			lastUpdate = performance.now();
			if (latest && !destroyed) e.update(latest);
		}, wait);
	});

	// Animate the playhead while playing.
	$effect(() => {
		const e = engine;
		if (!playing || !e) return;
		let raf = requestAnimationFrame(function frame() {
			position = e.positionBeats;
			raf = requestAnimationFrame(frame);
		});
		return () => cancelAnimationFrame(raf);
	});

	async function play() {
		const e = await loadEngine();
		try {
			await e.play(pendingSeek ?? undefined);
			pendingSeek = null;
			playing = true;
		} catch (err) {
			store.toast(`Audio could not start: ${err instanceof Error ? err.message : String(err)}`, 'error');
		}
	}

	function pause() {
		engine?.pause();
		playing = false;
		if (engine) position = engine.positionBeats;
	}

	function stop() {
		engine?.stop();
		playing = false;
		position = 0;
		pendingSeek = null;
	}

	/** Start playback from a given beat (used to play the song along with a hum recording). */
	async function playFrom(beat: number) {
		pendingSeek = beat;
		position = beat;
		await play();
	}

	function seek(beat: number) {
		position = beat;
		if (playing && engine) void engine.play(beat);
		else pendingSeek = beat;
	}

	async function previewNote(pitch: number) {
		if (!selected) return;
		const e = await loadEngine();
		void e.preview(selected.id, pitch);
	}

	async function previewSample(id: string) {
		const e = await loadEngine();
		try {
			await e.previewSample(id);
		} catch {
			store.toast('Could not play that sample', 'error');
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		if (isTypingTarget(e.target) || humActive) return;
		e.preventDefault();
		if (playing) pause();
		else void play();
	}

	/** Arrow-key navigation between tabs (WAI-ARIA tabs pattern). */
	function switchTab(e: KeyboardEvent, key: string, to: 'assistant' | 'samples') {
		if (e.key !== key) return;
		e.preventDefault();
		tab = to;
		document.getElementById(`tab-${to}`)?.focus();
	}

	function onbeforeunload(e: BeforeUnloadEvent) {
		if (store.dirty || store.saving) {
			void store.flush();
			e.preventDefault();
		}
	}
</script>

<svelte:window {onkeydown} {onbeforeunload} />

<div class="editor">
	<div class="transport-area">
		<Transport {store} {playing} {position} onplay={play} onpause={pause} onstop={stop} />
	</div>

	<aside class="tracks-area panel" aria-label="Tracks">
		<TrackList {store} {samples} selectedId={selected?.id} onselect={(id) => (selectedId = id)} />
	</aside>

	<section class="main-area panel" aria-label="Editor">
		<Overview {store} {position} selectedId={selected?.id} onseek={seek} />
		<div class="grid-area">
			{#if selected}
				<h2 class="visually-hidden">Editing {selected.name}</h2>
				{#if selected.instrument.type === 'drums'}
					<DrumGrid {store} track={selected} {samples} {position} {playing} onpreview={previewNote} />
				{:else}
					<PianoRoll {store} track={selected} {position} {playing} onpreview={previewNote} />
				{/if}
			{:else}
				<div class="empty">
					<p>This song has no tracks yet.</p>
					<p class="muted">Add a track on the left, or ask the assistant for a groove.</p>
				</div>
			{/if}
		</div>
	</section>

	<aside class="side-area panel" aria-label="Assistant and samples">
		<div class="tabs" role="tablist" aria-label="Side panel">
			<button
				role="tab"
				id="tab-assistant"
				aria-controls="panel-assistant"
				aria-selected={tab === 'assistant'}
				tabindex={tab === 'assistant' ? 0 : -1}
				onclick={() => (tab = 'assistant')}
				onkeydown={(e) => switchTab(e, 'ArrowRight', 'samples')}>Assistant</button
			>
			<button
				role="tab"
				id="tab-samples"
				aria-controls="panel-samples"
				aria-selected={tab === 'samples'}
				tabindex={tab === 'samples' ? 0 : -1}
				onclick={() => (tab = 'samples')}
				onkeydown={(e) => switchTab(e, 'ArrowLeft', 'assistant')}>Samples <span class="count mono">{samples.length}</span></button
			>
		</div>
		<!-- both panels stay mounted so the chat and upload progress survive tab switches -->
		<div class="tabpanel" id="panel-assistant" role="tabpanel" aria-labelledby="tab-assistant" hidden={tab !== 'assistant'}>
			<AssistantPanel
				{store}
				track={selected}
				{loadEngine}
				onplayfrom={playFrom}
				onstopplayback={stop}
				onselecttrack={(id) => (selectedId = id)}
				onhumactive={(active) => (humActive = active)}
			/>
		</div>
		<div class="tabpanel" id="panel-samples" role="tabpanel" aria-labelledby="tab-samples" hidden={tab !== 'samples'}>
			<SamplesPanel
				{store}
				bind:samples
				track={selected}
				onpreview={previewSample}
				onselect={(id) => (selectedId = id)}
			/>
		</div>
	</aside>

	<Toasts {store} />
</div>

<style>
	.editor {
		height: calc(100dvh - var(--topbar-h));
		display: grid;
		grid-template-columns: 290px minmax(0, 1fr) 340px;
		grid-template-rows: auto minmax(0, 1fr);
		grid-template-areas:
			'transport transport transport'
			'tracks main side';
		gap: 0.5rem;
		padding: 0.5rem;
	}
	.transport-area {
		grid-area: transport;
	}
	.tracks-area {
		grid-area: tracks;
		padding: 0.6rem;
		min-height: 0;
		overflow: hidden;
	}
	.main-area {
		grid-area: main;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.grid-area {
		flex: 1;
		min-height: 0;
	}
	.side-area {
		grid-area: side;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.empty {
		height: 100%;
		display: grid;
		place-content: center;
		text-align: center;
		padding: 2rem;
	}
	.empty p {
		margin: 0.2rem 0;
	}
	.tabs {
		display: flex;
		border-bottom: 1px solid var(--border);
	}
	.tabs button {
		flex: 1;
		padding: 0.6rem;
		background: none;
		border: none;
		border-bottom: 2px solid transparent;
		color: var(--muted);
		font: inherit;
		font-family: var(--font-display);
		font-size: 0.75rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		cursor: pointer;
	}
	.tabs button:hover {
		color: var(--text);
	}
	.tabs button[aria-selected='true'] {
		color: var(--cyan);
		border-bottom-color: var(--cyan);
		text-shadow: 0 0 8px rgba(0, 240, 255, 0.6);
		box-shadow: inset 0 -8px 12px -10px rgba(0, 240, 255, 0.6);
	}
	.count {
		font-size: 0.7rem;
		opacity: 0.7;
	}
	.tabpanel {
		flex: 1;
		min-height: 0;
	}
	.tabpanel[hidden] {
		display: none;
	}

	@media (max-width: 1200px) {
		.editor {
			grid-template-columns: 260px minmax(0, 1fr) 300px;
		}
	}

	/* Narrow screens: stack the panels and let the page scroll vertically. */
	@media (max-width: 960px) {
		.editor {
			height: auto;
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto;
			grid-template-areas:
				'transport'
				'main'
				'tracks'
				'side';
		}
		.main-area {
			height: 70dvh;
		}
		.tracks-area {
			max-height: 60dvh;
		}
		.side-area {
			height: 70dvh;
		}
	}
</style>
