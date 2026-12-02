<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · Neon Sequencer</title></svelte:head>

<div class="wrap">
	<div class="panel box">
		<p class="code mono">{page.status}</p>
		<h1>{page.error?.message ?? 'Something went wrong'}</h1>
		<a class="btn btn-primary" href="/">Back to projects</a>
	</div>
</div>

<style>
	.wrap {
		flex: 1;
		display: grid;
		place-items: center;
		padding: 2rem 1rem;
	}
	.box {
		padding: 2rem 2.5rem;
		text-align: center;
	}
	.code {
		margin: 0;
		font-size: 3rem;
		color: var(--magenta);
		text-shadow: 0 0 18px rgba(255, 43, 214, 0.7);
	}
</style>
