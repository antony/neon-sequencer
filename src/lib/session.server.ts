import type { Cookies } from '@sveltejs/kit';
import { dev } from '$app/env';
import { SESSION_COOKIE, createSession } from './server/auth.ts';

/** Create a session for the user and set the session cookie. */
export async function startSession(cookies: Cookies, userId: string) {
	const { token, expires } = await createSession(userId);
	cookies.set(SESSION_COOKIE, token, {
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		secure: !dev,
		expires
	});
}
