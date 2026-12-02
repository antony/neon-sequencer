import { getProject } from '#lib/server/projects.ts';
import { requireUser, handleError } from '#lib/server/http.ts';
import { serializeSong } from '#lib/song/io.ts';
import type { RequestHandler } from './$types';

/** Download the song as ?format=json (default) or ?format=yaml */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const format = event.url.searchParams.get('format') === 'yaml' ? 'yaml' : 'json';
	try {
		const p = await getProject(user.id, event.params.id);
		const name = p.title.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'song';
		return new Response(serializeSong(p.song, format), {
			headers: {
				'content-type': format === 'yaml' ? 'application/yaml' : 'application/json',
				'content-disposition': `attachment; filename="${name}.${format === 'yaml' ? 'yaml' : 'json'}"`
			}
		});
	} catch (e) {
		return handleError(e);
	}
};
