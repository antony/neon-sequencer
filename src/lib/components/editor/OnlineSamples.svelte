<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Sample } from '#lib/client/project.svelte.ts';
	import type { OnlineSample } from '#lib/server/providers/freesound.ts';
	import type { OnlineSearchResponse } from '#lib/server/online-samples.ts';
	import LicenceBadge from '#lib/components/LicenceBadge.svelte';

	type Kind = 'one-shot' | 'loop' | 'any';
	type Licence = 'any' | 'commercial' | 'cc0';
	type Problem = { text: string; setup: boolean };

	let {
		projectId,
		samples = $bindable(),
		drums,
		actions
	}: {
		projectId: string;
		samples: Sample[];
		/** the selected track is a drum track (one-shots are the better default) */
		drums: boolean;
		/** the same assign actions the Library tab offers, for a sample in the library */
		actions: Snippet<[Sample]>;
	} = $props();

	let query = $state('');
	// Follows the track type until the user picks something else.
	let kind = $derived<Kind>(drums ? 'one-shot' : 'any');
	let licence = $state<Licence>('any');
	let matchKey = $state(false);

	let response = $state<OnlineSearchResponse | null>(null);
	/** the parameters behind `response`, reused for "Load more" */
	let lastParams: URLSearchParams | null = null;
	let lastMatchKey = $state(false);
	let loading = $state(false);
	let loadingMore = $state(false);
	let problem = $state<Problem | null>(null);
	let announcement = $state('');
	let adding = $state<Record<string, boolean>>({});
	let seq = 0;

	/** library samples by "provider:id", to mark results already added */
	const inLibrary = $derived(
		new Map(samples.filter((s) => s.source).map((s) => [`${s.source!.provider}:${s.source!.id}`, s]))
	);

	const contextText = $derived.by(() => {
		if (!response) return '';
		const { bpm, key } = response.context;
		const parts = [bpm ? `${Math.round(bpm)} bpm` : '', key ?? ''].filter(Boolean);
		let text = parts.length ? `Matching ${parts.join(' · ')}` : 'No tempo or key filter applied';
		if (lastMatchKey && !key) text += ' (the song key is unclear, so key was not matched)';
		return text;
	});

	async function problemFrom(res: Response): Promise<Problem> {
		const body = await res.json().catch(() => null);
		const msg: string = body?.error || body?.message || '';
		if (res.status === 429) return { text: 'Freesound rate limit reached, try again in a minute.', setup: false };
		if (/not set up/i.test(msg)) return { text: msg, setup: true };
		if (res.status === 502) return { text: msg ? `Freesound error: ${msg}` : 'Freesound could not be reached.', setup: false };
		return { text: msg || `Request failed (${res.status})`, setup: false };
	}

	async function fetchPage(params: URLSearchParams, page: number): Promise<OnlineSearchResponse | Problem> {
		params.set('page', String(page));
		try {
			const res = await fetch(`/api/online-samples?${params}`);
			if (!res.ok) return problemFrom(res);
			return (await res.json()) as OnlineSearchResponse;
		} catch (e) {
			return { text: `Network error: ${e instanceof Error ? e.message : String(e)}`, setup: false };
		}
	}

	async function search(e: SubmitEvent) {
		e.preventDefault();
		stopPreview();
		const useKey = kind === 'loop' && matchKey;
		const params = new URLSearchParams({
			query: query.trim(),
			kind,
			licence,
			projectId,
			matchTempo: '1',
			matchKey: useKey ? '1' : '0'
		});
		const mine = ++seq;
		loading = true;
		problem = null;
		announcement = 'Searching Freesound…';
		const result = await fetchPage(params, 1);
		if (mine !== seq) return;
		loading = false;
		if ('text' in result) {
			problem = result;
			response = null;
			announcement = result.text;
			return;
		}
		lastParams = params;
		lastMatchKey = useKey;
		response = result;
		announcement = result.total ? `Found ${result.total.toLocaleString()} sounds.` : 'No sounds found.';
	}

	async function loadMore() {
		if (!response || !lastParams) return;
		const mine = seq;
		loadingMore = true;
		const result = await fetchPage(lastParams, response.page + 1);
		loadingMore = false;
		if (mine !== seq || !response) return;
		if ('text' in result) {
			problem = result;
			announcement = result.text;
			return;
		}
		const seen = new Set(response.results.map((r) => r.id));
		response.results.push(...result.results.filter((r) => !seen.has(r.id)));
		response.page = result.page;
		response.hasMore = result.hasMore;
		announcement = `Showing ${response.results.length} of ${result.total.toLocaleString()} sounds.`;
	}

	async function add(r: OnlineSample) {
		adding[r.id] = true;
		problem = null;
		try {
			const res = await fetch('/api/online-samples', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ provider: r.provider, id: r.id })
			});
			if (!res.ok) {
				problem = await problemFrom(res);
				announcement = `Could not add ${r.name}: ${problem.text}`;
				return;
			}
			const sample: Sample = await res.json();
			samples = [sample, ...samples.filter((s) => s.id !== sample.id)];
			announcement = `Added ${sample.name} to your library${sample.source?.quality === 'preview' ? ' as an MP3 preview' : ''}.`;
		} catch (e) {
			problem = { text: `Network error: ${e instanceof Error ? e.message : String(e)}`, setup: false };
			announcement = problem.text;
		} finally {
			delete adding[r.id];
		}
	}

	// ---- previews: one HTMLAudioElement at a time -----------------------------

	let audio: HTMLAudioElement | null = null;
	let playingId = $state<string | null>(null);

	function stopPreview() {
		audio?.pause();
		audio = null;
		playingId = null;
	}

	function togglePreview(r: OnlineSample) {
		const wasPlaying = playingId === r.id;
		stopPreview();
		if (wasPlaying || !r.previewUrl) return;
		const a = new Audio(r.previewUrl);
		audio = a;
		playingId = r.id;
		a.onended = () => {
			if (audio === a) stopPreview();
		};
		a.play().catch(() => {
			if (audio !== a) return;
			stopPreview();
			announcement = `Could not play the preview of ${r.name}.`;
		});
	}

	/** Stop any playing preview (called when the tab is hidden). */
	export function stop() {
		stopPreview();
	}

	// Don't leave a preview playing after the panel goes away.
	$effect(() => () => audio?.pause());

	const meta = (r: OnlineSample) =>
		[r.author, fmtDuration(r.duration), r.bpm ? `${Math.round(r.bpm)} bpm` : '', r.key ?? ''].filter(Boolean).join(' · ');

	function fmtDuration(s: number) {
		if (s < 10) return `${s.toFixed(1)} s`;
		if (s < 60) return `${Math.round(s)} s`;
		const m = Math.floor(s / 60);
		return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
	}
