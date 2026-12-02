<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const created = $derived(form && 'created' in form ? form.created : undefined);
	const mcpUrl = $derived(`${page.url.origin}/mcp`);
	const token = $derived(created?.token ?? '<token>');

	const claudeCode = $derived(
		`claude mcp add --transport http neon-sequencer ${mcpUrl} --header "Authorization: Bearer ${token}"`
	);
	const claudeDesktop = $derived(
		JSON.stringify(
			{
				mcpServers: {
					'neon-sequencer': {
						command: 'npx',
						args: ['mcp-remote', mcpUrl, '--header', `Authorization: Bearer ${token}`]
					}
				}
			},
			null,
			2
		)
	);

	function formatTime(iso: string | null) {
		if (!iso) return 'Never';
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return d.toLocaleString(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short',
			timeZone: mounted ? undefined : 'UTC'
		});
	}
</script>

<svelte:head><title>Settings · Neon Sequencer</title></svelte:head>

<div class="page">
	<h1>Settings</h1>

	<section class="panel block" aria-labelledby="mcp-title">
		<h2 id="mcp-title">MCP access</h2>
		<p class="muted">
			Connect Claude Code or Claude Desktop to edit your songs through MCP. Each client needs an API token. Treat
			tokens like passwords: anyone with one can read and change your projects.
		</p>

		<form method="POST" action="?/create" class="create" use:enhance={() => async ({ update }) => update({ reset: true })}>
			<label class="field grow">
				<span>Token name</span>
				<input name="name" type="text" placeholder="e.g. Claude Code on laptop" maxlength="80" />
			</label>
			<button class="btn btn-primary">Create token</button>
		</form>

		{#if created}
			<div class="new-token" role="status">
				<p>
					<strong class="success-text">Token “{created.name}” created.</strong>
					Copy it now - it will not be shown again.
				</p>
				<div class="token-row">
					<code class="mono token">{created.token}</code>
					<CopyButton text={created.token} label="Copy token" />
				</div>
			</div>
		{/if}
		{#if form && 'error' in form && form.error}
			<p class="error-text" role="alert">{form.error}</p>
		{/if}

		<h3>Your tokens</h3>
		{#if data.tokens.length === 0}
			<p class="muted">No tokens yet.</p>
		{:else}
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Created</th>
							<th scope="col">Last used</th>
							<th scope="col"><span class="visually-hidden">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.tokens as t (t.id)}
							<tr>
								<td>{t.name}</td>
								<td class="mono">{formatTime(t.created_at)}</td>
								<td class="mono">{formatTime(t.last_used_at)}</td>
								<td>
									<form
										method="POST"
										action="?/revoke"
										use:enhance={({ cancel }) => {
											if (!confirm(`Revoke "${t.name}"? Clients using it will stop working.`)) cancel();
										}}
									>
										<input type="hidden" name="id" value={t.id} />
										<button class="btn btn-sm btn-danger" aria-label="Revoke {t.name}">Revoke</button>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="panel block" aria-labelledby="setup-title">
		<h2 id="setup-title">Setup</h2>
		<p class="muted">
			MCP endpoint: <code class="mono">{mcpUrl}</code>.
			{#if !created}Replace <code class="mono">&lt;token&gt;</code> with a token created above.{/if}
		</p>

		<h3>Claude Code</h3>
		<div class="snippet">
			<pre class="mono"><code>{claudeCode}</code></pre>
			<CopyButton text={claudeCode} />
		</div>

		<h3>Claude Desktop</h3>
		<p class="muted small">
			Add this to <code class="mono">claude_desktop_config.json</code> (uses
			<code class="mono">mcp-remote</code>, which needs Node.js), then restart Claude Desktop.
		</p>
		<div class="snippet">
			<pre class="mono"><code>{claudeDesktop}</code></pre>
			<CopyButton text={claudeDesktop} />
		</div>
	</section>
</div>

<style>
	.page {
		width: min(900px, 100%);
		margin: 0 auto;
		padding: 2rem 1rem 4rem;
	}
	.block {
		padding: 1.4rem;
		margin-bottom: 1.25rem;
	}
	h3 {
		margin-top: 1.4rem;
		color: var(--cyan);
	}
	.create {
		display: flex;
		align-items: end;
		gap: 0.6rem;
		margin: 1rem 0;
		flex-wrap: wrap;
	}
	.grow {
		flex: 1;
		min-width: 14rem;
	}
	.new-token {
		border: 1px solid rgba(182, 255, 0, 0.4);
		border-radius: var(--radius-sm);
		padding: 0.8rem 1rem;
		background: rgba(182, 255, 0, 0.05);
		box-shadow: 0 0 18px rgba(182, 255, 0, 0.08);
	}
	.new-token p {
		margin: 0 0 0.5rem;
	}
	.token-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.token {
		background: rgba(5, 6, 10, 0.8);
		padding: 0.35rem 0.6rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		word-break: break-all;
		user-select: all;
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		text-align: left;
		padding: 0.5rem 0.6rem;
		border-bottom: 1px solid var(--border);
	}
	th {
		color: var(--muted);
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
	}
	td.mono {
		font-size: 0.85rem;
		white-space: nowrap;
	}
	td form {
		margin: 0;
		text-align: right;
	}
	.snippet {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
	}
	pre {
		flex: 1;
		margin: 0;
		padding: 0.8rem 1rem;
		background: rgba(5, 6, 10, 0.85);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		overflow-x: auto;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--text);
	}
	.small {
		font-size: 0.92rem;
	}
	code {
		font-size: 0.9em;
	}
</style>
