import { fail, redirect } from '@sveltejs/kit';
import { createProject, deleteProject, listProjects } from '#lib/server/projects.ts';
import { emptySong } from '#lib/song/schema.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) redirect(303, '/login');
	return { projects: await listProjects(locals.user.id) };
};

export const actions = {
	create: async ({ locals, request }) => {
		if (!locals.user) redirect(303, '/login');
		const form = await request.formData();
		const title = String(form.get('title') ?? '').trim() || 'Untitled';
		const project = await createProject(locals.user.id, emptySong(title));
		redirect(303, `/p/${project.id}`);
	},
	delete: async ({ locals, request }) => {
		if (!locals.user) redirect(303, '/login');
		const id = String((await request.formData()).get('id') ?? '');
		if (!id) return fail(400, { error: 'Missing project id' });
		await deleteProject(locals.user.id, id);
		return { deleted: id };
	}
} satisfies Actions;
