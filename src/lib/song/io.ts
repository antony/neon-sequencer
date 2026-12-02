import YAML from 'yaml';
import { SongSchema, type Song } from './schema';

/** Parse a song from JSON or YAML text. Validates and fills defaults. */
export function parseSongFile(text: string): Song {
	const trimmed = text.trim();
	const data = trimmed.startsWith('{') ? JSON.parse(trimmed) : YAML.parse(trimmed);
	return SongSchema.parse(data);
}

export function serializeSong(song: Song, format: 'json' | 'yaml'): string {
	if (format === 'yaml') {
		// Keep notes compact (one flow-style map per note) so YAML files stay readable.
		const doc = new YAML.Document(song);
		YAML.visit(doc, {
			Map(_, node, path) {
				const parent = path[path.length - 1];
				const grand = path[path.length - 2];
				if (YAML.isSeq(parent) && YAML.isPair(grand) && String((grand.key as YAML.Scalar)?.value) === 'notes') {
					node.flow = true;
				}
			}
		});
		return doc.toString({ lineWidth: 0 });
	}
	return JSON.stringify(song, null, 2);
}
