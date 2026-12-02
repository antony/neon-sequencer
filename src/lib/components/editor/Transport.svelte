<script lang="ts">
	import { beatsPerBar } from '#lib/song/schema.ts';
	import { parseSongFile } from '#lib/song/io.ts';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';
	import { describeError } from './util.ts';

	let {
		store,
		playing,
		position,
		onplay,
		onpause,
		onstop
	}: {
		store: ProjectStore;
		playing: boolean;
		position: number;
		onplay: () => void;
		onpause: () => void;
		onstop: () => void;
	} = $props();

	let fileInput: HTMLInputElement | undefined = $state();

	const song = $derived(store.song);
	const bpb = $derived(beatsPerBar(song));
	const bar = $derived(Math.floor(position / bpb) + 1);
	const beat = $derived(Math.floor(position % bpb) + 1);
	const sixteenth = $derived(Math.floor((position % 1) * 4 + 1e-6) + 1);

	const status = $derived.by(() => {
		if (store.saveError) return { text: store.saveError, kind: 'error' };
		if (store.saving || store.dirty) return { text: 'Saving…', kind: 'busy' };
		return { text: `Saved · v${store.version}`, kind: 'ok' };
	});

	function clamp(n: number, min: number, max: number) {
		return Math.min(max, Math.max(min, n));
	}

	function setNumber(
		key: 'bpm' | 'lengthBars',
		el: HTMLInputElement,
		min: number,
		max: number,
		integer = false
	) {
		const raw = Number(el.value);
		if (!Number.isFinite(raw) || el.value === '') {
			el.value = String(song[key]);
			return;
		}
		const v = clamp(integer ? Math.round(raw) : Math.round(raw * 100) / 100, min, max);
		el.value = String(v);
		if (v !== song[key]) store.updateSettings({ [key]: v });
	}

	async function exportFile(e: MouseEvent, href: string) {
		if (!store.dirty) return;
		// Make sure the download includes edits still waiting to be saved.
		e.preventDefault();
		await store.flush();
		location.href = href;
	}

	async function openCredits(e: MouseEvent) {
		if (!store.dirty) return;
		// Open the tab now (popup blockers), then load it once pending edits are saved.
		e.preventDefault();
		const href = (e.currentTarget as HTMLAnchorElement).href;
		const tab = window.open('', '_blank');
		await store.flush();
		if (tab) tab.location.href = href;
		else window.open(href, '_blank', 'noopener');
	}

	async function importFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		try {
			const next = parseSongFile(await file.text());
			if (!confirm(`Replace "${song.title}" with "${next.title}" from ${file.name}?`)) return;
			store.replaceSong(next);
			store.toast(`Imported ${file.name}`, 'success');
		} catch (e) {
			store.toast(`Could not import ${file.name}: ${describeError(e)}`, 'error', 8000);
		}
	}
</script>

