<script lang="ts">
	import { SYNTH_PRESETS, type Effects, type Instrument, type Track } from '#lib/song/schema.ts';
	import type { ProjectStore, Sample } from '#lib/client/project.svelte.ts';
	import { withAlpha } from './util.ts';

	let {
		store,
		track,
		index,
		selected,
		samples,
		onselect
	}: {
		store: ProjectStore;
		track: Track;
		index: number;
		selected: boolean;
		samples: Sample[];
		onselect: (id: string) => void;
	} = $props();

	type SynthPreset = (typeof SYNTH_PRESETS)[number];
	const inst = $derived(track.instrument);
	const summary = $derived(
		inst.type === 'synth'
			? `Synth · ${inst.preset}`
			: inst.type === 'drums'
				? `Drums · ${Object.keys(inst.kit).length ? `${Object.keys(inst.kit).length} samples` : 'built-in'}`
				: `Sampler · ${samples.find((s) => s.id === inst.sampleId)?.name ?? 'missing sample'}`
	);
	const sampleMissing = $derived(inst.type === 'sampler' && !samples.some((s) => s.id === inst.sampleId));
	const fxActive = $derived(track.effects.reverb > 0 || track.effects.delay > 0 || track.effects.distortion > 0);

	function setType(el: HTMLSelectElement) {
		const type = el.value as Instrument['type'];
		if (type === inst.type) return;
		if (type === 'synth') {
			store.setInstrument(track.id, { type: 'synth', preset: 'lead' });
		} else if (type === 'drums') {
			store.setInstrument(track.id, { type: 'drums', kit: {} });
		} else {
			const first = samples[0];
			if (!first) {
				el.value = inst.type;
				store.toast('Upload a sample in the Samples tab before using a sampler.', 'warning');
				return;
			}
			store.setInstrument(track.id, { type: 'sampler', sampleId: first.id, rootPitch: 60, mode: 'oneshot' });
		}
	}

	function setPreset(preset: SynthPreset) {
		if (inst.type !== 'synth') return;
		store.setInstrument(track.id, { ...$state.snapshot(inst), preset });
	}

	function setSampler(patch: Partial<Extract<Instrument, { type: 'sampler' }>>) {
		if (inst.type !== 'sampler') return;
		store.setInstrument(track.id, { ...$state.snapshot(inst), ...patch });
	}

	function setFx(key: keyof Effects, value: number) {
		store.updateEffects(track.id, { [key]: value });
	}

	function remove() {
		if (track.notes.length && !confirm(`Delete "${track.name}" and its ${track.notes.length} notes?`)) return;
		store.removeTrack(track.id);
	}

	const fmtDb = (v: number) => (v <= -60 ? '-∞' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);
	const fmtPan = (v: number) => (Math.abs(v) < 0.01 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);
</script>

<li
	class={['track', { selected, muted: track.mute }]}
	style:--track-color={track.color}
	style:--track-glow={withAlpha(track.color, 0.45)}
	onfocusin={() => onselect(track.id)}
