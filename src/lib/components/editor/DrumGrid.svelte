<script lang="ts">
	import { beatsPerBar, songLengthBeats, type Track } from '#lib/song/schema.ts';
	import { DEFAULT_DRUM_ROWS, DRUM_PITCH_NAMES, midiToName } from '#lib/song/music.ts';
	import type { ProjectStore, Sample } from '#lib/client/project.svelte.ts';
	import { keyedNotes, velocityClass, withAlpha } from './util.ts';

	let {
		store,
		track,
		samples,
		position,
		playing,
		onpreview
	}: {
		store: ProjectStore;
		track: Track;
		samples: Sample[];
		position: number;
		playing: boolean;
		onpreview: (pitch: number) => void;
	} = $props();

	const CW = 22; // px per 16th step
	const CH = 26; // px per lane
	const LABEL_W = 104;
	const STEP = 0.25; // beats per step

	let scroller: HTMLDivElement | undefined = $state();
	let extraLanes = $state<number[]>([]);
	let cursor = $state({ row: 0, step: 0 });
	let focused = $state(false);

	const song = $derived(store.song);
	const bpb = $derived(beatsPerBar(song));
	const totalBeats = $derived(songLengthBeats(song));
	const steps = $derived(Math.round(totalBeats / STEP));
	const stepsPerBar = $derived(Math.round(bpb / STEP));

	const rows = $derived.by(() => {
		const list = [...DEFAULT_DRUM_ROWS];
		const extra = new Set<number>(extraLanes);
		for (const n of track.notes) extra.add(n.pitch);
		for (const p of [...extra].sort((a, b) => a - b)) if (!list.includes(p)) list.push(p);
		return list;
	});
	const rowIndex = $derived(new Map(rows.map((p, i) => [p, i])));
	const addable = $derived(
		Object.keys(DRUM_PITCH_NAMES)
			.map(Number)
			.filter((p) => !rows.includes(p))
	);
	const kit = $derived(track.instrument.type === 'drums' ? track.instrument.kit : {});
	const sampleName = (id: string) => samples.find((s) => s.id === id)?.name ?? 'missing sample';
	const laneName = (p: number) => DRUM_PITCH_NAMES[p] ?? midiToName(p);

	const visibleNotes = $derived(
		track.notes.filter((n) => n.start < totalBeats && rowIndex.has(n.pitch))
	);

	const cursorNote = $derived(
		visibleNotes.find(
			(n) => n.pitch === rows[cursor.row] && n.start >= cursor.step * STEP - 1e-6 && n.start < (cursor.step + 1) * STEP - 1e-6
		)
	);

	function toggle(row: number, step: number, accent: boolean) {
		const pitch = rows[row];
		if (pitch === undefined || step < 0 || step >= steps) return;
		const existed = store.findNoteStarting(track.id, pitch, step * STEP, (step + 1) * STEP) !== -1;
		store.toggleStep(track.id, pitch, step * STEP, STEP, accent);
		if (!existed) onpreview(pitch);
	}

	function onclick(e: MouseEvent & { currentTarget: HTMLDivElement }) {
		const rect = e.currentTarget.getBoundingClientRect();
		const step = Math.floor((e.clientX - rect.left) / CW);
		const row = Math.floor((e.clientY - rect.top) / CH);
		cursor = { row, step };
		toggle(row, step, e.shiftKey);
	}

	function onkeydown(e: KeyboardEvent) {
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [0, -1],
			ArrowRight: [0, 1],
			ArrowUp: [-1, 0],
			ArrowDown: [1, 0]
		};
		if (e.key in moves) {
			e.preventDefault();
			const [dr, ds] = moves[e.key];
			const mult = e.shiftKey && ds ? 4 : 1;
			cursor = {
				row: Math.max(0, Math.min(rows.length - 1, cursor.row + dr)),
				step: Math.max(0, Math.min(steps - 1, cursor.step + ds * mult))
			};
			scrollToStep(cursor.step);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			toggle(cursor.row, cursor.step, e.shiftKey);
		}
	}

	function scrollToStep(step: number) {
		if (!scroller) return;
		const x = step * CW;
		const view = scroller.clientWidth - LABEL_W;
		if (x < scroller.scrollLeft) scroller.scrollLeft = x;
		else if (x + CW > scroller.scrollLeft + view) scroller.scrollLeft = x + CW - view;
	}

	// Keep the playhead in view while playing.
	$effect(() => {
		if (!playing || !scroller) return;
		const x = (position / STEP) * CW;
		const view = scroller.clientWidth - LABEL_W;
		if (x < scroller.scrollLeft || x > scroller.scrollLeft + view - 20) {
			scroller.scrollLeft = Math.max(0, x - 20);
		}
	});

	const bars = $derived(Array.from({ length: song.lengthBars }, (_, i) => i));
	const cursorLabel = $derived(
		`${laneName(rows[cursor.row] ?? 0)}, bar ${Math.floor(cursor.step / stepsPerBar) + 1}, beat ${Math.floor((cursor.step % stepsPerBar) / 4) + 1}, step ${(cursor.step % 4) + 1}${cursorNote ? (cursorNote.velocity >= 0.95 ? ', accent' : ', on') : ', off'}`
	);
</script>

