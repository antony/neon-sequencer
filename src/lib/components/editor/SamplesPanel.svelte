<script lang="ts">
	import type { Track } from '#lib/song/schema.ts';
	import { DRUM_PITCH_NAMES, guessDrumPitch } from '#lib/song/music.ts';
	import type { ProjectStore, Sample } from '#lib/client/project.svelte.ts';
	import LicenceBadge from '#lib/components/LicenceBadge.svelte';
	import OnlineSamples from './OnlineSamples.svelte';

	let {
		store,
		samples = $bindable(),
		track,
		onpreview,
		onselect
	}: {
		store: ProjectStore;
		samples: Sample[];
		track: Track | undefined;
		onpreview: (sampleId: string) => void;
		onselect: (trackId: string) => void;
	} = $props();

	const BATCH = 20;
	const AUDIO_RE = /\.(wav|mp3|ogg|flac|aiff?|m4a)$/i;
	const lanes = Object.entries(DRUM_PITCH_NAMES).map(([p, name]) => ({ pitch: Number(p), name }));

	let view = $state<'library' | 'online'>('library');
	let online: OnlineSamples | undefined = $state();

	function showLibrary() {
		view = 'library';
		online?.stop();
	}

	let query = $state('');
	let results = $state<Sample[] | null>(null);
	let searching = $state(false);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let searchSeq = 0;

	let uploading = $state(false);
	let progress = $state({ done: 0, total: 0 });
	let uploadErrors = $state<{ id: number; text: string }[]>([]);
	let errorId = 0;
	const addErrors = (...texts: string[]) => uploadErrors.push(...texts.map((text) => ({ id: errorId++, text })));
	let uploadSummary = $state('');
	let dragOver = $state(false);
	let folderInput: HTMLInputElement | undefined = $state();
	let filesInput: HTMLInputElement | undefined = $state();

	const shown = $derived(results ?? samples);
	const mode = $derived(
		!track ? 'none' : track.instrument.type === 'drums' ? 'drums' : track.instrument.type === 'sampler' ? 'sampler' : 'other'
	);
	const kit = $derived(track?.instrument.type === 'drums' ? track.instrument.kit : {});
	/** sampleId -> lane pitch it is assigned to on the selected drum track */
	const laneOf = $derived(new Map(Object.entries(kit).map(([p, id]) => [id, Number(p)])));

	function onsearch() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(runSearch, 250);
	}

	async function runSearch() {
		const q = query.trim();
		if (!q) {
			results = null;
			return;
		}
		const seq = ++searchSeq;
		searching = true;
		try {
			const res = await fetch(`/api/samples?q=${encodeURIComponent(q)}`);
			if (res.ok && seq === searchSeq) results = await res.json();
		} finally {
			if (seq === searchSeq) searching = false;
		}
	}

	async function reload() {
		const res = await fetch('/api/samples');
		if (res.ok) samples = await res.json();
		if (query.trim()) await runSearch();
	}

	type Upload = { file: File; path: string };

	async function upload(items: Upload[]) {
		const audio = items.filter((u) => AUDIO_RE.test(u.path));
		const skipped = items.length - audio.length;
		if (!audio.length) {
			uploadSummary = skipped ? `No audio files found (${skipped} other files skipped).` : '';
			return;
		}
		uploading = true;
		uploadErrors = [];
		uploadSummary = '';
		progress = { done: 0, total: audio.length };
		let imported = 0;
		for (let i = 0; i < audio.length; i += BATCH) {
			const batch = audio.slice(i, i + BATCH);
			const fd = new FormData();
			for (const u of batch) {
				fd.append('files', u.file);
				fd.append('paths', u.path);
			}
			try {
				const res = await fetch('/api/samples', { method: 'POST', body: fd });
				const body = await res.json().catch(() => ({}));
				if (!res.ok) {
					addErrors(body?.message || body?.error || `Batch failed (${res.status})`);
				} else {
					imported += body.imported?.length ?? 0;
					addErrors(...(body.errors ?? []));
				}
			} catch (e) {
				addErrors(`Network error: ${e instanceof Error ? e.message : String(e)}`);
			}
			progress.done = Math.min(audio.length, i + batch.length);
		}
		uploading = false;
		uploadSummary = `Imported ${imported} of ${audio.length} files${skipped ? `, skipped ${skipped} non-audio files` : ''}.`;
		await reload();
	}

	function fromInput(e: Event & { currentTarget: HTMLInputElement }) {
		const files = [...(e.currentTarget.files ?? [])];
		e.currentTarget.value = '';
		void upload(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })));
	}

	async function walk(entry: FileSystemEntry, prefix: string, out: Upload[]) {
		if (entry.isFile) {
			const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
			out.push({ file, path: prefix + file.name });
		} else if (entry.isDirectory) {
			const reader = (entry as FileSystemDirectoryEntry).createReader();
			let batch: FileSystemEntry[];
			do {
				batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
				for (const child of batch) await walk(child, `${prefix}${entry.name}/`, out);
			} while (batch.length);
		}
	}

	async function ondrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const dt = e.dataTransfer;
		if (!dt) return;
		// Entries must be read synchronously, before the first await.
		const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
		const plain = [...dt.files];
		const out: Upload[] = [];
		if (entries.length) {
			for (const entry of entries) await walk(entry, '', out);
		} else {
			out.push(...plain.map((file) => ({ file, path: file.name })));
		}
		await upload(out);
	}

	function ondragover(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragOver = true;
	}

	// ---- track actions -----------------------------------------------------

	function assignLane(sample: Sample, value: string) {
		if (!track || track.instrument.type !== 'drums') return;
		const kitNow = { ...track.instrument.kit };
		for (const [p, id] of Object.entries(kitNow)) if (id === sample.id) delete kitNow[p];
		if (value) kitNow[value] = sample.id;
		store.setKit(track.id, kitNow);
	}

	function autoMap() {
		if (!track || track.instrument.type !== 'drums') return;
		const next = { ...track.instrument.kit };
		const taken = new Set<number>();
		for (const s of shown) {
			const pitch = guessDrumPitch(s.name) ?? guessDrumPitch(s.path);
			if (pitch === undefined || taken.has(pitch)) continue;
			taken.add(pitch);
			next[String(pitch)] = s.id;
		}
		if (!taken.size) {
			store.toast('No sample names looked like drum sounds (kick, snare, hat…).', 'warning');
			return;
		}
		store.setKit(track.id, next);
		store.toast(`Mapped ${taken.size} drum lane${taken.size === 1 ? '' : 's'}`, 'success');
	}

	function useOnSampler(sample: Sample) {
		if (!track || track.instrument.type !== 'sampler') return;
		store.setInstrument(track.id, { ...$state.snapshot(track.instrument), sampleId: sample.id });
	}

	function useAsSampler(sample: Sample) {
		if (track) {
			store.setInstrument(track.id, { type: 'sampler', sampleId: sample.id, rootPitch: 60, mode: 'oneshot' });
		} else {
			const t = store.addTrack('sampler', sample.id);
			store.updateTrack(t.id, { name: sample.name.slice(0, 60) });
			onselect(t.id);
		}
	}

	const providerName = (id: string) => (id === 'freesound' ? 'Freesound' : id);

	const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
