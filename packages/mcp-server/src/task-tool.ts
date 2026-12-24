import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  discloseGraph,
  disclosurePolicy,
  loadProjectImpact,
  taskBrief,
  type SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import * as z from 'zod/v4';
import { inspectGraph, inspectionFailure, validSelection } from './backend-inspection.js';
import { backendTargetInput } from './context-schemas.js';

type Read = (
  work: (scope: { fs: SrijikaProjectFileSystem }) => Promise<unknown>,
) => Promise<CallToolResult>;

export function registerTaskTool(server: McpServer, backend: boolean, run: Read) {
  server.registerTool(
    'srijika_task',
    {
      description:
        'Find the owner, contracts, callers, test scope and warnings. Continue with nextOffset and revision.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        selector: z.string().min(1).max(1024),
        target: backendTargetInput.optional(),
        tokens: z.number().int().min(256).max(16384).default(1500),
        offset: z.number().int().nonnegative().default(0),
        revision: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
      }),
    },
    ({ selector, target, tokens, offset, revision }) =>
      run(async ({ fs }) => {
        const policy = await disclosurePolicy(fs.root);
        if (!policy.allowsText(selector)) throw new Error('Task selector withheld.');
        const options = { tokens, offset, ...(revision && { revision }) };
        if (!backend) {
          if (target) throw new Error('Choose a backend project to use a target.');
          const { graph, withheld } = discloseGraph(
            (await loadProjectImpact(fs.root)).graph,
            policy,
          );
          return taskBrief(graph, selector, { ...options, filtered: withheld > 0 });
        }
        if (!validSelection(selector))
          throw new Error('Select a graph ID, a project path or a route.');
        const result = await inspectGraph(fs.root, target).catch((error: unknown) => {
          throw new Error(inspectionFailure(error), { cause: error });
        });
        const { graph, withheld } = discloseGraph(result.graph, policy);
        return taskBrief(graph, selector, {
          ...options,
          filtered: result.filtered || withheld > 0,
        });
      }),
  );
}
