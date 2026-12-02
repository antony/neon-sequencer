import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/http.ts';
import { addOnlineSample, searchOnline } from '#lib/server/online-samples.ts';
import { FreesoundError } from '#lib/server/providers/freesound.ts';
import { NotFoundError } from '#lib/server/projects.ts';
import type { RequestHandler } from './$types';

const fail = (e: unknown) => {
	// No HTTP status means it never reached Freesound: a setup problem (no key/connection), so 400.
	if (e instanceof FreesoundError) return json({ error: e.message }, { status: e.status === undefined ? 400 : e.status === 429 ? 429 : 502 });
	if (e instanceof NotFoundError) return json({ error: e.message }, { status: 404 });
	if (e instanceof Error && /not set up|Unknown provider|no preview/.test(e.message)) return json({ error: e.message }, { status: 400 });
	throw e;
};

/** GET ?query=&kind=one-shot|loop|any&licence=any|commercial|cc0&projectId=&matchTempo=1&matchKey=0&page= */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const q = event.url.searchParams;
	const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined);
	const bool = (k: string) => (q.has(k) ? q.get(k) === '1' || q.get(k) === 'true' : undefined);
	const kind = q.get('kind');
	const licence = q.get('licence');
	try {
		return json(
			await searchOnline(user.id, {
				query: q.get('query') ?? '',
				kind: kind === 'one-shot' || kind === 'loop' ? kind : 'any',
				licence: licence === 'commercial' || licence === 'cc0' ? licence : 'any',
				maxDuration: num('maxDuration'),
				page: num('page'),
				pageSize: num('pageSize'),
				projectId: q.get('projectId') ?? undefined,
				matchTempo: bool('matchTempo'),
				matchKey: bool('matchKey')
			})
		);
	} catch (e) {
		return fail(e);
	}
};

/** POST { provider: 'freesound', id } - add a sound to the user's library */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const { provider = 'freesound', id } = await event.request.json();
	if (!id) return json({ error: 'id is required' }, { status: 400 });
	try {
		return json(await addOnlineSample(user.id, provider, String(id)), { status: 201 });
	} catch (e) {
		return fail(e);
	}
};