<div class="transport panel" role="toolbar" aria-label="Transport and song settings">
	<div class="group buttons">
		<button
			class={['tbtn play', { active: playing }]}
			aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}
			title={playing ? 'Pause (Space)' : 'Play (Space)'}
			onclick={() => (playing ? onpause() : onplay())}
		>
			{#if playing}
				<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
			{:else}
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>
			{/if}
		</button>
		<button class="tbtn" aria-label="Stop" title="Stop" onclick={onstop}>
			<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
		</button>
		<output class="position mono" aria-label="Playhead position, bar {bar} beat {beat}">
			<span class="pos-bar">{String(bar).padStart(3, '0')}</span><span class="dot">.</span><span>{beat}</span><span class="dot">.</span><span class="pos-six">{sixteenth}</span>
		</output>
	</div>

	<label class="group title">
		<span class="visually-hidden">Song title</span>
		<input
			type="text"
			value={song.title}
			maxlength="120"
			oninput={(e) => store.updateSettings({ title: e.currentTarget.value })}
		/>
	</label>

	<div class="group params">
		<label class="param">
			<span>BPM</span>
			<input
				class="mono"
				type="number"
				min="20"
				max="300"
				step="1"
				value={song.bpm}
				onchange={(e) => setNumber('bpm', e.currentTarget, 20, 300)}
			/>
		</label>
		<label class="param">
			<span>Bars</span>
			<input
				class="mono"
				type="number"
				min="1"
				max="512"
				step="1"
				value={song.lengthBars}
				onchange={(e) => setNumber('lengthBars', e.currentTarget, 1, 512, true)}
			/>
		</label>
		<label class="param swing">
			<span>Swing <output class="mono">{Math.round(song.swing * 100)}%</output></span>
			<input
				type="range"
				min="0"
				max="1"
				step="0.01"
				value={song.swing}
				oninput={(e) => store.updateSettings({ swing: Number(e.currentTarget.value) })}
			/>
		</label>
		<span class="sig mono" title="Time signature">{song.timeSignature[0]}/{song.timeSignature[1]}</span>
	</div>

	<div class="group files">
		<a
			class="btn btn-sm"
			href="/api/projects/{store.id}/export?format=json"
			download
			onclick={(e) => exportFile(e, `/api/projects/${store.id}/export?format=json`)}>Export JSON</a
		>
		<a
			class="btn btn-sm"
			href="/api/projects/{store.id}/export?format=yaml"
			download
			onclick={(e) => exportFile(e, `/api/projects/${store.id}/export?format=yaml`)}>Export YAML</a
		>
		<a
			class="btn btn-sm"
			href="/api/projects/{store.id}/credits?format=text"
			target="_blank"
			rel="noopener"
			title="Authors and licences of online samples used in this song"
			onclick={openCredits}>Credits<span class="visually-hidden"> (opens in a new tab)</span></a
		>
		<button class="btn btn-sm" onclick={() => fileInput?.click()}>Import</button>
		<input
			bind:this={fileInput}
			class="visually-hidden"
			type="file"
			tabindex="-1"
			aria-label="Import song file (JSON or YAML), replaces the current song"
			accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
			onchange={importFile}
		/>
	</div>

	<div class="group status" aria-live="polite">
		<span class={['live', { on: store.connected }]} title={store.connected ? 'Live updates connected' : 'Live updates disconnected'}>
			<span class="visually-hidden">{store.connected ? 'Live updates connected' : 'Live updates disconnected'}</span>
		</span>
		<span class="save {status.kind}">{status.text}</span>
	</div>
</div>

<style>
	.transport {
		display: flex;
		align-items: center;
		gap: 0.75rem 1.25rem;
		padding: 0.5rem 0.75rem;
		flex-wrap: wrap;
	}
	.group {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.tbtn {
		width: 38px;
		height: 38px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		border: 1px solid var(--border-strong);
		background: rgba(0, 240, 255, 0.06);
		color: var(--text);
		cursor: pointer;
		padding: 0;
	}
	.tbtn svg {
		width: 18px;
		height: 18px;
		fill: currentColor;
	}
	.tbtn:hover {
		border-color: var(--cyan);
		color: var(--cyan);
	}
	.tbtn.play {
		width: 44px;
		height: 44px;
		color: var(--cyan);
		border-color: var(--cyan);
	}
	.tbtn.play.active {
		color: var(--lime);
		border-color: var(--lime);
		box-shadow: var(--glow-lime);
	}
	.position {
		font-size: 1.35rem;
		letter-spacing: 0.05em;
		padding: 0.1rem 0.6rem;
		min-width: 8.5ch;
		color: var(--magenta);
		text-shadow: 0 0 10px rgba(255, 43, 214, 0.6);
		background: rgba(5, 6, 10, 0.75);
		border: 1px solid rgba(255, 43, 214, 0.3);
		border-radius: var(--radius-sm);
	}
	.position .dot {
		opacity: 0.5;
	}
	.position .pos-six {
		opacity: 0.7;
	}
	.title {
		flex: 1 1 12rem;
		min-width: 10rem;
	}
	.title input {
		width: 100%;
		font-family: var(--font-display);
		font-size: 0.95rem;
		letter-spacing: 0.06em;
		background: transparent;
		border-color: transparent;
	}
	.title input:hover {
		border-color: var(--border);
	}
	.params {
		gap: 0.9rem;
	}
	.param {
		display: grid;
		gap: 0.1rem;
	}
	.param > span {
		font-size: 0.7rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.param input[type='number'] {
		width: 5.2rem;
		padding: 0.2em 0.4em;
	}
	.swing {
		width: 8rem;
	}
	.swing output {
		color: var(--text);
		margin-left: 0.3em;
	}
	.sig {
		color: var(--muted);
		font-size: 0.9rem;
		align-self: end;
		padding-bottom: 0.25rem;
	}
	.status {
		margin-left: auto;
		font-size: 0.85rem;
	}
	.live {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--muted);
	}
	.live.on {
		background: var(--lime);
		box-shadow: 0 0 8px var(--lime);
	}
	.save {
		color: var(--muted);
		max-width: 22ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.save.busy {
		color: var(--amber);
	}
	.save.error {
		color: var(--magenta);
	}
</style>
