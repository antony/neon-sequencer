import { fail, redirect } from '@sveltejs/kit';
import { verifyLogin } from '#lib/server/auth.ts';
import { startSession } from '#lib/session.server.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	if (locals.user) redirect(303, '/');
};

export const actions = {
	default: async ({ request, cookies }) => {
		const form = await request.formData();
		const email = String(form.get('email') ?? '').trim();
		const password = String(form.get('password') ?? '');

		if (!email || !password) {
			return fail(400, { email, error: 'Enter your email and password' });
		}

		const user = await verifyLogin(email, password);
		if (!user) {
			return fail(400, { email, error: 'Incorrect email or password' });
		}

		await startSession(cookies, user.id);
		redirect(303, '/');
	}
} satisfies Actions;