</script>

{#snippet trackActions(s: Sample)}
	{@const lane = laneOf.get(s.id)}
	{@const inUse = mode === 'sampler' && track?.instrument.type === 'sampler' && track.instrument.sampleId === s.id}
	{#if mode === 'drums'}
		<label>
			<span class="visually-hidden">Assign {s.name} to drum lane</span>
			<select value={lane === undefined ? '' : String(lane)} onchange={(e) => assignLane(s, e.currentTarget.value)}>
				<option value="">Lane…</option>
				{#each lanes as l (l.pitch)}
					<option value={String(l.pitch)}>{l.name}</option>
				{/each}
			</select>
		</label>
	{:else if mode === 'sampler'}
		<button class={['btn btn-sm', { 'btn-primary': inUse }]} disabled={inUse} onclick={() => useOnSampler(s)}>
			{inUse ? 'In use' : 'Use on track'}
		</button>
	{:else}
		<button
			class="btn btn-sm"
			onclick={() => useAsSampler(s)}
			title={track ? `Convert ${track.name} into a sampler using this sample` : 'Add a sampler track using this sample'}
		>
			{track ? 'Use as sampler' : 'New sampler track'}
		</button>
	{/if}
{/snippet}

<div class="samples">
	<div class="switch" role="group" aria-label="Sample source">
		<button class="btn btn-sm" aria-pressed={view === 'library'} onclick={showLibrary}>Library</button>
		<button class="btn btn-sm" aria-pressed={view === 'online'} onclick={() => (view = 'online')}>Online</button>
	</div>

	<div class="pane online-pane" hidden={view !== 'online'}>
		<OnlineSamples bind:this={online} projectId={store.id} bind:samples drums={mode === 'drums'} actions={trackActions} />
	</div>

	<div
		class={['pane', 'library', { drag: dragOver }]}
		role="region"
		aria-label="Sample library. Drop audio files or folders here to upload"
		hidden={view !== 'library'}
		{ondragover}
		ondragleave={() => (dragOver = false)}
		{ondrop}
	>
		<div class="top">
			<label class="search">
				<span class="visually-hidden">Search samples</span>
				<input type="search" placeholder="Search name, folder or tag…" bind:value={query} oninput={onsearch} />
			</label>
			<div class="upload-row">
				<button class="btn btn-sm" onclick={() => folderInput?.click()} disabled={uploading}>Upload folder</button>
				<button class="btn btn-sm" onclick={() => filesInput?.click()} disabled={uploading}>Upload files</button>
				<input
					bind:this={folderInput}
					class="visually-hidden"
					type="file"
					webkitdirectory
					multiple
					tabindex="-1"
					aria-label="Upload a folder of samples"
					onchange={fromInput}
				/>
				<input
					bind:this={filesInput}
					class="visually-hidden"
					type="file"
					multiple
					accept="audio/*,.wav,.mp3,.ogg,.flac,.aif,.aiff,.m4a"
					tabindex="-1"
					aria-label="Upload sample files"
					onchange={fromInput}
				/>
			</div>
			<p class="muted drop-hint">or drag and drop files or folders here</p>

			{#if uploading}
				<div class="progress" role="status">
					<span>Uploading {progress.done} / {progress.total}</span>
					<progress max={progress.total} value={progress.done}></progress>
				</div>
			{/if}
			{#if uploadSummary}<p class="summary success-text" role="status">{uploadSummary}</p>{/if}
			{#if uploadErrors.length}
				<details class="errors">
					<summary class="error-text">{uploadErrors.length} file{uploadErrors.length === 1 ? '' : 's'} failed</summary>
					<ul>
						{#each uploadErrors as err (err.id)}<li>{err.text}</li>{/each}
					</ul>
				</details>
			{/if}

			{#if mode === 'drums'}
				<div class="mode-bar">
					<span>Assign samples to lanes on <strong style:color={track?.color}>{track?.name}</strong></span>
					<button class="btn btn-sm btn-primary" onclick={autoMap} disabled={!shown.length}>Auto-map kit</button>
				</div>
			{:else if mode === 'sampler'}
				<div class="mode-bar"><span>Pick the sample for <strong style:color={track?.color}>{track?.name}</strong></span></div>
			{/if}
		</div>

		<div class="list-wrap">
			{#if searching}<p class="muted pad">Searching…</p>{/if}
			{#if shown.length === 0}
				<p class="muted pad">
					{query.trim() ? 'No samples match.' : 'No samples yet. Upload a folder of WAV, MP3, OGG, FLAC, AIFF or M4A files.'}
				</p>
			{:else}
				<ul class="list" aria-label="Samples">
					{#each shown as s (s.id)}
						{@const lane = laneOf.get(s.id)}
						{@const inUse = mode === 'sampler' && track?.instrument.type === 'sampler' && track.instrument.sampleId === s.id}
						<li class={['sample', { 'in-use': inUse || lane !== undefined }]}>
							<button class="play" aria-label="Preview {s.name}" title="Preview" onclick={() => onpreview(s.id)}>
								<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
							</button>
							<div class="info">
								<span class="name" title={s.name}>{s.name}</span>
								<span class="path muted" title={s.path}>{s.path} · {fmtSize(s.size)}</span>
								{#if s.source}
									<span class="source">
										{#if s.source.url}
											<a href={s.source.url} target="_blank" rel="noopener noreferrer"
												>{providerName(s.source.provider)}<span class="visually-hidden"> page for {s.name}</span></a
											>
										{:else}
											<span>{providerName(s.source.provider)}</span>
										{/if}
										{#if s.source.author}<span class="muted">by {s.source.author}</span>{/if}
										<LicenceBadge licence={s.source.licence} compact />
										{#if s.source.quality === 'preview'}<span class="quality" title="128 kbps MP3 preview">preview</span>{/if}
									</span>
								{/if}
								{#if s.tags.length}
									<span class="tags">
										{#each s.tags.slice(0, 6) as tag (tag)}<span class="tag">{tag}</span>{/each}
									</span>
								{/if}
							</div>
							<div class="act">{@render trackActions(s)}</div>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
</div>

<style>
	.samples {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.switch {
		display: flex;
		gap: 0.3rem;
		padding: 0.6rem 0.6rem 0;
	}
	.switch .btn {
		flex: 1;
	}
	.switch .btn[aria-pressed='true'] {
		color: var(--cyan);
		border-color: var(--cyan);
		box-shadow: var(--glow-cyan);
	}
	.pane {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	.pane[hidden] {
		display: none;
	}
	.library {
		border-radius: var(--radius-sm);
		transition: box-shadow 0.15s;
	}
	.library.drag {
		box-shadow:
			inset 0 0 0 2px var(--cyan),
			inset 0 0 30px rgba(0, 240, 255, 0.2);
	}
	.top {
		padding: 0.6rem;
		display: grid;
		gap: 0.45rem;
		border-bottom: 1px solid var(--border);
	}
	.search input {
		width: 100%;
	}
	.upload-row {
		display: flex;
		gap: 0.4rem;
	}
	.drop-hint {
		margin: 0;
		font-size: 0.8rem;
	}
	.progress {
		display: grid;
		gap: 0.2rem;
		font-size: 0.85rem;
		color: var(--amber);
	}
	progress {
		width: 100%;
		accent-color: var(--cyan);
		height: 6px;
	}
	.summary {
		margin: 0;
		font-size: 0.85rem;
	}
	.errors {
		font-size: 0.8rem;
	}
	.errors ul {
		margin: 0.3rem 0 0;
		padding-left: 1.1rem;
		max-height: 8rem;
		overflow-y: auto;
		color: var(--muted);
	}
	.mode-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.85rem;
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: rgba(0, 240, 255, 0.04);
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
	.list {
		list-style: none;
		margin: 0;
		padding: 0.3rem;
		display: grid;
		gap: 2px;
	}
	.sample {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0.4rem;
		border-radius: 4px;
		border: 1px solid transparent;
	}
	.sample:hover {
		background: rgba(255, 255, 255, 0.03);
		border-color: var(--border);
	}
	.sample.in-use {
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
	.play svg {
		width: 13px;
		height: 13px;
		fill: currentColor;
	}
	.play:hover {
		box-shadow: var(--glow-cyan);
	}
	.info {
		display: grid;
		min-width: 0;
	}
	.name,
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name {
		font-weight: 600;
	}
	.path {
		font-size: 0.75rem;
	}
	.source {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.72rem;
		min-width: 0;
	}
	.quality {
		font-size: 0.65rem;
		padding: 0 0.3rem;
		border-radius: 3px;
		border: 1px solid var(--amber);
		color: var(--amber);
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem;
		margin-top: 0.1rem;
	}
	.tag {
		font-size: 0.65rem;
		padding: 0 0.3rem;
		border-radius: 3px;
		background: rgba(0, 240, 255, 0.08);
		color: var(--muted);
	}
	.act select {
		padding: 0.15em 0.3em;
		font-size: 0.85rem;
		max-width: 8.5rem;
	}
</style>
