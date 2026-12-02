import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/http.ts';
import { disconnect, getProvider, saveApiKey } from '#lib/server/connections.ts';
import { FreesoundError } from '#lib/server/providers/freesound.ts';
import type { RequestHandler } from './$types';

/** PUT { apiKey } - save the user's own API key (checked against the provider first). */
export const PUT: RequestHandler = async (event) => {
	const user = requireUser(event);
	try {
		const provider = getProvider(event.params.provider);
		const { apiKey } = await event.request.json();
		if (typeof apiKey !== 'string' || !apiKey.trim()) return json({ error: 'apiKey is required' }, { status: 400 });
		await saveApiKey(user.id, provider.id, apiKey);
		return json({ ok: true });
	} catch (e) {
		if (e instanceof FreesoundError) return json({ error: e.status === 401 ? 'Freesound rejected that API key.' : e.message }, { status: 400 });
		throw e;
	}
};

export const DELETE: RequestHandler = async (event) => {
	const user = requireUser(event);
	try {
		await disconnect(user.id, getProvider(event.params.provider).id);
	} catch (e) {
		if (e instanceof FreesoundError) return json({ error: e.message }, { status: 404 });
		throw e;
	}
	return new Response(null, { status: 204 });
};
