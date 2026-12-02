<script lang="ts">
	import { beatsPerBar, songLengthBeats } from '#lib/song/schema.ts';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';

	let {
		store,
		position,
		selectedId,
		onseek
	}: {
		store: ProjectStore;
		position: number;
		selectedId: string | undefined;
		onseek: (beat: number) => void;
	} = $props();

	const song = $derived(store.song);
	const bpb = $derived(beatsPerBar(song));
	const total = $derived(songLengthBeats(song));
	const rows = $derived(Math.max(1, song.tracks.length));
	const anySolo = $derived(song.tracks.some((t) => t.solo));

	/** One compact path per track: each note is a small rectangle within the track's row. */
	const lanes = $derived(
		song.tracks.map((t, row) => {
			let lo = Infinity;
			let hi = -Infinity;
			for (const n of t.notes) {
				if (n.pitch < lo) lo = n.pitch;
				if (n.pitch > hi) hi = n.pitch;
			}
			const span = Math.max(1, hi - lo);
			const markH = 0.16;
			let d = '';
			for (const n of t.notes) {
				if (n.start >= total) continue;
				const x = n.start;
				const w = Math.max(0.12, Math.min(n.duration, total - n.start));
				const rel = hi === lo ? 0.5 : (n.pitch - lo) / span;
				const y = row + 0.12 + (1 - rel) * (0.76 - markH);
				d += `M${x.toFixed(3)} ${y.toFixed(3)}h${w.toFixed(3)}v${markH}h${(-w).toFixed(3)}z`;
			}
			return { id: t.id, color: t.color, d, dim: t.mute || (anySolo && !t.solo), row };
		})
	);

	const barLabels = $derived.by(() => {
		const every = song.lengthBars <= 16 ? 1 : song.lengthBars <= 64 ? 4 : song.lengthBars <= 128 ? 8 : 16;
		const out: number[] = [];
		for (let b = 0; b < song.lengthBars; b += every) out.push(b);
		return out;
	});

	function seekFromPointer(e: MouseEvent & { currentTarget: HTMLElement }) {
		const rect = e.currentTarget.getBoundingClientRect();
		const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
		// snap to the nearest beat
		onseek(Math.min(total - 1e-3, Math.floor(frac * total)));
	}

	function onkeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? bpb * 4 : bpb;
		let next: number | undefined;
		if (e.key === 'ArrowRight') next = Math.floor(position / bpb) * bpb + step;
		else if (e.key === 'ArrowLeft') next = Math.ceil(position / bpb) * bpb - step;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = total - bpb;
		if (next === undefined) return;
		e.preventDefault();
		onseek(Math.max(0, Math.min(total - bpb, next)));
	}

	const bar = $derived(Math.floor(position / bpb) + 1);
</script>

<div class="overview">
	<div class="labels" aria-hidden="true">
		{#each barLabels as b (b)}
			<span style:left="{((b * bpb) / total) * 100}%">{b + 1}</span>
		{/each}
	</div>
	<div
		class="strip"
		role="slider"
		tabindex="0"
		aria-label="Song overview. Click or use arrow keys to move the playhead"
		aria-valuemin={1}
		aria-valuemax={song.lengthBars}
		aria-valuenow={bar}
		aria-valuetext="Bar {bar} of {song.lengthBars}"
		style:--bar-pct="{(bpb / total) * 100}%"
		style:height="{Math.min(96, Math.max(28, rows * 10))}px"
		onclick={seekFromPointer}
		{onkeydown}
	>
		<svg viewBox="0 0 {total} {rows}" preserveAspectRatio="none" aria-hidden="true">
			{#each lanes as lane (lane.id)}
				{#if lane.id === selectedId}
					<rect x="0" y={lane.row} width={total} height="1" class="sel-row" />
				{/if}
				<path d={lane.d} fill={lane.color} class={{ dim: lane.dim }} />
			{/each}
		</svg>
		<div class="playhead" style:left="{(position / total) * 100}%"></div>
	</div>
</div>

<style>
	.overview {
		padding: 0.3rem 0.5rem 0.5rem;
	}
	.labels {
		position: relative;
		height: 14px;
		margin-bottom: 2px;
	}
	.labels span {
		position: absolute;
		top: 0;
		font-family: var(--font-mono);
		font-size: 0.65rem;
		color: var(--muted);
		transform: translateX(2px);
	}
	.strip {
		position: relative;
		border: 1px solid var(--border);
		border-radius: 4px;
		background-color: rgba(5, 6, 10, 0.7);
		background-image: linear-gradient(to right, rgba(0, 240, 255, 0.16) 0 1px, transparent 1px);
		background-size: var(--bar-pct) 100%;
		cursor: pointer;
		overflow: hidden;
	}
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	path {
		filter: drop-shadow(0 0 1.5px currentColor);
		opacity: 0.95;
	}
	path.dim {
		opacity: 0.25;
	}
	.sel-row {
		fill: rgba(0, 240, 255, 0.07);
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--magenta);
		box-shadow: 0 0 8px var(--magenta);
		pointer-events: none;
	}
</style>
