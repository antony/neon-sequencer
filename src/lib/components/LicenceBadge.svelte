<script lang="ts" module>
	export type LicenceKind = 'cc0' | 'by' | 'nc' | 'other';

	/** Classify a provider licence (name such as "Attribution NonCommercial" or a Creative Commons URL). */
	export function licenceKind(licence: string | null | undefined): LicenceKind {
		const l = licence ?? '';
		if (/noncommercial|by-nc/i.test(l)) return 'nc';
		if (/creative commons 0|\bcc0\b|publicdomain\/zero/i.test(l)) return 'cc0';
		if (/attribution|licenses\/by\//i.test(l)) return 'by';
		return 'other';
	}

	const LABELS: Record<LicenceKind, { short: string; note: string }> = {
		cc0: { short: 'CC0', note: 'no credit needed' },
		by: { short: 'CC BY', note: 'credit required' },
		nc: { short: 'CC BY-NC', note: 'not for commercial use' },
		other: { short: 'Licence', note: 'check the licence' }
	};
</script>

<script lang="ts">
	let { licence, compact = false }: { licence: string | null | undefined; compact?: boolean } = $props();

	const kind = $derived(licenceKind(licence));
	const label = $derived(LABELS[kind]);
</script>

<span class={['licence', kind]} title={licence ? `${licence}: ${label.note}` : label.note}>
	<strong>{kind === 'other' && licence ? licence : label.short}</strong>{#if !compact}<span class="note"> · {label.note}</span>{:else}<span
			class="visually-hidden">, {label.note}</span
		>{/if}
</span>

<style>
	.licence {
		display: inline-flex;
		align-items: baseline;
		gap: 0.1rem;
		font-size: 0.68rem;
		line-height: 1.4;
		padding: 0 0.35rem;
		border-radius: 3px;
		border: 1px solid currentColor;
		white-space: nowrap;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.licence strong {
		font-weight: 700;
		letter-spacing: 0.03em;
	}
	.note {
		opacity: 0.85;
	}
	.cc0 {
		color: var(--lime);
		background: rgba(182, 255, 0, 0.06);
	}
	.by {
		color: var(--amber);
		background: rgba(255, 184, 0, 0.06);
	}
	.nc {
		color: var(--magenta);
		background: rgba(255, 43, 214, 0.07);
	}
	.other {
		color: var(--muted);
	}
</style>
