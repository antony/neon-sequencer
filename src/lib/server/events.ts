import type { Song } from '#lib/song/schema.ts';

export interface SongEvent {
	type: 'song';
	projectId: string;
	version: number;
	song: Song;
	/** who made the change: 'editor' | 'mcp' | 'assistant' */
	source: string;
	/** browser tab id that made the change, so it can ignore its own echo */
	clientId?: string;
	/** short human readable note, e.g. the tool that ran */
	note?: string;
}

/**
 * In-process pub/sub for instant live updates on the same instance. Other instances pick
 * changes up by polling the database (see routes/api/projects/[id]/events). To make cross-
 * instance updates instant too, implement this interface over Redis or Postgres pub/sub.
 */
export interface EventBus {
	publish(event: SongEvent): void;
	subscribe(projectId: string, fn: (e: SongEvent) => void): () => void;
}

class MemoryEventBus implements EventBus {
	private listeners = new Map<string, Set<(e: SongEvent) => void>>();

	publish(event: SongEvent) {
		for (const fn of this.listeners.get(event.projectId) ?? []) fn(event);
	}
	subscribe(projectId: string, fn: (e: SongEvent) => void) {
		let set = this.listeners.get(projectId);
		if (!set) this.listeners.set(projectId, (set = new Set()));
		set.add(fn);
		return () => {
			set.delete(fn);
			if (set.size === 0) this.listeners.delete(projectId);
		};
	}
}

const g = globalThis as unknown as { __neonBus?: EventBus };
export const bus: EventBus = (g.__neonBus ??= new MemoryEventBus());
