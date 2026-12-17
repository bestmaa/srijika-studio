import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { applyBackendEdit, planBackendEdit } from '@srijika/developer-engine';
import { validSelection } from './backend-inspection.js';
import { backendTargetInput } from './context-schemas.js';
import { backendScope, scopeFailure } from './backend-scope.js';

const resource = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/u);
const name = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const flag = z.enum(['filter', 'sort', 'required', 'writable', 'unique', 'private']);
const preview = z.strictObject({
  target: backendTargetInput.optional(),
  revision: digest.optional(),
  change: z.union([
    z.strictObject({ resource, field: resource, flag, enabled: z.boolean() }),
    z.strictObject({ resource, operation: name, policy: name, enabled: z.literal(true) }),
    z.strictObject({ resource, operation: name, enabled: z.literal(false) }),
  ]),
});
const apply = preview.extend({ planId: digest });

const reasons = new Set([
  'Architecture-only projects are read-only.',
  'Edit the native resource declaration manually and run backend ir --target python.',
  'Stale graph revision.',
  'Stale change plan. Review the current declaration.',
  'The selected backend changed. Reopen the API before editing.',
  'Source changed before apply.',
  'Unknown resource.',
  'Unknown field.',
  'Unknown operation.',
  'This edit would remove comments. Edit the declaration manually.',
  'Edit exceeds the supported preview size.',
]);

function failure(error: unknown) {
  if (error instanceof Error && reasons.has(error.message)) return error.message;
  return (
    scopeFailure(error) ??
    'Cannot safely edit this declaration. Check the project, bindings and selected operation locally.'
  );
}

export function registerBackendEdits(server: McpServer, workspace: string) {
  async function run(input: z.infer<typeof preview>, planId?: string) {
    try {
      const project = await backendScope(workspace, input.target);
      if (project.mode === 'architecture-only')
        throw new Error('Architecture-only projects are read-only.');
      const scope = {
        ...project,
        allowSource: validSelection,
        ...(input.revision && { revision: input.revision }),
      };
      const result =
        planId !== undefined
          ? await applyBackendEdit(workspace, input.change, planId, scope)
          : await planBackendEdit(workspace, input.change, scope);
      if (Buffer.byteLength(JSON.stringify(result)) > 96 * 1024)
        throw new Error('Edit exceeds the supported preview size.');
      return {
        content: [
          { type: 'text' as const, text: 'Backend result is in structuredContent.result.' },
        ],
        structuredContent: { result },
      };
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: failure(error) }] };
    }
  }
  const read = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  server.registerTool(
    'srijika_backend_plan',
    {
      title: 'Preview a resource edit',
      description:
        'Read the declaration diff and affected tests at an optional revision. Select a target for multi-target APIs. Architecture-only projects are read-only.',
      inputSchema: preview,
      annotations: read,
    },
    (input) => run(input),
  );
  server.registerTool(
    'srijika_backend_apply',
    {
      title: 'Apply a reviewed resource edit',
      description:
        'Repeat the reviewed change and target with the plan ID. Changes to the workspace, source or graph invalidate the plan. Only declarative edits are supported.',
      inputSchema: apply,
      annotations: { ...read, readOnlyHint: false, idempotentHint: false },
    },
    (input) => run(input, input.planId),
  );
}
