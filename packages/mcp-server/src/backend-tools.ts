import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { backendMarkers } from './backend-scope.js';
import { registerBackendEdits } from './backend-edits.js';
import { inspectPage, inspectionFailure } from './backend-inspection.js';
import { backendTargetInput } from './context-schemas.js';

const request = z.strictObject({
  node: z.string().min(1).max(1024).optional(),
  search: z.string().min(1).max(160).optional(),
  target: backendTargetInput.optional(),
  view: z.enum(['graph', 'owner', 'tests']).default('graph'),
  direction: z.enum(['upstream', 'downstream']).default('downstream'),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().nonnegative().default(0),
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  bytes: z.number().int().min(1024).max(98304).default(16384),
});

export function registerBackendTools(server: McpServer, root: string) {
  const workspace = resolve(root);
  if (!backendMarkers.some((file) => existsSync(join(workspace, file)))) return false;
  server.registerTool(
    'srijika_backend_inspect',
    {
      title: 'Inspect backend connections',
      description:
        'Read-only. Search graph IDs or select a node and choose graph, owner or tests. Pass target for language details and retain revision across pages.',
      inputSchema: request,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const result = await inspectPage(workspace, input);
        if (Buffer.byteLength(JSON.stringify(result)) > input.bytes)
          return {
            isError: true,
            content: [{ type: 'text' as const, text: 'Increase bytes to fit the next result.' }],
          };
        return {
          content: [
            { type: 'text' as const, text: 'Backend result is in structuredContent.result.' },
          ],
          structuredContent: { result },
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: inspectionFailure(error) }],
        };
      }
    },
  );
  registerBackendEdits(server, workspace);
  return true;
}
