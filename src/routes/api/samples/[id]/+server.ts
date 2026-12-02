import { error } from '@sveltejs/kit';
import { deleteSample, getSampleAudio } from '#lib/server/samples.ts';
import { requireUser } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const audio = await getSampleAudio(requireUser(event).id, event.params.id);
	if (!audio) error(404, 'Sample not found');
	return new Response(audio.data as BodyInit, {
		headers: { 'content-type': audio.contentType, 'cache-control': 'private, max-age=31536000, immutable' }
	});
};

export const DELETE: RequestHandler = async (event) => {
	await deleteSample(requireUser(event).id, event.params.id);
	return new Response(null, { status: 204 });
};
