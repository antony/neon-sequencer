import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/http.ts';
import { listConnections } from '#lib/server/connections.ts';
import type { RequestHandler } from './$types';

/** Providers with app-level availability and the user's connection status (never credentials). */
export const GET: RequestHandler = async (event) => json(await listConnections(requireUser(event).id));
