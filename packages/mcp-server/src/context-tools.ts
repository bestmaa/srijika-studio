import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  findSrijikaWorkspaceRoot,
  readContextPage,
  workspaceMarkerKind,
  workspaceMarkers,
  loadProjectImpact,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import {
  contextInput,
  contextOutput,
  checkInput,
  checkOutput,
  previewInput,
  previewOutput,
} from './context-schemas';
import { inspectGraph, inspectionFailure, validSelection } from './backend-inspection.js';
import { scopedChecks, preview, type Kind } from './project-checks';
import { registerTaskTool } from './task-tool.js';

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function registerContextTools(server: McpServer, root: string) {
  const project = resolve(root);
  const marker = workspaceMarkers.find(([, file]) => existsSync(join(project, file)));
  if (!marker) return;
  const [kind, file] = marker;
  const backend = kind === 'workspace' || kind === 'api';

  async function run(
    work: (scope: { fs: SrijikaProjectFileSystem; kind: Kind }) => Promise<unknown>,
  ) {
    try {
      const fs = await SrijikaProjectFileSystem.open(project);
      if (!(await fs.isRegularFile(file)) || (await workspaceMarkerKind(fs)) !== kind)
        throw new Error('Project marker changed. Reconnect to the project root.');
      if (backend) {
        const parent = await findSrijikaWorkspaceRoot(fs.root).catch((e: unknown) => {
          if (e instanceof Error && e.message.startsWith('No srijika.workspace.json was found'))
            return;
          throw e;
        });
        if (parent && parent !== fs.root)
          throw new Error('Select the service workspace root for this MCP server.');
      }
      const result = await work({ fs, kind });
      if (Buffer.byteLength(JSON.stringify(result)) > 96 * 1024)
        throw new Error('Page too large. Reduce the limit.');
      return {
        content: [
          { type: 'text' as const, text: 'Read-only project result in structuredContent.result.' },
        ],
        structuredContent: { result },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Project request failed.';
      const text =
        error instanceof Error && 'code' in error && String(error.code).startsWith('E')
          ? 'Cannot read this project. Check the selected root and required files.'
          : message.replaceAll(project, '.').slice(0, 1024);
      return { isError: true, content: [{ type: 'text' as const, text }] };
    }
  }

  registerTaskTool(server, backend, run);

  server.registerTool(
    'srijika_context',
    {
      title: 'Trace a change',
      description:
        'Rank dependencies, affected callers and tests for a graph ID, file, resource or route. Use the first revision for later pages. Evidence includes local source excerpts. Set delta to new to save a page or pass its receipt.',
      annotations,
      inputSchema: contextInput,
      outputSchema: contextOutput,
    },
    ({
      selector,
      compact,
      compactV2,
      evidence,
      delta,
      budget,
      tokens,
      rank,
      limit,
      offset,
      depth,
      bytes,
      revision,
      target,
    }) =>
      run(async ({ fs }) => {
        const options = {
          compact,
          compactV2,
          evidence,
          ...(delta !== undefined && { delta }),
          ...(budget !== undefined && { budget }),
          ...(tokens !== undefined && { tokens }),
          rank,
          limit,
          offset,
          depth,
          bytes,
          ...(revision ? { revision } : {}),
        };
        if (!backend) {
          if (target) throw new Error('Select a backend project to use a backend target.');
          return readContextPage(
            fs.root,
            (await loadProjectImpact(fs.root)).graph,
            selector,
            options,
          );
        }
        if (!validSelection(selector))
          throw new Error('Select a graph ID, a project path or a route.');
        try {
          const result = await inspectGraph(fs.root, target);
          return await readContextPage(fs.root, result.graph, selector, {
            ...options,
            ...(result.details && { backend: result.backend }),
          });
        } catch (error) {
          if (error instanceof Error && error.message === 'Use --evidence with a field ID.')
            throw new Error('Use evidence with a field ID.', { cause: error });
          throw new Error(inspectionFailure(error), { cause: error });
        }
      }),
  );

  server.registerTool(
    'srijika_project_checks',
    {
      title: 'Check saved project files',
      description:
        'Check saved sources. For React, use code for ownership, visual for TSX v1 compatibility, or all for both. Optional exact project-relative file filter. For service workspaces, set app to api.',
      annotations,
      inputSchema: checkInput,
      outputSchema: checkOutput,
    },
    (request) => run((scope) => scopedChecks(scope, request)),
  );

  if (backend)
    server.registerTool(
      'srijika_preview',
      {
        title: 'Review backend changes',
        description:
          'Preview module files or database setup offline. Pass expectedPlanId to reject changes since the previous review.',
        annotations,
        inputSchema: previewInput,
        outputSchema: previewOutput,
      },
      (request) => run((scope) => preview(scope, request)),
    );
}
