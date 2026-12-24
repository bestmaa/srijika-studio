import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  projectCapabilities,
  projectQueries,
  workspaceMarkers,
  type ProjectQueryHost,
} from '@srijika/developer-engine';
import * as z from 'zod/v4';

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
function response(result: object) {
  return {
    content: [
      {
        type: 'text' as const,
        text: 'Read structuredContent.result. Check each item before using its page.',
      },
    ],
    structuredContent: { result },
  };
}

export function registerProjectQueries(server: McpServer, start: string, host: ProjectQueryHost) {
  const root = resolve(start);
  const marker = host.authorizeQuery
    ? undefined
    : workspaceMarkers.find(([, file]) => existsSync(join(root, file)))?.[0];
  if (!marker && !host.authorizeQuery) return false;
  const options = { ...host, connection: randomUUID(), ...(marker && { marker }) };
  server.registerTool(
    'srijika_capabilities',
    {
      description: 'List project read capabilities, query IDs, budgets and host permissions.',
      inputSchema: z.strictObject({}),
      annotations,
    },
    async () => response(await projectCapabilities(root, options)),
  );
  server.registerTool(
    'srijika_query',
    {
      description:
        'Read up to six independent pages. Supply id from srijika_capabilities and optional selector, profile, limit, bytes, offset, revision, session and ack. Never runs tests.',
      // Validate each entry in the shared dispatcher to preserve valid siblings.
      inputSchema: z.strictObject({ queries: z.array(z.unknown()) }),
      annotations,
    },
    async ({ queries }) => response(await projectQueries(root, queries, options)),
  );
  return true;
}
