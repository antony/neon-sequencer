import { json } from '@sveltejs/kit';
import { importSample, listSamples } from '#lib/server/samples.ts';
import { requireUser } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	return json(await listSamples(user.id, event.url.searchParams.get('q') ?? undefined));
};

/** Multipart upload: field "files" (repeatable) plus optional "paths" giving each file's folder path. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const form = await event.request.formData();
	const files = form.getAll('files').filter((f): f is File => f instanceof File);
	const paths = form.getAll('paths').map(String);
	const imported = [];
	const errors: string[] = [];
	for (const [i, file] of files.entries()) {
		try {
			imported.push(await importSample(user.id, file, paths[i]));
		} catch (e) {
			errors.push(e instanceof Error ? e.message : String(e));
		}
	}
	return json({ imported, errors });
};
