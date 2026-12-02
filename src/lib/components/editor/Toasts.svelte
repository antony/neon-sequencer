<script lang="ts">
	import { fly } from 'svelte/transition';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';

	let { store }: { store: ProjectStore } = $props();
</script>

<div class="toasts" role="status" aria-live="polite">
	{#each store.toasts as t (t.id)}
		<div class="toast {t.kind}" transition:fly={{ x: 40, duration: 180 }}>
			<span>{t.text}</span>
			<button class="close" aria-label="Dismiss notification" onclick={() => store.dismiss(t.id)}>×</button>
		</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		right: 1rem;
		bottom: 1rem;
		z-index: 50;
		display: grid;
		gap: 0.5rem;
		width: min(380px, calc(100vw - 2rem));
		pointer-events: none;
	}
	.toast {
		pointer-events: auto;
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		padding: 0.6rem 0.8rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: rgba(11, 14, 23, 0.95);
		box-shadow:
			0 10px 30px rgba(0, 0, 0, 0.5),
			0 0 16px rgba(0, 240, 255, 0.15);
		font-size: 0.95rem;
	}
	.toast span {
		flex: 1;
	}
	.toast.success {
		border-color: rgba(182, 255, 0, 0.6);
		box-shadow:
			0 10px 30px rgba(0, 0, 0, 0.5),
			0 0 16px rgba(182, 255, 0, 0.2);
	}
	.toast.warning {
		border-color: rgba(255, 184, 0, 0.6);
		box-shadow:
			0 10px 30px rgba(0, 0, 0, 0.5),
			0 0 16px rgba(255, 184, 0, 0.2);
	}
	.toast.error {
		border-color: rgba(255, 43, 214, 0.7);
		box-shadow:
			0 10px 30px rgba(0, 0, 0, 0.5),
			0 0 16px rgba(255, 43, 214, 0.25);
	}
	.close {
		background: none;
		border: none;
		color: var(--muted);
		font-size: 1.2rem;
		line-height: 1;
		cursor: pointer;
		padding: 0 0.2rem;
	}
	.close:hover {
		color: var(--text);
	}
</style>
