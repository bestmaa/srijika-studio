import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  readLiveContext,
  readContextPage,
  readContextPath,
  readContextLayer,
  ContextRequestError,
  type BackendImpactGraph,
  type ContextRequest,
  resolveContextSelection,
  workspaceMarkerKind,
  workspaceMarkers,
  loadProjectImpact,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import {
  contextInput,
  workspaceContextInput,
  contextOutput,
  checkInput,
  checkOutput,
  previewInput,
  previewOutput,
} from './context-schemas';
import { inspectGraph, inspectionFailure, validSelection } from './backend-inspection.js';
import { scopedChecks, preview, type Kind } from './project-checks';
import { registerFocusTool } from './focus.js';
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

  const connection = randomUUID();
  registerTaskTool(server, backend, run, connection);
  registerFocusTool(server, backend, run);

  server.registerTool(
    'srijika_context',
    {
      title: 'Trace a change',
      description:
        'Rank dependencies, affected callers and tests for a graph ID, file, resource or route. Use the first revision for later pages or expand one item ID with the original selector and revision. Layer 1 is Compact V2. Expand one item at layer 2 for ownership, 3 for source or 4 for dependencies. Set estimate for cost only, quality for gaps. Evidence includes local source excerpts. Set delta to new to save a page or pass its receipt. For sessions supply ack only for a retained full page.',
      annotations,
      inputSchema: kind === 'workspace' ? workspaceContextInput : contextInput,
      outputSchema: contextOutput,
    },
    (request) =>
      run(async ({ fs }) => {
        const {
          selector,
          compact,
          compactV2,
          evidence,
          quality,
          expand,
          layer,
          estimate,
          deepDepth,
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
        } = request;
        const app = 'app' in request && typeof request.app === 'string' ? request.app : undefined;
        const selected = app ? await resolveContextSelection(fs.root, app) : undefined;
        if (selected && (selected.source !== 'mixed' || !validSelection(app!)))
          throw new Error('Use app only with a registered mixed workspace ID.');
        const root = selected?.root ?? fs.root;
        const inspectBackend = selected
          ? selected.kind === 'api' || selected.kind === 'service'
          : backend;
        if (request.live) {
          if (
            target ||
            request.session !== undefined ||
            layer !== undefined ||
            expand !== undefined ||
            estimate !== undefined ||
            deepDepth !== undefined ||
            delta !== undefined ||
            compact ||
            quality ||
            evidence ||
            budget !== undefined ||
            depth !== 8 ||
            bytes !== 16384 ||
            offset !== 0 ||
            rank !== 'relevance' ||
            selected?.kind === 'package'
          )
            throw new Error(
              'Use live with a compact selector, limit, tokens, revision and optional ack only.',
            );
          return readLiveContext(root, {
            selector,
            ...(revision !== undefined && { revision }),
            ...(tokens !== undefined && { tokens }),
            ...(limit !== undefined && { limit }),
            ...(request.ack !== undefined && { ack: request.ack }),
          });
        }
        const session = {
          session: request.session,
          ack: request.ack,
          scope: ['mcp', connection, app, target, selected?.kind ?? kind],
        };
        const options = {
          compact,
          compactV2,
          evidence,
          quality,
          ...(delta !== undefined && { delta }),
          ...(budget !== undefined && { budget }),
          ...(tokens !== undefined && { tokens }),
          rank,
          ...(limit !== undefined && { limit }),
          offset,
          depth,
          bytes,
          ...(revision ? { revision } : {}),
        };
        function read(graph: BackendImpactGraph, query: ContextRequest) {
          if (layer !== undefined) {
            if (request.session !== undefined || request.ack !== undefined)
              throw new ContextRequestError('Use layers without session or ack.');
            return readContextLayer(root, graph, selector, {
              ...query,
              layer,
              ...(estimate !== undefined && { estimate }),
              ...(expand !== undefined && { expand }),
              ...(deepDepth !== undefined && { deepDepth }),
            });
          }
          if (estimate !== undefined || deepDepth !== undefined)
            throw new ContextRequestError('Choose a layer first.');
          return expand !== undefined
            ? readContextPath(root, graph, selector, expand, query, session)
            : readContextPage(root, graph, selector, query, session);
        }
        if (!inspectBackend) {
          if (target) throw new Error('Select a backend project to use a backend target.');
          const { graph } = await loadProjectImpact(root, undefined, {
            sourcePackage: selected?.kind === 'package',
          });
          return read(graph, options);
        }
        if (!validSelection(selector))
          throw new Error('Select a graph ID, a project path or a route.');
        try {
          const result = await inspectGraph(root, target);
          return await read(result.graph, {
            ...options,
            restricted: result.filtered,
            ...(result.details && { backend: result.backend }),
          });
        } catch (error) {
          if (error instanceof ContextRequestError) throw error;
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
