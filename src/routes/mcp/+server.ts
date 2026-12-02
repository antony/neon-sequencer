import { handleMcpRequest } from '#lib/server/mcp.ts';
import type { RequestHandler } from './$types';

const unauthorized = () =>
	new Response(JSON.stringify({ error: 'Missing or invalid API token. Create one in Settings.' }), {
		status: 401,
		headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }
	});

const handler: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return unauthorized();
	return handleMcpRequest(request, locals.user.id);
};

export const POST = handler;
export const GET = handler;
export const DELETE = handler;
