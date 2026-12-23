import { join } from 'node:path';
import {
  checkSrijikaWorkspace,
  incrementalWorkspaceChecks,
  inspectBackend,
  type TypeScriptVerification,
  inspectBackendArchitecture,
  serviceWorkspaceAt,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { languageDiagnostics, messages, MissingPrerequisite } from './workspace-language.js';

interface Check {
  app: string;
  layer: string;
  status: 'passed' | 'failed' | 'missing' | 'skipped';
  details: string[];
  reused?: boolean;
}

async function layer(app: string, name: string, run: () => Promise<string[]>): Promise<Check> {
  try {
    const details = await run();
    return { app, layer: name, status: details.length ? 'failed' : 'passed', details };
  } catch (error) {
    return {
      app,
      layer: name,
      status: error instanceof MissingPrerequisite ? 'missing' : 'failed',
      details: [error instanceof Error ? error.message : String(error)],
    };
  }
}

function skipped(app: string, name: string, reason: string): Check {
  return { app, layer: name, status: 'skipped', details: [reason] };
}

async function languageLayer(
  app: string,
  root: string,
  verification: TypeScriptVerification | undefined,
  service = true,
) {
  const check = await layer(app, 'typescript', () =>
    languageDiagnostics(root, 'typescript', undefined, service, verification),
  );
  if (verification?.reused) check.reused = true;
  return check;
}

async function checks(
  root: string,
  projectId: string | undefined,
  checker: string | undefined,
  incremental: boolean,
): Promise<Check[]> {
  const service = await serviceWorkspaceAt(root);
  const results: Check[] = [];
  if (!service) {
    if (checker) throw new Error('--checker requires a Python service workspace.');
    const report = await checkSrijikaWorkspace({
      workspace: root,
      ...(projectId && { projectId }),
    });
    const verify = incremental
      ? await incrementalWorkspaceChecks(
          report.root,
          report.projects.map((p) => p.root),
        )
      : undefined;
    for (const project of report.projects) {
      results.push({
        app: project.id,
        layer: 'architecture and visual',
        status: project.status === 'passed' ? 'passed' : 'failed',
        details: [project.status + ' (' + project.errors + ' errors)'],
      });
      results.push(await languageLayer(project.id, project.root, verify?.(project.root), false));
    }
    return results;
  }
  const { workspace, choice } = service;
  if (projectId && !workspace.apps.some((app) => app.id === projectId))
    throw new Error('Unknown app in service workspace.');
  const target = choice?.target ?? 'typescript';
  if (checker && target !== 'python')
    throw new Error('--checker requires a Python service workspace.');
  const api = workspace.apps.find((app) => app.kind === 'api')!;
  const path = join(service.root, api.root);
  results.push({ app: 'workspace', layer: 'boundaries', status: 'passed', details: [] });
  results.push(
    await layer(api.id, 'architecture', async () =>
      messages((await inspectBackendArchitecture(path, target)).diagnostics),
    ),
  );
  results.push(
    choice?.mode === 'architecture-only'
      ? skipped(api.id, 'contracts', 'Architecture-only workspace.')
      : await layer(api.id, 'contracts', async () =>
          messages((await inspectBackend(path, target)).diagnostics),
        ),
  );
  const verify = incremental
    ? await incrementalWorkspaceChecks(
        service.root,
        workspace.apps.filter((app) => app.kind !== 'api').map((app) => app.root),
      )
    : undefined;
  results.push(
    target === 'typescript'
      ? await languageLayer(api.id, path, verify?.(path))
      : await layer(api.id, target, () => languageDiagnostics(path, target, checker)),
  );
  for (const app of workspace.apps) {
    if (app.kind === 'api') continue;
    const frontend = join(service.root, app.root);
    results.push(
      projectId && projectId !== app.id
        ? skipped(app.id, 'typescript', 'Outside --project-id selection.')
        : await languageLayer(app.id, frontend, verify?.(frontend)),
    );
  }
  return results;
}

export async function runStrictWorkspace(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['strict', 'project-id', 'checker', 'json', 'incremental']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace check accepts at most one workspace root.');
  const json = booleanOption(parsed, 'json');
  const projectId = stringOption(parsed, 'project-id');
  const checker = stringOption(parsed, 'checker');
  const incremental = booleanOption(parsed, 'incremental');
  let layers: Check[];
  try {
    layers = await checks(root, projectId, checker, incremental);
  } catch (error) {
    layers = [
      {
        app: 'workspace',
        layer: 'validation',
        status: 'failed',
        details: [error instanceof Error ? error.message : String(error)],
      },
      skipped('workspace', 'compilers', 'Workspace validation failed.'),
    ];
  }
  const passed =
    layers.length > 0 &&
    layers.every((check) => check.status === 'passed' || check.status === 'skipped');
  if (json)
    console.log(
      JSON.stringify({ profile: 'strict', scope: projectId ?? 'all', passed, layers }, null, 2),
    );
  else
    for (const { app, layer, status, details, reused } of layers) {
      console.log(app + ' · ' + layer + ' · ' + status + (reused ? ' (reused)' : ''));
      for (const detail of details) console.log('  ' + detail);
    }
  return passed ? 0 : 1;
}
