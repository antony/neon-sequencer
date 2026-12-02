<script lang="ts">
	import { tick } from 'svelte';
	import type { ProjectStore } from '#lib/client/project.svelte.ts';
	import type { AudioEngine } from '#lib/audio/engine.ts';
	import type { Track } from '#lib/song/schema.ts';
	import HumPanel from './HumPanel.svelte';

	let {
		store,
		track,
		loadEngine,
		onplayfrom,
		onstopplayback,
		onselecttrack,
		onhumactive
	}: {
		store: ProjectStore;
		/** the editor's selected track */
		track: Track | undefined;
		loadEngine: () => Promise<AudioEngine>;
		onplayfrom: (beat: number) => Promise<void> | void;
		onstopplayback: () => void;
		onselecttrack: (id: string) => void;
		/** true while a hum recording or its analysis is in progress */
		onhumactive?: (active: boolean) => void;
	} = $props();

	interface Message {
		id: number;
		role: 'user' | 'assistant' | 'error';
		text: string;
		toolCalls?: string[];
		/** a hummed melody was sent as context with this message */
		hummed?: boolean;
	}

	const HISTORY_TURNS = 10;

	let messages = $state<Message[]>([]);
	let input = $state('');
	let pending = $state(false);
	let list: HTMLDivElement | undefined = $state();
	let nextId = 0;
	let humOpen = $state(false);

	async function scrollToEnd() {
		await tick();
		list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
	}

	/** Send the composer text, or an explicit prompt with extra `context` for Claude (e.g. a hummed melody). */
	async function send(opts: { prompt?: string; context?: string } = {}) {
		const fromComposer = opts.prompt === undefined;
		const prompt = (opts.prompt ?? input).trim();
		if (!prompt || pending) return;
		const history = messages
			.filter((m) => m.role !== 'error')
			.slice(-HISTORY_TURNS)
			.map((m) => ({ role: m.role as 'user' | 'assistant', text: m.text }));
		messages.push({ id: nextId++, role: 'user', text: prompt, hummed: !!opts.context });
		if (fromComposer) input = '';
		pending = true;
		void scrollToEnd();
		// Make sure Claude sees the latest edits.
		await store.flush();
		try {
			const res = await fetch(`/api/projects/${store.id}/prompt`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ prompt, history, context: opts.context })
			});
			const body = await res.json().catch(() => ({}));
			// The server streams keep-alive whitespace before the JSON, so a failure part-way
			// through arrives as a 200 with an `error` field rather than an error status.
			if (!res.ok || body?.error) {
				const msg =
					res.status === 503
						? `The assistant is not available: ${body?.error ?? 'no Claude API key is configured on the server.'}`
						: body?.error || body?.message || `Request failed (${res.status})`;
				messages.push({ id: nextId++, role: 'error', text: msg });
			} else {
				messages.push({
					id: nextId++,
					role: 'assistant',
					text: body.reply || '(no reply)',
					toolCalls: body.toolCalls ?? []
				});
			}
		} catch (e) {
			messages.push({ id: nextId++, role: 'error', text: `Network error: ${e instanceof Error ? e.message : String(e)}` });
		} finally {
			pending = false;
			void scrollToEnd();
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			void send();
		}
	}

	/** Collapse repeated tool names, e.g. ["add_notes","add_notes"] -> ["add_notes ×2"]. */
	function summarizeTools(calls: string[]) {
		const counts = new Map<string, number>();
		for (const c of calls) counts.set(c, (counts.get(c) ?? 0) + 1);
		return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
	}
</script>

