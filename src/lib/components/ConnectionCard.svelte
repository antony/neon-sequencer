<script lang="ts">
	import type { ConnectionStatus } from '#lib/server/connections.ts';

	let {
		status,
		onchange
	}: {
		status: ConnectionStatus;
		/** called after a successful change, with a message to announce */
		onchange: (message: string) => Promise<void> | void;
	} = $props();

	const p = $derived(status.provider);
	const authType = $derived(status.connection?.authType);

	const statusLine = $derived.by(() => {
		if (authType === 'oauth') {
			const who = status.connection?.accountName;
			return { text: `Full quality - connected as ${who ?? 'your account'}`, kind: 'full' };
		}
		if (authType === 'api_key') return { text: 'Previews (128 kbps MP3) - using your API key', kind: 'preview' };
		if (status.access === 'previews') return { text: "Previews (128 kbps MP3) - using the app's key", kind: 'preview' };
		return { text: 'Not available - connect an account or add an API key', kind: 'none' };
	});

	let apiKey = $state('');
	let keyOpen = $state(false);
	let busy = $state(false);
	let error = $state('');

	async function request(method: 'PUT' | 'DELETE', body?: unknown): Promise<boolean> {
		busy = true;
		error = '';
		try {
			const res = await fetch(`/api/connections/${p.id}`, {
				method,
				headers: body ? { 'content-type': 'application/json' } : undefined,
				body: body ? JSON.stringify(body) : undefined
			});
			if (!res.ok) {
				const data = await res.json().catch(() => null);
				error = data?.error || data?.message || `Request failed (${res.status})`;
				return false;
			}
			return true;
		} catch (e) {
			error = `Network error: ${e instanceof Error ? e.message : String(e)}`;
			return false;
		} finally {
			busy = false;
		}
	}

	async function saveKey(e: SubmitEvent) {
		e.preventDefault();
		if (!apiKey.trim()) {
			error = 'Enter an API key first.';
			return;
		}
		if (await request('PUT', { apiKey })) {
			apiKey = '';
			keyOpen = false;
			await onchange(`${p.name} API key saved.`);
		}
	}

	async function disconnect() {
		const what = authType === 'oauth' ? 'account' : 'API key';
		if (!confirm(`Disconnect your ${p.name} ${what}?`)) return;
		if (await request('DELETE')) await onchange(`${p.name} disconnected.`);
	}
</script>

<article class="card" aria-labelledby="conn-{p.id}-title">
	<header class="head">
		<div>
			<h3 id="conn-{p.id}-title">{p.name}</h3>
			<p class="muted desc">{p.description}</p>
		</div>
		<a class="home" href={p.homepage} target="_blank" rel="noopener noreferrer">{new URL(p.homepage).host}</a>
	</header>

	<p class={['status', statusLine.kind]}>
		<span class="dot" aria-hidden="true"></span>
		<span><span class="visually-hidden">Status: </span>{statusLine.text}</span>
	</p>

	{#if status.app.oauth || status.connection}
		<div class="actions">
			{#if status.app.oauth}
				<div class="connect">
					<a class="btn btn-sm btn-primary" href="/settings/connections/{p.id}/start" data-sveltekit-reload>
						{authType === 'oauth' ? 'Reconnect account' : 'Connect account'}
					</a>
					{#if authType !== 'oauth'}
						<span class="muted small">Sign in to {p.name} to save original-quality files instead of MP3 previews.</span>
					{/if}
				</div>
			{/if}

			{#if status.connection}
				<button class="btn btn-sm btn-danger" onclick={disconnect} disabled={busy}>Disconnect</button>
			{/if}
		</div>
	{/if}

	{#if authType !== 'oauth'}
		<details bind:open={keyOpen}>
			<summary>{authType === 'api_key' ? 'Replace your API key' : 'Use your own API key'}</summary>
			<form class="key-form" onsubmit={saveKey}>
				<label class="field grow">
					<span>{p.name} API key</span>
					<input type="password" bind:value={apiKey} autocomplete="off" spellcheck="false" required />
				</label>
				<button class="btn btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
			</form>
			<p class="muted small">
				Don't have one? <a href={p.signupUrl} target="_blank" rel="noopener noreferrer">Get a key</a> from {p.name}. It is stored
				encrypted and never shown again.
			</p>
		</details>
	{/if}

	{#if error}<p class="error-text small" role="alert">{error}</p>{/if}
</article>

<style>
	.card {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		padding: 1rem;
		background: rgba(5, 6, 10, 0.5);
		display: grid;
		gap: 0.7rem;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
	}
	h3 {
		margin: 0;
		color: var(--cyan);
	}
	.desc {
		margin: 0.25rem 0 0;
	}
	.home {
		font-size: 0.85rem;
		white-space: nowrap;
	}
	.status {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 600;
	}
	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: currentColor;
		box-shadow: 0 0 8px currentColor;
		flex: none;
	}
	.status.full {
		color: var(--lime);
	}
	.status.preview {
		color: var(--amber);
	}
	.status.none {
		color: var(--magenta);
	}
	.actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.connect {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	summary {
		cursor: pointer;
		color: var(--cyan);
		font-size: 0.92rem;
	}
	.key-form {
		display: flex;
		align-items: end;
		gap: 0.6rem;
		margin: 0.6rem 0 0.3rem;
		flex-wrap: wrap;
	}
	.grow {
		flex: 1;
		min-width: 14rem;
	}
	.small {
		font-size: 0.85rem;
		margin: 0;
	}
</style>