<div class="drumgrid" style:--track-color={track.color} style:--track-glow={withAlpha(track.color, 0.55)}>
	<div class="toolbar">
		<span class="muted hint">Click a step to toggle · Shift-click for accent · Arrow keys + Enter when the grid is focused</span>
		{#if addable.length}
			<label class="add-lane">
				<span class="visually-hidden">Add drum lane</span>
				<select
					value=""
					onchange={(e) => {
						const v = Number(e.currentTarget.value);
						if (v) extraLanes.push(v);
						e.currentTarget.value = '';
					}}
				>
					<option value="" disabled>+ Lane</option>
					{#each addable as p (p)}
						<option value={p}>{laneName(p)}</option>
					{/each}
				</select>
			</label>
		{/if}
	</div>

	<div class="scroller" bind:this={scroller}>
		<div
			class="inner"
			style:--cw="{CW}px"
			style:--ch="{CH}px"
			style:--label-w="{LABEL_W}px"
			style:--beat-w="{CW * 4}px"
			style:--bar-w="{CW * stepsPerBar}px"
			style:width="{LABEL_W + steps * CW}px"
		>
			<div class="corner"></div>
			<div class="ruler" aria-hidden="true">
				{#each bars as b (b)}
					<span style:left="{b * stepsPerBar * CW}px">{b + 1}</span>
				{/each}
			</div>

			<div class="labels">
				{#each rows as pitch (pitch)}
					<button
						class="lane"
						style:height="{CH}px"
						title={kit[String(pitch)] ? `Sample: ${sampleName(kit[String(pitch)])}` : 'Built-in sound'}
						aria-label="Preview {laneName(pitch)}"
						onclick={() => onpreview(pitch)}
					>
						<span class="lane-name">{laneName(pitch)}</span>
						{#if kit[String(pitch)]}<span class="has-sample" aria-hidden="true"></span>{/if}
					</button>
				{/each}
			</div>

			<!-- A custom keyboard widget (arrows + Enter), so role="application" is intended; one element handles all clicks instead of 1000s of cells -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div
				class="cells"
				role="application"
				aria-label="Drum step grid for {track.name}"
				aria-roledescription="step sequencer"
				tabindex="0"
				style:height="{rows.length * CH}px"
				{onclick}
				{onkeydown}
				onfocus={() => (focused = true)}
				onblur={() => (focused = false)}
			>
				{#each keyedNotes(visibleNotes) as { key, note: n } (key)}
					<div
						class="note {velocityClass(n.velocity)}"
						style:left="{(n.start / STEP) * CW}px"
						style:top="{(rowIndex.get(n.pitch) ?? 0) * CH}px"
						style:--v={n.velocity}
					></div>
				{/each}
				{#if focused}
					<div class="cursor" style:left="{cursor.step * CW}px" style:top="{cursor.row * CH}px"></div>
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
	.drumgrid {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.35rem 0.5rem;
		font-size: 0.85rem;
	}
	.add-lane select {
		padding: 0.1em 0.4em;
		font-size: 0.85rem;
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
		grid-template-columns: var(--label-w) 1fr;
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
	.labels {
		position: sticky;
		left: 0;
		z-index: 2;
		background: var(--panel-solid);
		border-right: 1px solid var(--border);
	}
	.lane {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0 0.5rem;
		background: none;
		border: none;
		border-bottom: 1px solid rgba(0, 240, 255, 0.06);
		color: var(--text);
		font: inherit;
		font-size: 0.85rem;
		text-transform: capitalize;
		text-align: left;
		cursor: pointer;
	}
	.lane:hover {
		color: var(--track-color);
		background: rgba(255, 255, 255, 0.03);
	}
	.lane-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.has-sample {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--lime);
		box-shadow: 0 0 6px var(--lime);
	}
	.cells {
		position: relative;
		cursor: pointer;
		--gap: #070910;
		background-color: #070910;
		background-image:
			linear-gradient(to right, rgba(0, 240, 255, 0.45) 0 1px, transparent 1px),
			linear-gradient(to right, var(--gap) 0 3px, transparent 3px),
			linear-gradient(to bottom, var(--gap) 0 4px, transparent 4px),
			linear-gradient(to right, rgba(255, 255, 255, 0.04) 0 var(--beat-w), transparent var(--beat-w)),
			linear-gradient(rgba(127, 138, 163, 0.1), rgba(127, 138, 163, 0.1));
		background-size:
			var(--bar-w) 100%,
			var(--cw) 100%,
			100% var(--ch),
			calc(var(--beat-w) * 2) 100%,
			auto;
	}
	.cells:focus-visible {
		outline-offset: -2px;
	}
	.note {
		position: absolute;
		margin: 4px 0 0 3px;
		width: calc(var(--cw) - 3px);
		height: calc(var(--ch) - 4px);
		border-radius: 3px;
		background: var(--track-color);
		box-shadow: 0 0 8px var(--track-glow);
		pointer-events: none;
	}
	.note.accent {
		background: linear-gradient(#fff 0 25%, var(--track-color) 60%);
		box-shadow:
			0 0 4px #fff,
			0 0 14px var(--track-color);
	}
	.note.ghost {
		opacity: 0.4;
		box-shadow: none;
	}
	.cursor {
		position: absolute;
		margin: 2px 0 0 1px;
		width: calc(var(--cw) + 1px);
		height: var(--ch);
		border: 2px solid var(--cyan);
		border-radius: 4px;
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
