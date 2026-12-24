import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { discoverWorkspaceApps, workspaceMarkers } from '@srijika/developer-engine';
import * as z from 'zod/v4';
import { validSelection } from './backend-inspection.js';

export function registerWorkspaceDiscovery(server: McpServer, root: string) {
  const project = resolve(root);
  const marker = workspaceMarkers.find(([, file]) => existsSync(join(project, file)));
  if (marker && marker[0] !== 'workspace') return;

  server.registerTool(
    'srijika_workspace_discover',
    {
      title: 'Find project roots',
      description:
        'List marked apps below the connected root. On a mixed registry select one ID in srijika_context. Otherwise reconnect with --project.',
      inputSchema: z.strictObject({}),
      outputSchema: z.object({
        source: z.enum(['scan', 'workspace', 'service', 'mixed']),
        apps: z.array(
          z.object({
            id: z.string(),
            root: z.string(),
            kind: z.string(),
            databaseRef: z.string().optional(),
            mount: z.string().optional(),
            members: z
              .array(z.object({ id: z.string(), root: z.string(), kind: z.string() }))
              .optional(),
          }),
        ),
        guidance: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const { source, apps } = await discoverWorkspaceApps(project);
        if (
          source === 'project' ||
          apps.some(
            ({ id, root, members, databaseRef, mount }) =>
              !validSelection(id) ||
              !validSelection(root) ||
              (databaseRef && !validSelection(databaseRef)) ||
              (mount && !validSelection(mount)) ||
              members?.some((m) => !validSelection(m.id) || !validSelection(m.root)),
          ) ||
          Buffer.byteLength(JSON.stringify(apps)) > 92 * 1024
        )
          throw new Error('Reconnect to the project root.');
        const guidance =
          source === 'mixed'
            ? 'Set app to one registered ID in srijika_context. Choose the service ID for its full graph.'
            : source === 'service'
              ? 'Use the service workspace root and workspace-relative file selectors.'
              : apps.length
                ? 'Choose one app. Reconnect with --project set to its root relative to this directory.'
                : 'No marked Srijika apps found. Check --project and reconnect to a marked project root.';
        return {
          content: [{ type: 'text', text: guidance }],
          structuredContent: { source, apps, guidance },
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Cannot discover apps safely. Check the directory and workspace manifest or reconnect with --project set to a marked app root.',
            },
          ],
        };
      }
    },
  );
}
