import { json } from '@sveltejs/kit';
import { deleteProject, getProject, saveSong } from '#lib/server/projects.ts';
import { requireUser, handleError } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	try {
		return json(await getProject(requireUser(event).id, event.params.id));
	} catch (e) {
		return handleError(e);
	}
};

/** Save the song from the editor. Body: { song, baseVersion, clientId } */
export const PUT: RequestHandler = async (event) => {
	const user = requireUser(event);
	const { song, baseVersion, clientId } = await event.request.json();
	try {
		const p = await saveSong(user.id, event.params.id, song, { baseVersion, clientId, source: 'editor' });
		return json({ version: p.version });
	} catch (e) {
		return handleError(e);
	}
};

export const DELETE: RequestHandler = async (event) => {
	await deleteProject(requireUser(event).id, event.params.id);
	return new Response(null, { status: 204 });
};
