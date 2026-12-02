import Anthropic from '@anthropic-ai/sdk';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { config } from './config';
import { MUSIC_GUIDE, tools, type ToolContext } from './tools';

export interface ChatTurn {
	role: 'user' | 'assistant';
	text: string;
}

export class AssistantUnavailableError extends Error {}

/** Throws AssistantUnavailableError if the assistant can't run (checked before streaming starts). */
export function assertAssistantAvailable() {
	if (!config.anthropicApiKey) {
		throw new AssistantUnavailableError('The assistant needs a Claude API key. Set ANTHROPIC_API_KEY and restart the server.');
	}
}

let client: Anthropic | undefined;

/**
 * In-app prompt box. Runs Claude with the same tools the MCP endpoint exposes,
 * scoped to the user and the open project. Song edits reach the editor through
 * the normal event stream, so this only needs to return Claude's final reply.
 */
export async function runAssistant(
	userId: string,
	projectId: string,
	history: ChatTurn[],
	prompt: string,
	extraContext?: string
): Promise<{ reply: string; toolCalls: string[] }> {
	assertAssistantAvailable();
	client ??= new Anthropic({ apiKey: config.anthropicApiKey });

	const ctx: ToolContext = { userId, source: 'assistant' };
	const toolCalls: string[] = [];
	const runnable = tools.map((t) =>
		betaZodTool({
			name: t.name,
			description: t.description,
			inputSchema: t.inputSchema,
			run: async (input) => {
				toolCalls.push(t.name);
				try {
					return JSON.stringify(await t.run(ctx, input));
				} catch (e) {
					// Returned as text so Claude can read the error and correct itself.
					return `Error: ${e instanceof Error ? e.message : String(e)}`;
				}
			}
		})
	);

	const userText = [
		`The user has project ${projectId} open in the editor. Edit that project unless they ask otherwise.`,
		extraContext,
		prompt
	]
		.filter(Boolean)
		.join('\n\n');

	const run = client.beta.messages.toolRunner({
		model: config.anthropicModel,
		max_tokens: 16000,
		max_iterations: 30,
		output_config: { effort: 'medium' },
		betas: ['server-side-fallback-2026-07-01'],
		fallbacks: 'default',
		system: MUSIC_GUIDE,
		tools: runnable,
		messages: [
			...history.slice(-12).map((t) => ({ role: t.role, content: t.text })),
			{ role: 'user' as const, content: userText }
		]
	});

	let final: Awaited<typeof run>;
	try {
		final = await run;
	} catch (e) {
		if (e instanceof Anthropic.AuthenticationError) {
			throw new AssistantUnavailableError('The Claude API key was rejected. Check ANTHROPIC_API_KEY in .env.');
		}
		throw e;
	}

	if (final.stop_reason === 'refusal') {
		return { reply: 'Claude declined that request.', toolCalls };
	}
	const reply = final.content
		.filter((b) => b.type === 'text')
		.map((b) => (b as { text: string }).text)
		.join('\n')
		.trim();
	return { reply: reply || 'Done.', toolCalls };
}
