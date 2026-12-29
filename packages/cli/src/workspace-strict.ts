import { join, relative } from 'node:path';
import {
  checkSrijikaWorkspace,
  incrementalWorkspaceChecks,
  serviceWorkspaceAt,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { backendLayers, skipped, languageLayer, type Check } from './workspace-checks.js';
import { mixedWorkspace } from './workspace-mixed.js';
import { mixedStrict } from './workspace-mixed-strict.js';
import { workspacePolicyLayers } from './project-policy-workspace.js';

async function legacyChecks(
  root: string,
  projectId: string | undefined,
  checker: string | undefined,
  incremental: boolean,
  uiMaxLines?: number,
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
        checkedFiles: project.checkedFiles,
        details: [project.status + ' (' + project.errors + ' errors)'],
      });
      results.push(
        await languageLayer(project.id, project.root, verify?.(project.root), false, uiMaxLines),
      );
    }
    const policy = await workspacePolicyLayers(
      report.root,
      report.projects.map(({ id, root }) => ({
        id,
        root: relative(report.root, root).replaceAll('\\', '/'),
      })),
    );
    return [...results, ...policy];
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
  const verify = incremental
    ? await incrementalWorkspaceChecks(
        service.root,
        workspace.apps.filter((app) => app.kind !== 'api').map((app) => app.root),
      )
    : undefined;
  results.push(
    ...(await backendLayers(
      api.id,
      path,
      target,
      choice?.mode === 'architecture-only',
      checker,
      verify?.(path),
    )),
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
  const policy = await workspacePolicyLayers(
    service.root,
    workspace.apps.filter(({ id, kind }) => kind === 'api' || !projectId || id === projectId),
  );
  return [...results, ...policy];
}

function coverage(layers: readonly Check[]) {
  const groups = new Map<
    string,
    { app: string; passed: number; failed: number; missing: number; skipped: number }
  >();
  for (const check of layers) {
    const entry = groups.get(check.app) ?? {
      app: check.app,
      passed: 0,
      failed: 0,
      missing: 0,
      skipped: 0,
    };
    entry[check.status]++;
    groups.set(check.app, entry);
  }
  return [...groups.values()];
}

export async function runStrictWorkspace(parsed: ParsedArguments) {
  assertKnownOptions(parsed, [
    'strict',
    'project-id',
    'checker',
    'json',
    'incremental',
    'ui-max-lines',
  ]);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace check accepts at most one workspace root.');
  const json = booleanOption(parsed, 'json');
  const projectId = stringOption(parsed, 'project-id');
  const checker = stringOption(parsed, 'checker');
  const incremental = booleanOption(parsed, 'incremental');
  let layers: Check[];
  try {
    const limit = stringOption(parsed, 'ui-max-lines');
    if (limit !== undefined && (!/^[1-9]\d*$/u.test(limit) || Number(limit) > 262144))
      throw new Error('Use an integer from 1 to 262144 for --ui-max-lines.');
    const uiMaxLines = limit === undefined ? undefined : Number(limit);
    const mixed = await mixedWorkspace(root, projectId);
    layers = mixed
      ? await mixedStrict(mixed, checker, incremental, uiMaxLines, legacyChecks)
      : await legacyChecks(root, projectId, checker, incremental, uiMaxLines);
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
    layers.some((check) => check.status === 'passed') &&
    layers.every((check) => check.status === 'passed' || check.status === 'skipped');
  const summary = coverage(layers);
  if (json)
    console.log(
      JSON.stringify(
        { profile: 'strict', scope: projectId ?? 'all', passed, layers, coverage: summary },
        null,
        2,
      ),
    );
  else {
    for (const { app, layer, status, details, reused, checkedFiles } of layers) {
      console.log(
        app +
          ' · ' +
          layer +
          ' · ' +
          status +
          (reused ? ' (reused)' : '') +
          (checkedFiles === undefined ? '' : ' · ' + checkedFiles + ' file(s)'),
      );
      for (const detail of details) console.log('  ' + detail);
    }
    for (const item of summary)
      console.log(
        item.app +
          ' · coverage · ' +
          item.passed +
          ' passed, ' +
          item.failed +
          ' failed, ' +
          item.missing +
          ' missing, ' +
          item.skipped +
          ' skipped',
      );
  }
  return passed ? 0 : 1;
}
