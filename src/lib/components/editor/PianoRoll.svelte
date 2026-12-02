<script lang="ts">
	import { untrack } from 'svelte';
	import { beatsPerBar, songLengthBeats, type Track } from '#lib/song/schema.ts';
	import { midiToName } from '#lib/song/music.ts';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';
	import { keyedNotes, velocityClass, withAlpha } from './util.ts';

	let {
		store,
		track,
		position,
		playing,
		onpreview
	}: {
		store: ProjectStore;
		track: Track;
		position: number;
		playing: boolean;
		onpreview: (pitch: number) => void;
	} = $props();

	const CW = 18; // px per 16th
	const RH = 14; // px per semitone
	const KEYS_W = 56;
	const STEP = 0.25;
	const BLACK = new Set([1, 3, 6, 8, 10]);

	let scroller: HTMLDivElement | undefined = $state();
	let snapId = $state('0.25');
	let focused = $state(false);
	/** Middle of the track's notes, or C4 when empty. */
	function centerPitch() {
		const ps = track.notes.map((n) => n.pitch);
		return ps.length ? Math.round((Math.min(...ps) + Math.max(...ps)) / 2) : 60;
	}

	// Keyboard cursor: writable, and resets whenever a different track is opened.
	let cursor = $derived.by(() => {
		void track.id;
		return untrack(() => ({ pitch: centerPitch(), beat: 0 }));
	});

	const song = $derived(store.song);
	const bpb = $derived(beatsPerBar(song));
	const totalBeats = $derived(songLengthBeats(song));
	const steps = $derived(Math.round(totalBeats / STEP));
	const snaps = $derived([
		{ id: '0.25', label: '1/16', beats: 0.25 },
		{ id: '0.5', label: '1/8', beats: 0.5 },
		{ id: '1', label: '1/4', beats: 1 },
		{ id: '2', label: '1/2', beats: 2 },
		{ id: 'bar', label: '1 bar', beats: bpb }
	]);
	const snap = $derived(snaps.find((s) => s.id === snapId)?.beats ?? 0.25);

	const pitchRange = $derived.by(() => {
		let low = 24; // C1
		let high = 96; // C7
		for (const n of track.notes) {
			if (n.pitch < low) low = n.pitch;
			if (n.pitch > high) high = n.pitch;
		}
		return { low, high };
	});
	const high = $derived(pitchRange.high);
	const rowCount = $derived(pitchRange.high - pitchRange.low + 1);
	const pitches = $derived(Array.from({ length: rowCount }, (_, i) => high - i));

	/** 12-row repeating background: black-key rows shaded, a brighter line under each C. */
	const rowPattern = $derived.by(() => {
		const stops: string[] = [];
		for (let i = 0; i < 12; i++) {
			const p = high - i;
			const pc = ((p % 12) + 12) % 12;
			const top = i * RH;
			const bottom = top + RH;
			const fill = BLACK.has(pc) ? 'rgba(0,0,0,0.38)' : 'rgba(255,255,255,0.025)';
			const line = pc === 0 ? 'rgba(0,240,255,0.28)' : 'rgba(255,255,255,0.05)';
			stops.push(`${fill} ${top}px ${bottom - 1}px`, `${line} ${bottom - 1}px ${bottom}px`);
		}
		return `linear-gradient(to bottom, ${stops.join(', ')})`;
	});

	const visibleNotes = $derived(track.notes.filter((n) => n.start < totalBeats));

	function noteAt(pitch: number, beat: number) {
		return store.findNoteAt(track.id, pitch, beat);
	}

	function toggleAt(pitch: number, beat: number) {
		if (pitch < 0 || pitch > 127 || beat < 0 || beat >= totalBeats) return;
		const i = noteAt(pitch, beat);
		if (i !== -1) {
			store.removeNoteAt(track.id, i);
			return;
		}
		const start = Math.floor(beat / snap + 1e-6) * snap;
		const duration = Math.min(snap, totalBeats - start);
		store.addNote(track.id, { pitch, start, duration, velocity: 0.8 });
		onpreview(pitch);
	}

	function onclick(e: MouseEvent & { currentTarget: HTMLDivElement }) {
		const rect = e.currentTarget.getBoundingClientRect();
		const beat = ((e.clientX - rect.left) / CW) * STEP;
		const pitch = high - Math.floor((e.clientY - rect.top) / RH);
		cursor = { pitch, beat: Math.floor(beat / snap + 1e-6) * snap };
		toggleAt(pitch, beat);
	}

	function onkeydown(e: KeyboardEvent) {
		let { pitch, beat } = cursor;
		switch (e.key) {
			case 'ArrowLeft':
				beat = Math.max(0, beat - snap);
				break;
			case 'ArrowRight':
				beat = Math.min(totalBeats - snap, beat + snap);
				break;
			case 'ArrowUp':
				pitch = Math.min(high, pitch + (e.shiftKey ? 12 : 1));
				break;
			case 'ArrowDown':
				pitch = Math.max(pitchRange.low, pitch - (e.shiftKey ? 12 : 1));
				break;
			case 'Enter':
				e.preventDefault();
				toggleAt(pitch, beat);
				return;
			default:
				return;
		}
		e.preventDefault();
		cursor = { pitch, beat: Math.max(0, beat) };
		scrollIntoView(cursor.pitch, cursor.beat);
	}

	function scrollIntoView(pitch: number, beat: number) {
		if (!scroller) return;
		const x = (beat / STEP) * CW;
		const y = (high - pitch) * RH;
		const vw = scroller.clientWidth - KEYS_W;
		const vh = scroller.clientHeight - 20;
		if (x < scroller.scrollLeft) scroller.scrollLeft = x;
		else if (x + CW > scroller.scrollLeft + vw) scroller.scrollLeft = x + CW - vw;
		if (y < scroller.scrollTop) scroller.scrollTop = y;
		else if (y + RH > scroller.scrollTop + vh) scroller.scrollTop = y + RH - vh;
	}

	// When a track is opened, scroll vertically to its notes (or C3-C5 when empty).
	$effect(() => {
		void track.id;
		const el = scroller;
		if (!el) return;
		untrack(() => {
			const notes = track.notes;
			const first = notes.length ? Math.min(...notes.map((n) => n.start)) : 0;
			el.scrollLeft = Math.max(0, (first / STEP) * CW - 40);
			el.scrollTop = Math.max(0, (high - centerPitch()) * RH - el.clientHeight / 2);
		});
	});

	// Keep the playhead in view while playing.
	$effect(() => {
		if (!playing || !scroller) return;
		const x = (position / STEP) * CW;
		const view = scroller.clientWidth - KEYS_W;
		if (x < scroller.scrollLeft || x > scroller.scrollLeft + view - 20) {
			scroller.scrollLeft = Math.max(0, x - 20);
		}
	});

	const bars = $derived(Array.from({ length: song.lengthBars }, (_, i) => i));
	const cursorLabel = $derived(
		`${midiToName(cursor.pitch)}, bar ${Math.floor(cursor.beat / bpb) + 1}, beat ${Math.floor(cursor.beat % bpb) + 1}${noteAt(cursor.pitch, cursor.beat) !== -1 ? ', note' : ', empty'}`
	);
