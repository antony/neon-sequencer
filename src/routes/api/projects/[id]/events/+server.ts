import { bus, type SongEvent } from '#lib/server/events.ts';
import { getChangeSince, getProject } from '#lib/server/projects.ts';
import { requireUser, handleError } from '#lib/server/http.ts';
import { config } from '#lib/server/config.ts';
import type { RequestHandler } from './$types';

/**
 * Server-sent events stream of song changes, so edits from Claude show up live.
 *
 * Works across several server instances (Magic Containers runs one or more per region):
 * changes made on this instance arrive instantly through the in-memory bus, and changes
 * made on any other instance are picked up by polling the project's version in the database.
 */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const id = event.params.id;
	let lastVersion: number;
	try {
		lastVersion = (await getProject(user.id, id)).version;
	} catch (e) {
		return handleError(e);
	}

	let cleanup = () => {};
	const stream = new ReadableStream<string>({
		start(controller) {
			let closed = false;
			const write = (chunk: string) => {
				if (closed) return;
				try {
					controller.enqueue(chunk);
				} catch {
					cleanup();
				}
			};
			const send = (e: SongEvent) => {
				if (e.version <= lastVersion) return;
				lastVersion = e.version;
				write(`data: ${JSON.stringify(e)}\n\n`);
			};

			const unsubscribe = bus.subscribe(id, send);
			let polling = false;
			const poll = setInterval(async () => {
				if (polling || closed) return;
				polling = true;
				try {
					const change = await getChangeSince(user.id, id, lastVersion);
					if (change) send({ type: 'song', projectId: id, ...change });
				} catch (err) {
					console.error('live update poll failed', err);
				} finally {
					polling = false;
				}
			}, config.livePollMs);
			// Bunny's edge closes idle streams, so keep it under their 30s heartbeat guidance.
			const ping = setInterval(() => write(': ping\n\n'), 20000);

			cleanup = () => {
				if (closed) return;
				closed = true;
				unsubscribe();
				clearInterval(poll);
				clearInterval(ping);
				try {
					controller.close();
				} catch {}
			};
			event.request.signal.addEventListener('abort', cleanup);
		},
		cancel() {
			cleanup();
		}
	});
	return new Response(stream.pipeThrough(new TextEncoderStream()), {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
