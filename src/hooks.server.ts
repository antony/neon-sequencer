import type { Handle } from '@sveltejs/kit/hooks';
import { dev, building } from '$app/env';
import { config } from '#lib/server/config.ts';
import { SESSION_COOKIE, userFromApiToken, userFromSession } from '#lib/server/auth.ts';

if (!dev && !building) {
	if (config.storageDriver === 'local') {
		console.warn(`WARNING: samples are stored on local disk (${config.storageDir}). In a container they are lost on redeploy. Attach a storage zone to the app.`);
	}
	if (config.databaseUrl.startsWith('file:')) {
		console.warn(`WARNING: using a local database file (${config.databaseUrl}). In a container all data is lost on redeploy. Link a Bunny Database to the app.`);
	}
}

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