</script>

<div class="pianoroll" style:--track-color={track.color} style:--track-glow={withAlpha(track.color, 0.55)}>
	<div class="toolbar">
		<label class="snap">
			<span>Note length</span>
			<select bind:value={snapId}>
				{#each snaps as s (s.id)}
					<option value={s.id}>{s.label}</option>
				{/each}
			</select>
		</label>
		<span class="muted hint">Click to add · click a note to delete · Arrow keys + Enter when focused</span>
	</div>

	<div class="scroller" bind:this={scroller}>
		<div
			class="inner"
			style:--cw="{CW}px"
			style:--rh="{RH}px"
			style:--keys-w="{KEYS_W}px"
			style:--beat-w="{CW * 4}px"
			style:--bar-w="{(CW * bpb) / STEP}px"
			style:width="{KEYS_W + steps * CW}px"
		>
			<div class="corner"></div>
			<div class="ruler" aria-hidden="true">
				{#each bars as b (b)}
					<span style:left="{(b * bpb * CW) / STEP}px">{b + 1}</span>
				{/each}
			</div>

			<div class="keys" aria-label="Keyboard" role="group">
				{#each pitches as p (p)}
					{@const pc = ((p % 12) + 12) % 12}
					<button
						class={['key', { black: BLACK.has(pc), c: pc === 0 }]}
						tabindex="-1"
						aria-label="Preview {midiToName(p)}"
						onclick={() => onpreview(p)}
					>
						{#if pc === 0}{midiToName(p)}{/if}
					</button>
				{/each}
			</div>

			<!-- A custom keyboard widget (arrows + Enter), so role="application" is intended; one element handles all clicks instead of 1000s of cells -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div
				class="cells"
				role="application"
				aria-label="Piano roll for {track.name}"
				aria-roledescription="piano roll"
				tabindex="0"
				style:height="{rowCount * RH}px"
				style:--row-pattern={rowPattern}
				{onclick}
				{onkeydown}
				onfocus={() => (focused = true)}
				onblur={() => (focused = false)}
			>
				{#each keyedNotes(visibleNotes) as { key, note: n } (key)}
					<div
						class="note {velocityClass(n.velocity)}"
						style:left="{(n.start / STEP) * CW}px"
						style:width="{Math.max(4, (n.duration / STEP) * CW - 1)}px"
						style:top="{(high - n.pitch) * RH}px"
					></div>
				{/each}
				{#if focused}
					<div
						class="cursor"
						style:left="{(cursor.beat / STEP) * CW}px"
						style:width="{(snap / STEP) * CW}px"
						style:top="{(high - cursor.pitch) * RH}px"
					></div>
				{/if}
				{#if playing || position > 0}
					<div class="playhead" style:transform="translateX({(position / STEP) * CW}px)"></div>
				{/if}
			</div>
		</div>
	</div>
	<p class="visually-hidden" aria-live="polite">{focused ? cursorLabel : ''}</p>
</div>

<style>
	.pianoroll {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 1rem;
		padding: 0.35rem 0.5rem;
		font-size: 0.85rem;
	}
	.snap {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.snap span {
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--muted);
	}
	.snap select {
		padding: 0.1em 0.4em;
	}
	.scroller {
		flex: 1;
		min-height: 0;
		overflow: auto;
		border-top: 1px solid var(--border);
	}
	.inner {
		position: relative;
		display: grid;
		grid-template-columns: var(--keys-w) 1fr;
		grid-template-rows: 20px auto;
	}
	.corner {
		position: sticky;
		top: 0;
		left: 0;
		z-index: 4;
		background: var(--panel-solid);
		border-bottom: 1px solid var(--border);
	}
	.ruler {
		position: sticky;
		top: 0;
		z-index: 3;
		height: 20px;
		background: var(--panel-solid);
		border-bottom: 1px solid var(--border);
	}
	.ruler span {
		position: absolute;
		top: 2px;
		padding-left: 4px;
		border-left: 1px solid var(--border-strong);
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--muted);
		line-height: 16px;
	}
	.keys {
		position: sticky;
		left: 0;
		z-index: 2;
		display: flex;
		flex-direction: column;
		background: var(--panel-solid);
		border-right: 1px solid var(--border);
	}
	.key {
		height: var(--rh);
		flex: none;
		padding: 0 4px 0 0;
		border: none;
		border-bottom: 1px solid rgba(0, 0, 0, 0.5);
		background: #c9d3e6;
		color: #05060a;
		font-family: var(--font-mono);
		font-size: 9px;
		line-height: var(--rh);
		text-align: right;
		cursor: pointer;
	}
	.key.black {
		background: #151a26;
		margin-right: 18px;
	}
	.key.c {
		font-weight: 600;
	}
	.key:hover {
		background: var(--track-color);
	}
	.cells {
		position: relative;
		cursor: crosshair;
		background-color: #070910;
		background-image:
			linear-gradient(to right, rgba(0, 240, 255, 0.4) 0 1px, transparent 1px),
			linear-gradient(to right, rgba(255, 255, 255, 0.1) 0 1px, transparent 1px),
			linear-gradient(to right, rgba(255, 255, 255, 0.035) 0 1px, transparent 1px),
			var(--row-pattern);
		background-size:
			var(--bar-w) 100%,
			var(--beat-w) 100%,
			var(--cw) 100%,
			100% calc(var(--rh) * 12);
	}
	.cells:focus-visible {
		outline-offset: -2px;
	}
	.note {
		position: absolute;
		height: calc(var(--rh) - 2px);
		margin-top: 1px;
		border-radius: 3px;
		background: var(--track-color);
		box-shadow: 0 0 8px var(--track-glow);
		border: 1px solid rgba(255, 255, 255, 0.35);
		pointer-events: none;
	}
	.note.accent {
		box-shadow:
			0 0 3px #fff,
			0 0 12px var(--track-color);
	}
	.note.ghost {
		opacity: 0.45;
		box-shadow: none;
	}
	.cursor {
		position: absolute;
		height: var(--rh);
		border: 2px solid var(--cyan);
		border-radius: 3px;
		pointer-events: none;
		box-shadow: 0 0 8px rgba(0, 240, 255, 0.7);
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		width: 2px;
		background: var(--magenta);
		box-shadow:
			0 0 6px var(--magenta),
			0 0 14px rgba(255, 43, 214, 0.6);
		pointer-events: none;
		will-change: transform;
	}
</style>
