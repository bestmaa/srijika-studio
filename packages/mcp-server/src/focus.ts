import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readProjectFocus, type SrijikaProjectFileSystem } from '@srijika/developer-engine';
import * as z from 'zod/v4';
import { backendTargetInput } from './context-schemas.js';

type Read = (
  work: (scope: { fs: SrijikaProjectFileSystem }) => Promise<unknown>,
) => Promise<CallToolResult>;

export function registerFocusTool(server: McpServer, backend: boolean, run: Read) {
  server.registerTool(
    'srijika_focus',
    {
      title: 'Find context for a task goal',
      description:
        'Rank project paths, owners, contracts, callers and tests for a natural-language goal. Returns compact rows within a token budget. Expand a result using its ID, the same goal and revision, and layer 2 for relationships, 3 for evidence or 4 for dependencies.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        goal: z.string().min(1).max(1024),
        app: z.string().min(1).max(514).optional(),
        target: backendTargetInput.optional(),
        tokens: z.number().int().min(256).max(16384).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().nonnegative().optional(),
        layer: z.number().int().min(1).max(4).optional(),
        expand: z.string().min(1).max(1024).optional(),
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      }),
    },
    ({ goal, ...options }) =>
      run(({ fs }) => {
        if (!backend && options.target)
          throw new Error('Choose a backend project to use a target.');
        return readProjectFocus(fs.root, goal, options);
      }),
  );
}
