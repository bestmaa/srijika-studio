import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { projectProviders } from '@srijika/developer-engine';
export interface ProviderOptions {
  providerApproval?: string;
  providerWork?: boolean;
  providerPermitted?: () => boolean | Promise<boolean>;
}
export function registerProviderTools(server: McpServer, root: string, options: ProviderOptions) {
  const host = projectProviders(root, options.providerPermitted);
  const fail = () => ({
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: 'Provider unavailable. Review the local plan, session permissions and runtime.',
      },
    ],
  });
  const success = (value: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  });
  server.registerTool(
    'srijika_provider_list',
    {
      description: 'List declared optional operations without running code.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return success(await host.list());
      } catch {
        return fail();
      }
    },
  );
  server.registerTool(
    'srijika_provider',
    {
      description:
        'Preview an optional operation or run the exact operation previously approved by the host. Mandatory checks remain separate.',
      inputSchema: z.strictObject({
        name: z.string().max(74),
        subject: z.string().max(64),
        run: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ name, subject, run }, { signal }) => {
      try {
        if (!run) return success(await host.preview({ name, subject }));
        if (!options.providerApproval) return fail();
        return success(
          await host.run(
            { name, subject },
            {
              signal,
              approval: options.providerApproval,
              readOnly: !options.providerWork,
              ...(options.providerPermitted && { permitted: options.providerPermitted }),
            },
          ),
        );
      } catch {
        return fail();
      }
    },
  );
}
