<script lang="ts">
	let { text, label = 'Copy' }: { text: string; label?: string } = $props();

	let status = $state<'idle' | 'copied' | 'failed'>('idle');
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			status = 'copied';
		} catch {
			status = 'failed';
		}
		clearTimeout(timer);
		timer = setTimeout(() => (status = 'idle'), 1800);
	}
</script>

<button type="button" class={['btn btn-sm', { copied: status === 'copied' }]} onclick={copy}>
	{status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : label}
</button>
<span class="visually-hidden" aria-live="polite">{status === 'copied' ? 'Copied to clipboard' : ''}</span>

<style>
	.copied {
		color: var(--lime);
		border-color: var(--lime);
		box-shadow: var(--glow-lime);
	}
</style>
