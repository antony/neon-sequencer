<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let mounted = $state(false);
	let importing = $state(false);
	let importError = $state('');
	let fileInput: HTMLInputElement | undefined = $state();

	onMount(() => {
		mounted = true;
	});

	/** Server render uses UTC so hydration matches; the browser then switches to local time. */
	function formatTime(iso: string, local: boolean) {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return d.toLocaleString(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short',
			timeZone: local ? undefined : 'UTC'
		}) + (local ? '' : ' UTC');
	}

	async function importFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		importing = true;
		importError = '';
		try {
			const res = await fetch('/api/projects', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ file: await file.text() })
			});
			const body = await res.json().catch(() => ({}));
			if (!res.ok) {
				const issue = body?.issues?.[0];
				importError = issue
					? `That file is not a valid song: ${issue.path?.join('.') || 'song'} - ${issue.message}`
					: body?.error || body?.message || `Import failed (${res.status})`;
				return;
			}
			await goto(`/p/${body.id}`);
		} catch (e) {
			importError = e instanceof Error ? `Could not read that file: ${e.message}` : 'Import failed';
		} finally {
			importing = false;
		}
	}
</script>

<svelte:head><title>Projects · Neon Sequencer</title></svelte:head>

<div class="page">
	<header class="head">
		<h1>Projects</h1>
		<div class="actions">
			<form method="POST" action="?/create" class="new-form" use:enhance>
				<label class="visually-hidden" for="new-title">New project title</label>
				<input id="new-title" name="title" type="text" placeholder="Untitled" maxlength="120" />
				<button class="btn btn-primary">+ New project</button>
			</form>
			<button class="btn" onclick={() => fileInput?.click()} disabled={importing}>
				{importing ? 'Importing…' : 'Import song'}
			</button>
			<input
				bind:this={fileInput}
				class="visually-hidden"
				type="file"
				accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
				aria-label="Import song file (JSON or YAML)"
				tabindex="-1"
				onchange={importFile}
			/>
		</div>
	</header>

	{#if importError}
		<p class="error-text" role="alert">{importError}</p>
	{/if}
	{#if form?.error}
		<p class="error-text" role="alert">{form.error}</p>
	{/if}

	{#if data.projects.length === 0}
		<div class="empty panel">
			<p>No projects yet.</p>
			<p class="muted">Create a new project, import a JSON or YAML song, or ask Claude to write one through MCP.</p>
		</div>
	{:else}
		<ul class="list" aria-label="Your projects">
			{#each data.projects as p (p.id)}
				<li class="item panel">
					<a class="title" href="/p/{p.id}">{p.title || 'Untitled'}</a>
					<span class="meta muted">
						<span class="mono">v{p.version}</span>
						·
						<time datetime={p.updated_at}>{formatTime(p.updated_at, mounted)}</time>
					</span>
					<div class="row-actions">
						<a class="btn btn-sm" href="/p/{p.id}">Open</a>
						<form
							method="POST"
							action="?/delete"
							use:enhance={({ cancel }) => {
								if (!confirm(`Delete "${p.title || 'Untitled'}"? This cannot be undone.`)) cancel();
							}}
						>
							<input type="hidden" name="id" value={p.id} />
							<button class="btn btn-sm btn-danger" aria-label="Delete {p.title || 'Untitled'}">Delete</button>
						</form>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.page {
		width: min(960px, 100%);
		margin: 0 auto;
		padding: 2rem 1rem 4rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 1.25rem;
	}
	.head h1 {
		margin: 0;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.new-form {
		display: flex;
		gap: 0.5rem;
	}
	.new-form input {
		width: 14rem;
	}
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}
	.item {
		display: grid;
		grid-template-columns: 1fr auto auto;
		align-items: center;
		gap: 1rem;
		padding: 0.8rem 1rem;
		transition:
			border-color 0.15s,
			box-shadow 0.15s;
	}
	.item:hover {
		border-color: var(--border-strong);
		box-shadow: 0 0 18px rgba(0, 240, 255, 0.08);
	}
	.title {
		color: var(--text);
		font-size: 1.15rem;
		font-weight: 600;
		text-decoration: none;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title:hover {
		color: var(--cyan);
		text-shadow: 0 0 8px rgba(0, 240, 255, 0.5);
	}
	.meta {
		font-size: 0.9rem;
		white-space: nowrap;
	}
	.row-actions {
		display: flex;
		gap: 0.4rem;
	}
	.row-actions form {
		margin: 0;
	}
	.empty {
		padding: 2rem;
		text-align: center;
	}
	@media (max-width: 640px) {
		.item {
			grid-template-columns: 1fr;
			gap: 0.4rem;
		}
		.new-form input {
			width: 100%;
		}
	}
</style>
