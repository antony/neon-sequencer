<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const path = $derived(page.url.pathname);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Neon Sequencer</title>
</svelte:head>

<div class="shell">
	<header class="topbar">
		<a class="logo" href="/" aria-label="Neon Sequencer home">
			<span class="logo-mark" aria-hidden="true"></span>
			<span class="logo-text">NEON<span class="logo-accent">SEQ</span></span>
		</a>

		{#if data.user}
			<nav aria-label="Main">
				<a href="/" aria-current={path === '/' ? 'page' : undefined}>Projects</a>
				<a href="/settings" aria-current={path.startsWith('/settings') ? 'page' : undefined}>Settings</a>
			</nav>
			<div class="user">
				<span class="user-name" title={data.user.email}>{data.user.displayName}</span>
				<form method="POST" action="/logout" use:enhance>
					<button class="btn btn-ghost btn-sm">Log out</button>
				</form>
			</div>
		{/if}
	</header>

	<main>
		{@render children()}
	</main>
</div>

<style>
	:global {
		:root {
			--bg: #05060a;
			--panel: rgba(11, 14, 23, 0.82);
			--panel-solid: #0b0e17;
			--panel-2: #10141f;
			--border: rgba(0, 240, 255, 0.15);
			--border-strong: rgba(0, 240, 255, 0.35);
			--text: #e6f1ff;
			--muted: #7f8aa3;
			--cyan: #00f0ff;
			--magenta: #ff2bd6;
			--lime: #b6ff00;
			--amber: #ffb800;
			--glow-cyan: 0 0 0 1px rgba(0, 240, 255, 0.6), 0 0 14px rgba(0, 240, 255, 0.45);
			--glow-magenta: 0 0 0 1px rgba(255, 43, 214, 0.6), 0 0 14px rgba(255, 43, 214, 0.45);
			--glow-lime: 0 0 0 1px rgba(182, 255, 0, 0.6), 0 0 12px rgba(182, 255, 0, 0.4);
			--radius: 8px;
			--radius-sm: 5px;
			--topbar-h: 52px;
			--font-display: 'Orbitron', 'Rajdhani', system-ui, sans-serif;
			--font-ui: 'Rajdhani', 'Inter', system-ui, sans-serif;
			--font-body: 'Inter', system-ui, sans-serif;
			--font-mono: 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace;
			color-scheme: dark;
		}

		*,
		*::before,
		*::after {
			box-sizing: border-box;
		}

		html,
		body {
			margin: 0;
			min-height: 100%;
			background: var(--bg);
			color: var(--text);
			font-family: var(--font-ui);
			font-size: 16px;
			font-weight: 500;
			-webkit-font-smoothing: antialiased;
		}

		body {
			/* faint grid + scanlines */
			background-image:
				repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.012) 0 1px, transparent 1px 3px),
				linear-gradient(rgba(0, 240, 255, 0.035) 1px, transparent 1px),
				linear-gradient(90deg, rgba(0, 240, 255, 0.035) 1px, transparent 1px),
				radial-gradient(ellipse at 20% -10%, rgba(0, 240, 255, 0.12), transparent 55%),
				radial-gradient(ellipse at 100% 110%, rgba(255, 43, 214, 0.1), transparent 50%);
			background-size:
				auto,
				48px 48px,
				48px 48px,
				auto,
				auto;
			background-attachment: fixed;
		}

		h1,
		h2,
		h3 {
			font-family: var(--font-display);
			font-weight: 700;
			letter-spacing: 0.06em;
			margin: 0 0 0.6em;
		}
		h1 {
			font-size: 1.5rem;
		}
		h2 {
			font-size: 1.1rem;
		}
		h3 {
			font-size: 0.9rem;
		}

		a {
			color: var(--cyan);
		}

		.mono {
			font-family: var(--font-mono);
		}
		.muted {
			color: var(--muted);
		}
		.visually-hidden {
			position: absolute;
			width: 1px;
			height: 1px;
			padding: 0;
			margin: -1px;
			overflow: hidden;
			clip: rect(0 0 0 0);
			white-space: nowrap;
			border: 0;
		}

		:focus-visible {
			outline: 2px solid var(--cyan);
			outline-offset: 2px;
			box-shadow: 0 0 12px rgba(0, 240, 255, 0.55);
		}

		.panel {
			background: var(--panel);
			border: 1px solid var(--border);
			border-radius: var(--radius);
			backdrop-filter: blur(10px);
			-webkit-backdrop-filter: blur(10px);
		}

		.btn {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: 0.4em;
			padding: 0.45em 0.9em;
			border-radius: var(--radius-sm);
			border: 1px solid var(--border-strong);
			background: rgba(0, 240, 255, 0.06);
			color: var(--text);
			font: inherit;
			font-weight: 600;
			letter-spacing: 0.03em;
			cursor: pointer;
			text-decoration: none;
			line-height: 1.2;
			transition:
				background 0.15s,
				box-shadow 0.15s,
				border-color 0.15s;
		}
		.btn:hover:not(:disabled) {
			background: rgba(0, 240, 255, 0.14);
			border-color: var(--cyan);
		}
		.btn:disabled {
			opacity: 0.45;
			cursor: not-allowed;
		}
		.btn-primary {
			background: rgba(0, 240, 255, 0.16);
			border-color: var(--cyan);
			color: var(--cyan);
			text-shadow: 0 0 8px rgba(0, 240, 255, 0.5);
		}
		.btn-primary:hover:not(:disabled) {
			box-shadow: var(--glow-cyan);
		}
		.btn-danger {
			border-color: rgba(255, 43, 214, 0.45);
			background: rgba(255, 43, 214, 0.06);
		}
		.btn-danger:hover:not(:disabled) {
			border-color: var(--magenta);
			background: rgba(255, 43, 214, 0.15);
			box-shadow: var(--glow-magenta);
		}
		.btn-ghost {
			background: transparent;
			border-color: transparent;
			color: var(--muted);
		}
		.btn-ghost:hover:not(:disabled) {
			color: var(--text);
			border-color: var(--border);
		}
		.btn-sm {
			padding: 0.25em 0.6em;
			font-size: 0.875rem;
		}

		input[type='text'],
		input[type='email'],
		input[type='password'],
		input[type='number'],
		input[type='search'],
		select,
		textarea {
			background: rgba(5, 6, 10, 0.7);
			border: 1px solid var(--border);
			border-radius: var(--radius-sm);
			color: var(--text);
			font: inherit;
			padding: 0.4em 0.6em;
		}
		input:hover,
		select:hover,
		textarea:hover {
			border-color: var(--border-strong);
		}
		input:focus-visible,
		select:focus-visible,
		textarea:focus-visible {
			outline: none;
			border-color: var(--cyan);
			box-shadow: var(--glow-cyan);
		}
		select option {
			background: var(--panel-solid);
		}

		input[type='range'] {
			accent-color: var(--cyan);
			width: 100%;
			margin: 0;
			height: 18px;
			background: transparent;
		}

		.field {
			display: grid;
			gap: 0.3rem;
		}
		.field > span {
			font-size: 0.8rem;
			text-transform: uppercase;
			letter-spacing: 0.1em;
			color: var(--muted);
		}

		.error-text {
			color: var(--magenta);
			text-shadow: 0 0 8px rgba(255, 43, 214, 0.35);
		}
		.success-text {
			color: var(--lime);
		}
	}

	.shell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
	}

	.topbar {
		position: sticky;
		top: 0;
		z-index: 20;
		height: var(--topbar-h);
		display: flex;
		align-items: center;
		gap: 1.5rem;
		padding: 0 1rem;
		background: rgba(5, 6, 10, 0.85);
		border-bottom: 1px solid var(--border);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
	}

	.logo {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		text-decoration: none;
		color: var(--text);
		font-family: var(--font-display);
		font-weight: 900;
		letter-spacing: 0.18em;
		font-size: 1rem;
	}
	.logo-mark {
		width: 18px;
		height: 18px;
		border: 2px solid var(--cyan);
		border-radius: 4px;
		box-shadow: var(--glow-cyan);
		background: linear-gradient(135deg, transparent 45%, var(--magenta) 45% 55%, transparent 55%);
	}
	.logo-accent {
		color: var(--cyan);
		text-shadow: 0 0 10px rgba(0, 240, 255, 0.7);
	}

	nav {
		display: flex;
		gap: 0.25rem;
	}
	nav a {
		color: var(--muted);
		text-decoration: none;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-size: 0.85rem;
		padding: 0.35rem 0.7rem;
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
	}
	nav a:hover {
		color: var(--text);
	}
	nav a[aria-current='page'] {
		color: var(--cyan);
		border-color: var(--border-strong);
		text-shadow: 0 0 8px rgba(0, 240, 255, 0.6);
	}

	.user {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.user-name {
		color: var(--muted);
		max-width: 16ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.user form {
		margin: 0;
	}

	main {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	@media (max-width: 600px) {
		.topbar {
			gap: 0.75rem;
		}
		.logo-text {
			display: none;
		}
		.user-name {
			display: none;
		}
	}
</style>
