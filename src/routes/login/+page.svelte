<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	let pending = $state(false);
</script>

<svelte:head><title>Log in · Neon Sequencer</title></svelte:head>

<AuthCard title="Log in" subtitle="Welcome back to the grid.">
	<form
		method="POST"
		use:enhance={() => {
			pending = true;
			return async ({ update }) => {
				await update({ reset: false });
				pending = false;
			};
		}}
	>
		<label class="field">
			<span>Email</span>
			<input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} />
		</label>
		<label class="field">
			<span>Password</span>
			<input name="password" type="password" autocomplete="current-password" required />
		</label>
		{#if form?.error}
			<p class="error-text" role="alert">{form.error}</p>
		{/if}
		<button class="btn btn-primary" disabled={pending}>{pending ? 'Logging in…' : 'Log in'}</button>
	</form>

	{#snippet footer()}
		No account yet? <a href="/register">Create one</a>
	{/snippet}
</AuthCard>
