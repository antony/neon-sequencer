import { json } from '@sveltejs/kit';
import { createProject, listProjects } from '#lib/server/projects.ts';
import { requireUser, handleError } from '#lib/server/http.ts';
import { parseSongFile } from '#lib/song/io.ts';
import { emptySong } from '#lib/song/schema.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => json(await listProjects(requireUser(event).id));

/** Create a project. Body: { title } or { file: "<json or yaml text>" } */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const body = await event.request.json();
	try {
		const song = body.file ? parseSongFile(body.file) : emptySong(body.title || 'Untitled');
		return json(await createProject(user.id, song), { status: 201 });
	} catch (e) {
		return handleError(e);
	}
};
