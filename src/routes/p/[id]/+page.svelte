<script lang="ts">
	import Editor from '#lib/components/editor/Editor.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.project.title || 'Untitled'} · Neon Sequencer</title></svelte:head>

<!-- Remount the editor (and its store, event stream and audio engine) when switching projects -->
{#key data.project.id}
	<Editor project={data.project} samples={data.samples} />
{/key}
