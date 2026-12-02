<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, subtitle, children, footer }: { title: string; subtitle?: string; children: Snippet; footer?: Snippet } =
		$props();
</script>

<div class="wrap">
	<section class="card panel" aria-labelledby="auth-title">
		<h1 id="auth-title">{title}</h1>
		{#if subtitle}<p class="muted sub">{subtitle}</p>{/if}
		{@render children()}
		{#if footer}
			<div class="footer">{@render footer()}</div>
		{/if}
	</section>
</div>

<style>
	.wrap {
		flex: 1;
		display: grid;
		place-items: center;
		padding: 2rem 1rem;
	}
	.card {
		width: min(400px, 100%);
		padding: 2rem;
		box-shadow:
			0 0 0 1px rgba(0, 240, 255, 0.08),
			0 20px 60px rgba(0, 0, 0, 0.6),
			0 0 40px rgba(0, 240, 255, 0.08);
	}
	h1 {
		color: var(--cyan);
		text-shadow: 0 0 12px rgba(0, 240, 255, 0.55);
	}
	.sub {
		margin: -0.3rem 0 1.4rem;
	}
	.footer {
		margin-top: 1.4rem;
		color: var(--muted);
		font-size: 0.95rem;
	}
	.card :global(form) {
		display: grid;
		gap: 1rem;
	}
</style>
