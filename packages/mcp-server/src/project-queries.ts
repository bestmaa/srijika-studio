import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  goalProgress,
  authorizeWorkQuery,
  type GoalProgressHost,
  type GoalProgressQuery,
  type WorkSession,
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

export interface GoalQueryOptions {
  queryGoals?: boolean;
  goalProgressHost?: GoalProgressHost;
}
type QueryOptions = ProjectQueryHost & GoalQueryOptions & { workSession?: WorkSession };

async function progress(root: string, query: GoalProgressQuery, options: QueryOptions) {
  const session = options.workSession;
  const scope = await session?.scope();
  const authorize =
    session && scope
      ? authorizeWorkQuery({ boundary: session.boundary, scope: () => scope })
      : options.authorizeQuery;
  const host = options.goalProgressHost;
  const read = () =>
    goalProgress(
      root,
      query,
      scope
        ? {
            ...host,
            permitted: async (target, mode) =>
              target.task === scope.task &&
              target.revision === scope.revision &&
              ((await host?.permitted?.(target, mode)) ?? true),
          }
        : host,
    );
  return authorize ? authorize({ root, capability: 'goals.progress' }, read) : read();
}

export function registerProjectQueries(server: McpServer, start: string, host: QueryOptions) {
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
  if (host.queryGoals === true)
    server.registerTool(
      'srijika_goal_progress',
      {
        description:
          'Summarize local goal evidence and blockers. Use nextOffset and pageRevision for more.',
        annotations,
        inputSchema: z.strictObject({
          ids: z
            .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
            .min(1)
            .max(32)
            .optional(),
          limit: z.number().int().min(1).max(32).optional(),
          offset: z.number().int().min(0).max(256).optional(),
          pageRevision: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
        }),
      },
      async ({ ids, limit, offset, pageRevision }) => {
        try {
          return response(
            await progress(
              root,
              {
                ...(ids && { ids }),
                ...(limit && { limit }),
                ...(offset && { offset }),
                ...(pageRevision && { pageRevision }),
              },
              host,
            ),
          );
        } catch {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Progress unavailable. Check read access and restart from the first page.',
              },
            ],
          };
        }
      },
    );
  return true;
}
