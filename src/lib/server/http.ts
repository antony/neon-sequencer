import { error, json, type RequestEvent } from '@sveltejs/kit';
import { ConflictError, NotFoundError } from './projects';
import type { AuthUser } from './auth';

export function requireUser(event: Pick<RequestEvent, 'locals'>): AuthUser {
	if (!event.locals.user) error(401, 'Sign in required');
	return event.locals.user;
}

/** Map service errors to HTTP responses. */
export function handleError(e: unknown): Response {
	if (e instanceof ConflictError) return json({ error: 'conflict', ...e.current }, { status: 409 });
	if (e instanceof NotFoundError) return json({ error: e.message }, { status: 404 });
	if (e && typeof e === 'object' && 'issues' in e) return json({ error: 'invalid', issues: (e as { issues: unknown }).issues }, { status: 400 });
	throw e;
}
