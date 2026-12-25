import {
  inspectBackend,
  inspectBackendArchitecture,
  type WorkspaceTarget,
  type TypeScriptVerification,
} from '@srijika/developer-engine';
import { nativeCoverage } from './workspace-native-coverage.js';
import { languageDiagnostics, messages, MissingPrerequisite } from './workspace-language.js';

export interface Check {
  checkedFiles?: number;
  app: string;
  layer: string;
  status: 'passed' | 'failed' | 'missing' | 'skipped';
  details: string[];
  reused?: boolean;
}

export async function layer(
  app: string,
  name: string,
  run: () => Promise<string[]>,
): Promise<Check> {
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

export function skipped(app: string, name: string, reason: string): Check {
  return { app, layer: name, status: 'skipped', details: [reason] };
}

export async function languageLayer(
  app: string,
  root: string,
  verification: TypeScriptVerification | undefined,
  service = true,
  uiMaxLines?: number,
) {
  const check = await layer(app, 'typescript', () =>
    languageDiagnostics(root, 'typescript', undefined, service, verification, uiMaxLines),
  );
  if (verification?.reused) check.reused = true;
  return check;
}

export async function backendLayers(
  app: string,
  root: string,
  target: WorkspaceTarget,
  architectureOnly: boolean,
  checker: string | undefined,
  verification: TypeScriptVerification | undefined,
) {
  let paths: string[] | undefined;
  const architecture = await layer(app, 'architecture', async () => {
    const report = await inspectBackendArchitecture(root, target);
    paths = report.files.map((f) => f.path);
    return messages(report.diagnostics);
  });
  if (paths) architecture.checkedFiles = paths.length;
  const contracts = architectureOnly
    ? skipped(app, 'contracts', 'Architecture-only workspace.')
    : await layer(app, 'contracts', async () =>
        messages((await inspectBackend(root, target)).diagnostics),
      );
  const language =
    target === 'typescript'
      ? await languageLayer(app, root, verification)
      : await layer(app, target, () => languageDiagnostics(root, target, checker));
  const result = [architecture, contracts, language];
  if (target === 'go' || target === 'rust') {
    const name = target === 'go' ? 'Go file coverage' : 'Cargo target coverage';
    if (!paths || language.status !== 'passed') {
      result.push(
        skipped(app, name, 'Requires architecture inputs and a successful compiler check.'),
      );
    } else {
      const inputs = paths;
      let checked: number | undefined;
      const coverage = await layer(app, name, async () => {
        const report = await nativeCoverage(root, target, inputs);
        checked = report.count;
        return report.details;
      });
      if (checked !== undefined) coverage.checkedFiles = checked;
      result.push(coverage);
    }
  }
  return result;
}
