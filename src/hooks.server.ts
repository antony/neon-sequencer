import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, userFromApiToken, userFromSession } from '#lib/server/auth.ts';

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;
	const auth = event.request.headers.get('authorization');
	if (auth?.startsWith('Bearer ')) {
		event.locals.user = await userFromApiToken(auth.slice(7).trim());
	} else {
		const t = event.cookies.get(SESSION_COOKIE);
		if (t) event.locals.user = await userFromSession(t);
	}
	return resolve(event);
};
