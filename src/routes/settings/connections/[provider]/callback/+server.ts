import { redirect } from '@sveltejs/kit';
import { timingSafeEqual } from 'node:crypto';
import { requireUser } from '#lib/server/http.ts';
import { config } from '#lib/server/config.ts';
import { OAUTH_COOKIE, freesound, getProvider, openValue, saveOAuth } from '#lib/server/connections.ts';
import type { RequestHandler } from './$types';

type State = { state: string; verifier: string; userId: string; provider: string; redirectUri: string };

const back = (provider: string, result: 'connected' | 'error', message?: string): never =>
	redirect(303, `/settings?${new URLSearchParams({ connection: provider, result, ...(message ? { message } : {}) })}`);

/** OAuth callback: check state, exchange the code (with the PKCE verifier) and store the tokens. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const provider = getProvider(event.params.provider);
	const sealed = event.cookies.get(OAUTH_COOKIE);
	event.cookies.delete(OAUTH_COOKIE, { path: `/settings/connections/${provider.id}` });
	const q = event.url.searchParams;
	if (q.get('error')) back(provider.id, 'error', q.get('error') === 'access_denied' ? 'You declined the connection.' : 'Freesound returned an error.');

	let saved: State;
	try {
		saved = openValue<State>(sealed ?? '');
	} catch {
		return back(provider.id, 'error', 'The sign-in session expired. Please try again.');
	}
	const state = q.get('state') ?? '';
	const sameState = state.length === saved.state.length && timingSafeEqual(Buffer.from(state), Buffer.from(saved.state));
	if (!sameState || saved.userId !== user.id || saved.provider !== provider.id || !q.get('code')) {
		back(provider.id, 'error', 'The sign-in could not be verified. Please try again.');
	}
	try {
		const tokens = await freesound.exchangeCode({
			clientId: config.freesound.clientId!,
			clientSecret: config.freesound.clientSecret,
			code: q.get('code')!,
			redirectUri: saved.redirectUri,
			verifier: saved.verifier
		});
		await saveOAuth(user.id, provider.id, tokens);
	} catch (e) {
		console.error('freesound oauth exchange failed', e);
		back(provider.id, 'error', 'Could not finish connecting to Freesound. Please try again.');
	}
	return back(provider.id, 'connected');
};
