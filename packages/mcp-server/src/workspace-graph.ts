import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { loadWorkspaceGraph, workspaceGraphPage } from '@srijika/developer-engine';
import * as z from 'zod/v4';

// Tool registration is synchronous. This bounded probe controls visibility
// only. Every call reopens and validates the entire registry.
function hasMixedRegistry(root: string) {
  const file = join(root, 'srijika.workspace.json');
  const limit = 256 * 1024;
  try {
    const info = lstatSync(file);
    if (
      !info.isFile() ||
      info.size > limit ||
      lstatSync(root).isSymbolicLink() ||
      (process.platform !== 'win32' && realpathSync(root) !== root)
    )
      return false;
    const fd = openSync(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      const opened = fstatSync(fd);
      if (
        !opened.isFile() ||
        opened.size !== info.size ||
        opened.ino !== info.ino ||
        opened.dev !== info.dev
      )
        return false;
      const buffer = Buffer.alloc(opened.size);
      if (readSync(fd, buffer) !== buffer.length) return false;
      const data: unknown = JSON.parse(buffer.toString());
      return data !== null && typeof data === 'object' && 'version' in data && data.version === 3;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

const location = z.object({
  file: z.string(),
  line: z.number(),
  column: z.number(),
  start: z.number().optional(),
  end: z.number().optional(),
});
const node = z.object({
  id: z.string(),
  app: z.string(),
  kind: z.string(),
  label: z.string(),
  location,
});
const edge = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.string(),
  reason: z.string(),
  certainty: z.enum(['observed', 'inferred', 'unknown']),
  revision: z.string(),
  location,
});

export function registerWorkspaceGraph(server: McpServer, start: string) {
  const root = resolve(start);
  if (!hasMixedRegistry(root)) return;
  server.registerTool(
    'srijika_workspace_graph',
    {
      title: 'Trace workspace dependencies',
      description:
        'List a mixed workspace graph or trace a qualified node to callers and tests. Repeat the node and revision on subsequent pages.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        node: z.string().min(1).max(2048).optional(),
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      outputSchema: z.object({
        version: z.literal(1),
        revision: z.string(),
        requiresFullVerification: z.boolean(),
        withheld: z.number().int().nonnegative().optional(),
        nodeCount: z.number(),
        edgeCount: z.number(),
        offset: z.number(),
        nextOffset: z.number().nullable(),
        items: z.array(z.union([node, edge])),
      }),
    },
    async (query) => {
      try {
        const page = workspaceGraphPage(await loadWorkspaceGraph(root), query);
        return {
          structuredContent: page,
          content: [
            {
              type: 'text' as const,
              text: page.requiresFullVerification
                ? 'Incomplete graph. Run full verification.'
                : 'See structuredContent for workspace dependencies.',
            },
          ],
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: 'Check the mixed workspace, qualified node and page. Repeat the first page after edits.',
            },
          ],
        };
      }
    },
  );
}
