<script lang="ts">
	import type { NewTrackKind, ProjectStore, Sample } from '#lib/client/project.svelte.ts';
	import TrackItem from './TrackItem.svelte';

	let {
		store,
		samples,
		selectedId,
		onselect
	}: {
		store: ProjectStore;
		samples: Sample[];
		selectedId: string | undefined;
		onselect: (id: string) => void;
	} = $props();

	const kinds: { kind: NewTrackKind; label: string }[] = [
		{ kind: 'drums', label: 'Drums' },
		{ kind: 'bass', label: 'Bass' },
		{ kind: 'lead', label: 'Lead' },
		{ kind: 'pad', label: 'Pad' },
		{ kind: 'sampler', label: 'Sampler' }
	];

	function add(kind: NewTrackKind) {
		const track = store.addTrack(kind, kind === 'sampler' ? samples[0]?.id : undefined);
		onselect(track.id);
	}
</script>

<div class="tracklist">
	<h2 class="heading">Tracks <span class="count mono">{store.song.tracks.length}</span></h2>

	{#if store.song.tracks.length === 0}
		<p class="muted empty">No tracks yet. Add one below, or ask the assistant to write something.</p>
	{:else}
		<ul class="tracks">
			{#each store.song.tracks as track, i (track.id)}
				<TrackItem {store} {track} index={i} selected={track.id === selectedId} {samples} {onselect} />
			{/each}
		</ul>
	{/if}

	<fieldset class="add">
		<legend>Add track</legend>
		<div class="add-buttons">
			{#each kinds as k (k.kind)}
				<button
					class="btn btn-sm"
					disabled={k.kind === 'sampler' && samples.length === 0}
					title={k.kind === 'sampler' && samples.length === 0 ? 'Upload a sample in the Samples tab first' : `Add a ${k.label.toLowerCase()} track`}
					onclick={() => add(k.kind)}>+ {k.label}</button
				>
			{/each}
		</div>
	</fieldset>
</div>

<style>
	.tracklist {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		min-height: 0;
		height: 100%;
	}
	.heading {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.8rem;
		color: var(--muted);
	}
	.count {
		color: var(--cyan);
	}
	.tracks {
		list-style: none;
		margin: 0;
		padding: 0 2px 2px;
		display: grid;
		gap: 0.5rem;
		overflow-y: auto;
		min-height: 0;
		flex: 1 1 auto;
	}
	.empty {
		font-size: 0.95rem;
	}
	.add {
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-sm);
		padding: 0.4rem 0.5rem 0.5rem;
		margin: 0;
		flex: none;
	}
	.add legend {
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: var(--muted);
		padding: 0 0.3rem;
	}
	.add-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
</style>