</script>

<div class="online">
	<form class="top" onsubmit={search} role="search" aria-label="Search Freesound">
		<div class="query-row">
			<label class="grow">
				<span class="visually-hidden">Search Freesound</span>
				<input type="search" placeholder="Search Freesound, e.g. dusty snare" bind:value={query} />
			</label>
			<button class="btn btn-sm btn-primary" disabled={loading}>{loading ? 'Searching…' : 'Search'}</button>
		</div>
		<div class="filters">
			<label>
				<span>Kind</span>
				<select value={kind} onchange={(e) => (kind = e.currentTarget.value as Kind)}>
					<option value="one-shot">One-shot</option>
					<option value="loop">Loop</option>
					<option value="any">Any</option>
				</select>
			</label>
			<label>
				<span>Licence</span>
				<select bind:value={licence}>
					<option value="any">Any</option>
					<option value="commercial">Commercial-safe</option>
					<option value="cc0">CC0 only</option>
				</select>
			</label>
			{#if kind === 'loop'}
				<label class="check">
					<input type="checkbox" bind:checked={matchKey} />
					<span>Match key</span>
				</label>
			{/if}
		</div>
	</form>

	<p class="visually-hidden" aria-live="polite">{announcement}</p>

	<div class="list-wrap">
		{#if problem}
			<p class="problem error-text" role="alert">
				{problem.text}
				{#if problem.setup}
					<a href="/settings#connections-title" target="_blank" rel="noopener">Open Settings &gt; Connections</a>
				{/if}
			</p>
		{/if}

		{#if response}
			<div class="context">
				<p>{contextText}</p>
				{#if response.quality === 'original'}
					<p class="muted">Adding saves the original file.</p>
				{:else}
					<p class="muted">
						Adding saves the 128 kbps MP3 preview.
						<a href="/settings#connections-title" target="_blank" rel="noopener">Connect your account</a> in Settings &gt;
						Connections to save originals.
					</p>
				{/if}
			</div>

			{#if response.results.length === 0}
				<p class="muted pad">No sounds match. Try fewer words or a different kind or licence.</p>
			{:else}
				<ul class="list" aria-label="Freesound results">
					{#each response.results as r (r.id)}
						{@const lib = inLibrary.get(`${r.provider}:${r.id}`)}
						<li class={['sample', { 'in-lib': lib }]}>
							<button
								class={['play', { on: playingId === r.id }]}
								aria-label="{playingId === r.id ? 'Stop preview of' : 'Preview'} {r.name}"
								aria-pressed={playingId === r.id}
								disabled={!r.previewUrl}
								onclick={() => togglePreview(r)}
							>
								{#if playingId === r.id}
									<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10v10H7z" /></svg>
								{:else}
									<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
								{/if}
							</button>
							<div class="info">
								<a class="name" href={r.pageUrl} target="_blank" rel="noopener noreferrer" title="{r.name} on Freesound"
									>{r.name}<span class="visually-hidden"> (opens Freesound)</span></a
								>
								<span class="meta muted">{meta(r)}</span>
								<span class="tags">
									<LicenceBadge licence={r.licence} />
									{#each r.tags.slice(0, 4) as tag (tag)}<span class="tag">{tag}</span>{/each}
								</span>
								<div class="row-actions">
									{#if lib}
										<span class="in-lib-label success-text">In library</span>
										{@render actions(lib)}
									{:else}
										<button class="btn btn-sm" disabled={adding[r.id]} onclick={() => add(r)} aria-label="Add {r.name} to library">
											{adding[r.id] ? 'Adding…' : 'Add'}
										</button>
									{/if}
								</div>
							</div>
						</li>
					{/each}
				</ul>
				{#if response.hasMore}
					<div class="pad">
						<button class="btn btn-sm more" onclick={loadMore} disabled={loadingMore}>
							{loadingMore ? 'Loading…' : 'Load more'}
						</button>
					</div>
				{/if}
			{/if}
		{:else if !problem && !loading}
			<p class="muted pad">
				Search Freesound's Creative Commons sounds. Loops are matched to the song's tempo{drums
					? ', and drum tracks start with one-shots'
					: ''}.
			</p>
		{/if}
	</div>
</div>

<style>
	.online {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.top {
		padding: 0.6rem;
		display: grid;
		gap: 0.45rem;
		border-bottom: 1px solid var(--border);
	}
	.query-row {
		display: flex;
		gap: 0.4rem;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.grow input {
		width: 100%;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.8rem;
		font-size: 0.85rem;
	}
	.filters label {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}
	.filters label > span {
		color: var(--muted);
	}
	.filters select {
		padding: 0.15em 0.3em;
		font-size: 0.85rem;
	}
	.check input {
		accent-color: var(--cyan);
	}
	.list-wrap {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	.pad {
		padding: 0.6rem;
		margin: 0;
	}
	.problem {
		margin: 0.6rem;
		font-size: 0.85rem;
	}
	.problem a {
		display: inline-block;
		margin-left: 0.25rem;
	}
	.context {
		margin: 0.5rem 0.6rem 0.2rem;
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: rgba(0, 240, 255, 0.04);
		font-size: 0.8rem;
	}
	.context p {
		margin: 0;
	}
	.list {
		list-style: none;
		margin: 0;
		padding: 0.3rem;
		display: grid;
		gap: 2px;
	}
	.sample {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: start;
		gap: 0.5rem;
		padding: 0.35rem 0.4rem;
		border-radius: 4px;
		border: 1px solid transparent;
	}
	.sample:hover {
		background: rgba(255, 255, 255, 0.03);
		border-color: var(--border);
	}
	.sample.in-lib {
		border-color: rgba(182, 255, 0, 0.35);
		background: rgba(182, 255, 0, 0.04);
	}
	.play {
		width: 28px;
		height: 28px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		border: 1px solid var(--border-strong);
		background: transparent;
		color: var(--cyan);
		cursor: pointer;
		padding: 0;
	}
	.play:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.play svg {
		width: 13px;
		height: 13px;
		fill: currentColor;
	}
	.play:hover:not(:disabled),
	.play.on {
		box-shadow: var(--glow-cyan);
	}
	.info {
		display: grid;
		gap: 0.15rem;
		min-width: 0;
	}
	.name,
	.meta {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name {
		font-weight: 600;
		color: var(--text);
	}
	.name:hover {
		color: var(--cyan);
	}
	.meta {
		font-size: 0.75rem;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.2rem;
	}
	.tag {
		font-size: 0.65rem;
		padding: 0 0.3rem;
		border-radius: 3px;
		background: rgba(0, 240, 255, 0.08);
		color: var(--muted);
	}
	.row-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: 0.15rem;
	}
	.row-actions :global(select) {
		padding: 0.15em 0.3em;
		font-size: 0.85rem;
		max-width: 8.5rem;
	}
	.in-lib-label {
		font-size: 0.75rem;
		font-weight: 600;
	}
	.more {
		width: 100%;
	}
</style>
