import { json } from '@sveltejs/kit';
import { AssistantUnavailableError, assertAssistantAvailable, runAssistant } from '#lib/server/assistant.ts';
import { getProject } from '#lib/server/projects.ts';
import { requireUser, handleError } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * Body: { prompt, history?: [{role, text}], context?: string }
 *
 * Claude can take 10-60s+ while it calls tools. CDNs (including Bunny's) time out if response
 * headers don't arrive within ~60s, so after quick checks this responds immediately and sends
 * whitespace every 10s until the JSON result is ready. JSON parsers ignore leading whitespace.
 * Failures after streaming starts are reported as { error } in the body.
 */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const { prompt, history = [], context } = await event.request.json();
	if (!prompt || typeof prompt !== 'string') return json({ error: 'prompt is required' }, { status: 400 });
	try {
		await getProject(user.id, event.params.id);
		assertAssistantAvailable();
	} catch (e) {
		if (e instanceof AssistantUnavailableError) return json({ error: e.message }, { status: 503 });
		return handleError(e);
	}

	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			controller.enqueue(encoder.encode(' '));
			const keepAlive = setInterval(() => controller.enqueue(encoder.encode(' ')), 10000);
			let body: unknown;
			try {
				body = await runAssistant(user.id, event.params.id, history, prompt, context);
			} catch (e) {
				console.error('assistant failed', e);
				body = { error: e instanceof AssistantUnavailableError ? e.message : 'The assistant hit an error. Please try again.' };
			} finally {
				clearInterval(keepAlive);
			}
			controller.enqueue(encoder.encode(JSON.stringify(body)));
			controller.close();
		}
	});
	return new Response(stream, {
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
};
