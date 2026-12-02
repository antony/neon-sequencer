import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { MUSIC_GUIDE, tools, type ToolContext } from './tools';

function buildServer(ctx: ToolContext) {
	const server = new McpServer({ name: 'neon-sequencer', version: '0.1.0' }, { instructions: MUSIC_GUIDE });
	for (const tool of tools) {
		server.registerTool(
			tool.name,
			{ description: tool.description, inputSchema: tool.inputSchema.shape },
			async (args: unknown) => {
				try {
					const result = await tool.run(ctx, tool.inputSchema.parse(args));
					return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
				} catch (e) {
					return { isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] };
				}
			}
		);
	}
	return server;
}

/** Stateless Streamable HTTP: a fresh server per request, scoped to the authenticated user. */
export async function handleMcpRequest(request: Request, userId: string): Promise<Response> {
	const server = buildServer({ userId, source: 'mcp' });
	const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
	await server.connect(transport);
	return transport.handleRequest(request);
}
