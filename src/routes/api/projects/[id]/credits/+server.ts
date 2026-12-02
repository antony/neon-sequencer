import { json } from '@sveltejs/kit';
import { requireUser, handleError } from '#lib/server/http.ts';
import { projectCredits } from '#lib/server/online-samples.ts';
import type { RequestHandler } from './$types';

/** Credits for online samples used in the song. ?format=text for a plain-text list. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	try {
		const c = await projectCredits(user.id, event.params.id);
		if (event.url.searchParams.get('format') === 'text') return new Response(c.text, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
		return json(c);
	} catch (e) {
		return handleError(e);
	}
};
