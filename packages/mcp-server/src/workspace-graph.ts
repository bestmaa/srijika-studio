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
import {
  ContextRequestError,
  focusedWorkspaceContext,
  loadWorkspaceGraph,
  workspaceGraphPage,
} from '@srijika/developer-engine';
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
const compactItem = z.object({
  id: z.string(),
  owner: z.string(),
  kind: z.string(),
  file: z.string(),
  line: z.number(),
  via: z.string().optional(),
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
        'List a mixed workspace graph or trace a qualified node to callers and tests. Use compact with a token limit for a focused trace or traceStorage for request-to-adapter paths. Repeat the node, direction and revision on subsequent pages.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        node: z.string().min(1).max(2048).optional(),
        compact: z.boolean().optional(),
        tokens: z.number().int().min(256).max(24000).optional(),
        traceStorage: z.enum(['forward', 'reverse']).optional(),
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
        traceStorage: z.enum(['forward', 'reverse']).optional(),
        unresolved: z.boolean().optional(),
        withheld: z.number().int().nonnegative().optional(),
        nodeCount: z.number().optional(),
        edgeCount: z.number().optional(),
        node: z.string().optional(),
        total: z.number().optional(),
        tests: z.number().optional(),
        truncated: z.boolean().optional(),
        offset: z.number(),
        nextOffset: z.number().nullable(),
        items: z.array(z.union([node, edge, compactItem])),
      }),
    },
    async (query) => {
      try {
        if (query.compact && query.traceStorage)
          throw new ContextRequestError(
            'Use traceStorage without compact to include hop evidence.',
          );
        if (!query.compact && query.tokens !== undefined)
          throw new ContextRequestError('Use tokens with compact.');
        const graph = await loadWorkspaceGraph(root);
        const page = query.compact
          ? focusedWorkspaceContext(graph, { ...query, tokens: query.tokens ?? 1500 })
          : workspaceGraphPage(graph, query);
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
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text:
                error instanceof ContextRequestError
                  ? error.message
                  : 'Check the mixed workspace, qualified node and page. Repeat the first page after edits.',
            },
          ],
        };
      }
    },
  );
}
