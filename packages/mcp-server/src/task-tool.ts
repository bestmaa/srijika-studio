import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  loadProjectImpact,
  readTaskProfile,
  type SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import * as z from 'zod/v4';
import { inspectGraph, inspectionFailure, validSelection } from './backend-inspection.js';
import { backendTargetInput, sessionInput } from './context-schemas.js';

type Read = (
  work: (scope: { fs: SrijikaProjectFileSystem }) => Promise<unknown>,
) => Promise<CallToolResult>;

export function registerTaskTool(
  server: McpServer,
  backend: boolean,
  run: Read,
  connection: string,
) {
  server.registerTool(
    'srijika_task',
    {
      description:
        'Find owners, callers, tests and warnings. Use profile auto for budgeted compact facts. Continue with nextOffset and revision.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        ...sessionInput,
        selector: z.string().min(1).max(1024),
        target: backendTargetInput.optional(),
        profile: z.literal('auto').optional(),
        tokens: z.number().int().min(256).max(16384).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        evidence: z.boolean().optional(),
        offset: z.number().int().nonnegative().default(0),
        revision: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
      }),
    },
    ({ selector, target, session, ack, profile, tokens, limit, evidence, offset, revision }) =>
      run(async ({ fs }) => {
        const reuse = { session, ack, scope: ['mcp', connection, target] };
        const options = {
          offset,
          ...(profile !== undefined && { profile }),
          ...(tokens !== undefined && { tokens }),
          ...(limit !== undefined && { limit }),
          ...(evidence !== undefined && { evidence }),
          ...(revision !== undefined && { revision }),
        };
        if (!backend) {
          if (target) throw new Error('Choose a backend project to use a target.');
          const { graph } = await loadProjectImpact(fs.root);
          return readTaskProfile(fs.root, graph, selector, options, reuse);
        }
        if (!validSelection(selector))
          throw new Error('Select a graph ID, a project path or a route.');
        const result = await inspectGraph(fs.root, target).catch((error: unknown) => {
          throw new Error(inspectionFailure(error), { cause: error });
        });
        return readTaskProfile(
          fs.root,
          result.graph,
          selector,
          {
            ...options,
            filtered: result.filtered,
          },
          { ...reuse, scope: [...reuse.scope, result.backend.target, result.backend.mode] },
        );
      }),
  );
}
