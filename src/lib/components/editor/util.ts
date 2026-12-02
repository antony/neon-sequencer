/** Turn thrown values (including zod errors) into a short readable message. */
export function describeError(e: unknown): string {
	if (e && typeof e === 'object' && 'issues' in e && Array.isArray((e as { issues: unknown[] }).issues)) {
		const issue = (e as { issues: { path?: (string | number)[]; message: string }[] }).issues[0];
		if (issue) return `${issue.path?.length ? issue.path.join('.') + ': ' : ''}${issue.message}`;
	}
	if (e instanceof Error) return e.message;
	return String(e);
}

/** True when keyboard focus is somewhere the user is typing text. */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
	if (target instanceof HTMLInputElement) {
		return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(target.type);
	}
	return false;
}

/**
 * Notes have no ids, so derive a stable key from pitch and start. Exact duplicates
 * (possible after MCP edits) get a counter suffix so keys stay unique.
 */
export function keyedNotes<N extends { pitch: number; start: number }>(notes: N[]): { key: string; note: N }[] {
	const seen = new Map<string, number>();
	return notes.map((note) => {
		const base = `${note.pitch}@${note.start}`;
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		return { key: count ? `${base}#${count}` : base, note };
	});
}

/** Velocity buckets used for note styling. */
export function velocityClass(v: number): 'accent' | 'ghost' | 'normal' {
	if (v >= 0.95) return 'accent';
	if (v < 0.5) return 'ghost';
	return 'normal';
}

/** Hex colour (#rgb or #rrggbb) to rgba() with the given alpha. Falls back to cyan. */
export function withAlpha(hex: string, alpha: number): string {
	let h = hex.replace('#', '');
	if (h.length === 3) h = [...h].map((c) => c + c).join('');
	const n = Number.parseInt(h, 16);
	if (h.length !== 6 || Number.isNaN(n)) return `rgba(0, 240, 255, ${alpha})`;
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
