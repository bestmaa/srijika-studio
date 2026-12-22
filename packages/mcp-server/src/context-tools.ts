import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  findSrijikaWorkspaceRoot,
  focusView,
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

const markers = [
  ['browser', 'srijika.browser.json'],
  ['react', 'srijika.config.json'],
  ['workspace', 'srijika.workspace.json'],
  ['api', 'srijika.database.json'],
  ['api', 'srijika.backend.json'],
  ['api', 'srijika.bindings.json'],
  ['api', 'srijika.rust.json'],
  ['api', 'srijika.go.json'],
  ['api', 'srijika.python.json'],
] as const;
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function registerContextTools(server: McpServer, root: string) {
  const project = resolve(root);
  const marker = markers.find(([, file]) => existsSync(join(project, file)));
  if (!marker) return;
  const [kind, file] = marker;
  const backend = kind === 'workspace' || kind === 'api';

  async function run(
    work: (scope: { fs: SrijikaProjectFileSystem; kind: Kind }) => Promise<unknown>,
  ) {
    try {
      const fs = await SrijikaProjectFileSystem.open(project);
      if (!(await fs.isRegularFile(file)))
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

  server.registerTool(
    'srijika_context',
    {
      title: 'Trace a change',
      description:
        'Rank dependencies, affected callers and tests for a graph ID, file, resource or route. Use the first revision for later pages.',
      annotations,
      inputSchema: contextInput,
      outputSchema: contextOutput,
    },
    ({ selector, compact, tokens, rank, limit, offset, depth, bytes, revision, target }) =>
      run(async ({ fs }) => {
        const options = {
          compact,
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
          return focusView((await loadProjectImpact(fs.root)).graph, selector, options);
        }
        if (!validSelection(selector))
          throw new Error('Select a graph ID, a project path or a route.');
        try {
          const result = await inspectGraph(fs.root, target);
          return focusView(result.graph, selector, {
            ...options,
            ...(result.details && { backend: result.backend }),
          });
        } catch (error) {
          throw new Error(inspectionFailure(error), { cause: error });
        }
      }),
  );

  server.registerTool(
    'srijika_project_checks',
    {
      title: 'Check saved project files',
      description:
        'Check a profile with an optional exact project-relative file filter. Service workspaces require app set to api.',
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