>
	<div class="stripe" aria-hidden="true"></div>
	<div class="body">
		<div class="row head">
			<button class="select" aria-pressed={selected} onclick={() => onselect(track.id)} title="Edit this track">
				<span class="num mono">{String(index + 1).padStart(2, '0')}</span>
				<span class={['summary', { warn: sampleMissing }]}>{summary}</span>
			</button>
			<button
				class="toggle mute"
				aria-pressed={track.mute}
				aria-label="Mute {track.name}"
				title="Mute"
				onclick={() => store.updateTrack(track.id, { mute: !track.mute })}>M</button
			>
			<button
				class="toggle solo"
				aria-pressed={track.solo}
				aria-label="Solo {track.name}"
				title="Solo"
				onclick={() => store.updateTrack(track.id, { solo: !track.solo })}>S</button
			>
			<button class="toggle del" aria-label="Delete {track.name}" title="Delete track" onclick={remove}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
			</button>
		</div>

		<label class="row">
			<span class="visually-hidden">Track name</span>
			<input
				class="name"
				type="text"
				value={track.name}
				maxlength="60"
				oninput={(e) => store.updateTrack(track.id, { name: e.currentTarget.value })}
			/>
		</label>

		<div class="row sliders">
			<label class="slider">
				<span>Vol <output class="mono">{fmtDb(track.volume)}</output></span>
				<input
					type="range"
					min="-60"
					max="6"
					step="0.5"
					value={track.volume}
					aria-valuetext="{fmtDb(track.volume)} dB"
					oninput={(e) => store.updateTrack(track.id, { volume: Number(e.currentTarget.value) })}
					ondblclick={() => store.updateTrack(track.id, { volume: -6 })}
				/>
			</label>
			<label class="slider">
				<span>Pan <output class="mono">{fmtPan(track.pan)}</output></span>
				<input
					type="range"
					min="-1"
					max="1"
					step="0.01"
					value={track.pan}
					aria-valuetext={fmtPan(track.pan)}
					oninput={(e) => store.updateTrack(track.id, { pan: Number(e.currentTarget.value) })}
					ondblclick={() => store.updateTrack(track.id, { pan: 0 })}
				/>
			</label>
		</div>

		<div class="row inst">
			<label>
				<span class="visually-hidden">Instrument type</span>
				<select value={inst.type} onchange={(e) => setType(e.currentTarget)}>
					<option value="synth">Synth</option>
					<option value="drums">Drums</option>
					<option value="sampler">Sampler</option>
				</select>
			</label>
			{#if inst.type === 'synth'}
				<label>
					<span class="visually-hidden">Synth preset</span>
					<select value={inst.preset} onchange={(e) => setPreset(e.currentTarget.value as SynthPreset)}>
						{#each SYNTH_PRESETS as p (p)}
							<option value={p}>{p}</option>
						{/each}
					</select>
				</label>
			{:else if inst.type === 'sampler'}
				<label class="grow">
					<span class="visually-hidden">Sample</span>
					<select value={inst.sampleId} onchange={(e) => setSampler({ sampleId: e.currentTarget.value })}>
						{#if sampleMissing}
							<option value={inst.sampleId}>(missing sample)</option>
						{/if}
						{#each samples as s (s.id)}
							<option value={s.id}>{s.name}</option>
						{/each}
					</select>
				</label>
				<label>
					<span class="visually-hidden">Sampler mode</span>
					<select value={inst.mode} onchange={(e) => setSampler({ mode: e.currentTarget.value as 'oneshot' | 'sustain' })}>
						<option value="oneshot">one-shot</option>
						<option value="sustain">sustain</option>
					</select>
				</label>
			{/if}
		</div>

		<details class="fx">
			<summary>Effects{#if fxActive}<span class="fx-on" aria-hidden="true"></span><span class="visually-hidden">(active)</span>{/if}</summary>
			{#each [['reverb', 'Reverb'], ['delay', 'Delay'], ['distortion', 'Drive']] as const as [key, label] (key)}
				<label class="slider">
					<span>{label} <output class="mono">{Math.round(track.effects[key] * 100)}%</output></span>
					<input
						type="range"
						min="0"
						max="1"
						step="0.01"
						value={track.effects[key]}
						oninput={(e) => setFx(key, Number(e.currentTarget.value))}
					/>
				</label>
			{/each}
		</details>
	</div>
</li>

<style>
	.track {
		position: relative;
		display: flex;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: rgba(16, 20, 31, 0.6);
		overflow: hidden;
		transition:
			border-color 0.15s,
			box-shadow 0.15s;
	}
	.track.selected {
		border-color: var(--track-color);
		box-shadow:
			0 0 0 1px var(--track-glow),
			0 0 16px var(--track-glow);
	}
	.track.muted .body {
		opacity: 0.55;
	}
	.stripe {
		width: 5px;
		flex: none;
		background: var(--track-color);
		box-shadow: 0 0 10px var(--track-glow);
	}
	.body {
		flex: 1;
		min-width: 0;
		padding: 0.45rem 0.55rem 0.4rem;
		display: grid;
		gap: 0.35rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
	}
	.select {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		background: none;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		color: var(--muted);
		font: inherit;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		padding: 0.15rem 0.3rem;
		cursor: pointer;
		text-align: left;
	}
	.select:hover {
		color: var(--text);
	}
	.selected .select {
		color: var(--track-color);
	}
	.num {
		color: var(--track-color);
	}
	.summary {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.summary.warn {
		color: var(--amber);
	}
	.toggle {
		width: 26px;
		height: 24px;
		flex: none;
		display: grid;
		place-items: center;
		padding: 0;
		border-radius: 4px;
		border: 1px solid var(--border);
		background: rgba(5, 6, 10, 0.6);
		color: var(--muted);
		font: inherit;
		font-weight: 700;
		font-size: 0.8rem;
		cursor: pointer;
	}
	.toggle:hover {
		color: var(--text);
		border-color: var(--border-strong);
	}
	.mute[aria-pressed='true'] {
		color: #05060a;
		background: var(--amber);
		border-color: var(--amber);
		box-shadow: 0 0 10px rgba(255, 184, 0, 0.5);
	}
	.solo[aria-pressed='true'] {
		color: #05060a;
		background: var(--lime);
		border-color: var(--lime);
		box-shadow: var(--glow-lime);
	}
	.del svg {
		width: 12px;
		height: 12px;
		stroke: currentColor;
		stroke-width: 2.5;
		fill: none;
	}
	.del:hover {
		color: var(--magenta);
		border-color: var(--magenta);
	}
	.name {
		width: 100%;
		padding: 0.2em 0.45em;
		font-weight: 600;
	}
	.sliders {
		gap: 0.6rem;
	}
	.slider {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 0;
	}
	.slider > span {
		display: flex;
		justify-content: space-between;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--muted);
	}
	.slider output {
		color: var(--text);
		letter-spacing: 0;
	}
	.slider input {
		accent-color: var(--track-color);
	}
	.inst select {
		padding: 0.15em 0.35em;
		font-size: 0.9rem;
		max-width: 100%;
	}
	.inst .grow {
		flex: 1;
		min-width: 0;
	}
	.inst .grow select {
		width: 100%;
	}
	.fx summary {
		cursor: pointer;
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--muted);
		border-radius: 3px;
	}
	.fx summary:hover {
		color: var(--text);
	}
	.fx[open] {
		display: grid;
		gap: 0.25rem;
	}
	.fx-on {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-left: 0.4rem;
		vertical-align: middle;
		border-radius: 50%;
		background: var(--lime);
		box-shadow: 0 0 6px var(--lime);
	}
</style>
