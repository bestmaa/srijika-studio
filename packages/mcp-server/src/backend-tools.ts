import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import {
  applyBackendEdit,
  planBackendEdit,
  queryBackend,
  type BackendEdit,
} from '@srijika/developer-engine';
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { findSrijikaWorkspaceRoot } from '@srijika/developer-engine';

export function registerBackendTools(server: McpServer, root: string) {
  const workspace = resolve(root);
  if (
    !['srijika.workspace.json', 'srijika.database.json'].some((file) =>
      existsSync(join(workspace, file)),
    )
  )
    return;
  const read = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  const change = z
    .object({
      resource: z.string().min(1).max(63),
      operation: z.string().max(63).optional(),
      policy: z.string().max(63).optional(),
      field: z.string().max(63).optional(),
      flag: z.enum(['filter', 'sort', 'required', 'writable', 'unique', 'private']).optional(),
      enabled: z.boolean(),
    })
    .strict();
  function edit(input: z.infer<typeof change>): BackendEdit {
    const result: BackendEdit = { resource: input.resource, enabled: input.enabled };
    for (const key of ['operation', 'policy', 'field', 'flag'] as const) {
      const v = input[key];
      if (v !== undefined) result[key] = v;
    }
    return result;
  }
  async function run(work: () => Promise<unknown>) {
    try {
      let containing: string | undefined;
      try {
        containing = await findSrijikaWorkspaceRoot(workspace);
      } catch (e) {
        if (!(e instanceof Error && e.message.startsWith('No srijika.workspace.json was found')))
          throw e;
      }
      if (containing && containing !== (await realpath(workspace)))
        throw new Error('Select the service workspace root for this MCP server.');
      const result = await work(),
        text = JSON.stringify(result);
      if (Buffer.byteLength(text) > 96 * 1024) throw new Error('Page too large. Reduce the limit.');
      return {
        content: [
          { type: 'text' as const, text: 'Backend result is in structuredContent.result.' },
        ],
        structuredContent: { result },
      };
    } catch (e) {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: e instanceof Error ? e.message.slice(0, 2048) : 'Backend request failed.',
          },
        ],
      };
    }
  }
  server.registerTool(
    'srijika_backend_inspect',
    {
      title: 'Inspect backend connections',
      description:
        'Search nodes or trace bounded, revisioned impact paths and affected tests in this workspace.',
      inputSchema: {
        node: z.string().max(256).optional(),
        search: z.string().max(160).optional(),
        direction: z.enum(['upstream', 'downstream']).default('downstream'),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().nonnegative().default(0),
        revision: z.string().length(64).optional(),
      },
      annotations: read,
    },
    ({ node, search, direction, limit, offset, revision }) =>
      run(() =>
        queryBackend(workspace, node, {
          direction,
          limit,
          offset,
          ...(search && { search }),
          ...(revision && { revision }),
        }),
      ),
  );
  server.registerTool(
    'srijika_backend_plan',
    {
      title: 'Preview a resource edit',
      description:
        'Get the diff, affected tests and revision-bound plan ID for a field flag or operation.',
      inputSchema: { change },
      annotations: read,
    },
    (input) => run(() => planBackendEdit(workspace, edit(input.change))),
  );
  server.registerTool(
    'srijika_backend_apply',
    {
      title: 'Apply a reviewed resource edit',
      description:
        'Apply the same change using its reviewed plan ID. Source changes invalidate the plan.',
      inputSchema: { change, planId: z.string().regex(/^[0-9a-f]{64}$/) },
      annotations: { ...read, readOnlyHint: false, idempotentHint: false },
    },
    (input) => run(() => applyBackendEdit(workspace, edit(input.change), input.planId)),
  );
}