<div class="assistant">
	<div class="messages" bind:this={list} aria-live="polite" aria-busy={pending}>
		{#if messages.length === 0}
			<div class="intro muted">
				<p>Describe what you want and Claude will edit this song: add tracks, write patterns, change the tempo.</p>
				<p>Changes show up in the editor as they land.</p>
			</div>
		{/if}
		{#each messages as m (m.id)}
			<div class="msg {m.role}">
				<span class="who">{m.role === 'user' ? 'You' : m.role === 'assistant' ? 'Claude' : 'Error'}</span>
				<p class="text">{m.text}</p>
				{#if m.hummed}
					<p class="attached"><span aria-hidden="true">🎤</span> hummed melody attached</p>
				{/if}
				{#if m.toolCalls?.length}
					<ul class="tools" aria-label="Tools used">
						{#each summarizeTools(m.toolCalls) as t (t)}
							<li class="mono">{t}</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/each}
		{#if pending}
			<div class="msg assistant working" role="status">
				<span class="who">Claude</span>
				<p class="text"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span> Working on it… this can take up to a minute.</p>
			</div>
		{/if}
	</div>

	{#if humOpen}
		<HumPanel
			id="hum-panel"
			{store}
			{track}
			busy={pending}
			{loadEngine}
			{onplayfrom}
			{onstopplayback}
			{onselecttrack}
			onactivechange={onhumactive}
			onask={(prompt, context) => {
				humOpen = false;
				void send({ prompt, context });
			}}
			onclose={() => (humOpen = false)}
		/>
	{/if}

	<form
		class="composer"
		onsubmit={(e) => {
			e.preventDefault();
			void send();
		}}
	>
		<label class="visually-hidden" for="assistant-input">Message Claude</label>
		<textarea
			id="assistant-input"
			bind:value={input}
			{onkeydown}
			rows="3"
			placeholder="124 bpm deep house groove in A minor with a rolling bassline"
			aria-describedby="assistant-hint"
		></textarea>
		<div class="composer-row">
			<button
				type="button"
				class={['btn btn-sm mic', { open: humOpen }]}
				aria-expanded={humOpen}
				aria-controls={humOpen ? 'hum-panel' : undefined}
				onclick={() => (humOpen = !humOpen)}
			>
				<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
				Hum a melody
			</button>
			<span id="assistant-hint" class="muted hint">Enter to send · Shift+Enter for a new line</span>
			<button class="btn btn-primary btn-sm" disabled={pending || !input.trim()}>{pending ? 'Working…' : 'Send'}</button>
		</div>
	</form>
</div>

<style>
	.assistant {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.messages {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.6rem;
	}
	.intro p {
		margin: 0 0 0.5rem;
		font-family: var(--font-body);
		font-size: 0.9rem;
	}
	.msg {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		padding: 0.45rem 0.6rem;
		background: rgba(16, 20, 31, 0.6);
	}
	.msg.user {
		align-self: flex-end;
		max-width: 92%;
		border-color: rgba(0, 240, 255, 0.35);
		background: rgba(0, 240, 255, 0.06);
	}
	.msg.error {
		border-color: rgba(255, 43, 214, 0.6);
		background: rgba(255, 43, 214, 0.08);
		box-shadow: 0 0 12px rgba(255, 43, 214, 0.15);
	}
	.msg.error .who,
	.msg.error .text {
		color: var(--magenta);
	}
	.who {
		display: block;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: var(--muted);
		margin-bottom: 0.15rem;
	}
	.msg.assistant .who {
		color: var(--cyan);
	}
	.text {
		margin: 0;
		white-space: pre-wrap;
		font-family: var(--font-body);
		font-size: 0.9rem;
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	.tools {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin: 0.4rem 0 0;
		padding: 0;
	}
	.tools li {
		font-size: 0.7rem;
		padding: 0.05rem 0.4rem;
		border-radius: 3px;
		border: 1px solid rgba(182, 255, 0, 0.35);
		color: var(--lime);
		background: rgba(182, 255, 0, 0.05);
	}
	.dots {
		display: inline-flex;
		gap: 3px;
		margin-right: 0.3rem;
		vertical-align: middle;
	}
	.dots i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--cyan);
		box-shadow: 0 0 6px var(--cyan);
		animation: pulse 1s infinite ease-in-out;
	}
	.dots i:nth-child(2) {
		animation-delay: 0.15s;
	}
	.dots i:nth-child(3) {
		animation-delay: 0.3s;
	}
	@keyframes pulse {
		0%,
		100% {
			opacity: 0.25;
			transform: scale(0.8);
		}
		50% {
			opacity: 1;
			transform: scale(1);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dots i {
			animation: none;
			opacity: 0.8;
		}
	}
	.composer {
		border-top: 1px solid var(--border);
		padding: 0.5rem;
		display: grid;
		gap: 0.4rem;
	}
	textarea {
		width: 100%;
		resize: vertical;
		min-height: 3.5rem;
		font-family: var(--font-body);
		font-size: 0.9rem;
	}
	.composer-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.hint {
		font-size: 0.75rem;
		margin-left: auto;
		text-align: right;
	}
	.mic svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
	}
	.mic.open {
		border-color: var(--magenta);
		color: var(--magenta);
		box-shadow: var(--glow-magenta);
	}
	.attached {
		margin: 0.3rem 0 0;
		font-size: 0.7rem;
		letter-spacing: 0.04em;
		color: var(--magenta);
	}
</style>
