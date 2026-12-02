import { fail, redirect } from '@sveltejs/kit';
import { createApiToken, listApiTokens, revokeApiToken } from '#lib/server/auth.ts';
import { listConnections } from '#lib/server/connections.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) redirect(303, '/login');
	const [tokens, connections] = await Promise.all([listApiTokens(locals.user.id), listConnections(locals.user.id)]);
	return { tokens, connections };
};

export const actions = {
	create: async ({ locals, request }) => {
		if (!locals.user) redirect(303, '/login');
		const name = String((await request.formData()).get('name') ?? '').trim().slice(0, 80);
		const { id, token } = await createApiToken(locals.user.id, name || 'MCP token');
		// The plain token is only ever returned here, once.
		return { created: { id, name: name || 'MCP token', token } };
	},
	revoke: async ({ locals, request }) => {
		if (!locals.user) redirect(303, '/login');
		const id = String((await request.formData()).get('id') ?? '');
		if (!id) return fail(400, { error: 'Missing token id' });
		await revokeApiToken(locals.user.id, id);
		return { revoked: id };
	}
} satisfies Actions;
