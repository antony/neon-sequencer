import { error, redirect } from '@sveltejs/kit';
import { dev } from '$app/env';
import { requireUser } from '#lib/server/http.ts';
import { config } from '#lib/server/config.ts';
import { OAUTH_COOKIE, freesound, getProvider, sealValue } from '#lib/server/connections.ts';
import { FreesoundClient } from '#lib/server/providers/freesound.ts';
import type { RequestHandler } from './$types';

/** Start "Connect Freesound": PKCE + state kept in an encrypted, short-lived cookie. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const provider = getProvider(event.params.provider);
	if (!config.freesound.clientId) error(400, 'Connecting a Freesound account is not set up on this server (FREESOUND_CLIENT_ID).');
	const { verifier, challenge, state } = FreesoundClient.pkce();
	const redirectUri = `${event.url.origin}/settings/connections/${provider.id}/callback`;
	event.cookies.set(OAUTH_COOKIE, sealValue({ state, verifier, userId: user.id, provider: provider.id, redirectUri }), {
		path: `/settings/connections/${provider.id}`,
		httpOnly: true,
		sameSite: 'lax',
		secure: !dev,
		maxAge: 600
	});
	const authorize = freesound.authorizeUrl({ clientId: config.freesound.clientId, redirectUri, state, challenge });
	// SvelteKit 3 blocks external redirects unless the destination origin is allow-listed.
	// The URL is built from server config, never from request input.
	redirect(302, authorize, { external: [new URL(authorize).origin] });
};
