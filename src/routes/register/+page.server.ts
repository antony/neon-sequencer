import { fail, redirect } from '@sveltejs/kit';
import { registerUser } from '#lib/server/auth.ts';
import { startSession } from '#lib/session.server.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	if (locals.user) redirect(303, '/');
};

export const actions = {
	default: async ({ request, cookies }) => {
		const form = await request.formData();
		const displayName = String(form.get('displayName') ?? '').trim();
		const email = String(form.get('email') ?? '').trim();
		const password = String(form.get('password') ?? '');

		let userId: string;
		try {
			userId = (await registerUser(email, password, displayName)).id;
		} catch (e) {
			return fail(400, { email, displayName, error: e instanceof Error ? e.message : 'Could not create account' });
		}

		await startSession(cookies, userId);
		redirect(303, '/');
	}
} satisfies Actions;
