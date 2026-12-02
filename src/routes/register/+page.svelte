<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	let pending = $state(false);
</script>

<svelte:head><title>Create account · Neon Sequencer</title></svelte:head>

<AuthCard title="Create account" subtitle="Start sequencing in your browser.">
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
			<span>Display name</span>
			<input name="displayName" type="text" autocomplete="nickname" value={form?.displayName ?? ''} />
		</label>
		<label class="field">
			<span>Email</span>
			<input name="email" type="email" autocomplete="email" required value={form?.email ?? ''} />
		</label>
		<label class="field">
			<span>Password</span>
			<input name="password" type="password" autocomplete="new-password" minlength="8" required aria-describedby="pw-hint" />
			<small id="pw-hint" class="muted">At least 8 characters.</small>
		</label>
		{#if form?.error}
			<p class="error-text" role="alert">{form.error}</p>
		{/if}
		<button class="btn btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create account'}</button>
	</form>

	{#snippet footer()}
		Already registered? <a href="/login">Log in</a>
	{/snippet}
</AuthCard>
