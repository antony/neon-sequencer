import { error, redirect } from '@sveltejs/kit';
import { NotFoundError, getProject } from '#lib/server/projects.ts';
import { listSamples } from '#lib/server/samples.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
	if (!locals.user) redirect(303, '/login');
	try {
		const [project, samples] = await Promise.all([
			getProject(locals.user.id, params.id),
			listSamples(locals.user.id)
		]);
		return { project, samples };
	} catch (e) {
		if (e instanceof NotFoundError) error(404, 'Project not found');
		throw e;
	}
};
