import {
  backendScope,
  checkServiceWorkspace,
  checkSrijikaArchitecture,
  checkSrijikaUiDiagnostics,
  disclosurePolicy,
  findSrijikaWorkspaceRoot,
  formatSrijikaUiDiagnostic,
  inspectBackend,
  inspectBackendArchitecture,
  inspectBrowserProject,
  parseMixedWorkspace,
  SrijikaProjectFileSystem,
  validateMixedWorkspace,
  visibleMixedApps,
  type MixedApp,
} from '@srijika/developer-engine';
import { messages } from './workspace-language.js';
import { printWorkspacePolicy, workspacePolicyLayers } from './project-policy-workspace.js';

export async function mixedWorkspace(start: string, selected?: string) {
  const fs = await SrijikaProjectFileSystem.open(await findSrijikaWorkspaceRoot(start));
  const { source } = await fs.readText('srijika.workspace.json', 256 * 1024);
  let manifest: unknown;
  try {
    manifest = JSON.parse(source);
  } catch {
    throw new Error('Invalid JSON in srijika.workspace.json.');
  }
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    !('version' in manifest) ||
    manifest.version !== 3
  )
    return;
  const registry = parseMixedWorkspace(source);
  const members = await validateMixedWorkspace(fs, registry);
  const apps = registry.apps.filter(({ id }) => selected === undefined || id === selected);
  if (!apps.length)
    throw new Error('Unknown mixed workspace project ID. Use workspace discover to list IDs.');
  return { fs, registry, members, apps };
}

export interface RootCheck {
  checks: string[];
  checkedFiles?: number;
  diagnostics: string[];
}

export async function checkRoot(app: MixedApp, root: string): Promise<RootCheck> {
  if (app.kind === 'react') {
    const [architecture, visual] = await Promise.all([
      checkSrijikaArchitecture(root),
      checkSrijikaUiDiagnostics(root),
    ]);
    const diagnostics = architecture.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => d.fileName + ':' + d.span.line + ' ' + d.code + ' ' + d.message);
    if (architecture.adoption && !architecture.adoption.summary.fullProjectSuccess)
      diagnostics.push('React adoption does not cover the full project.');
    diagnostics.push(...visual.diagnostics.map(formatSrijikaUiDiagnostic));
    return {
      checks: ['ownership', 'visual'],
      checkedFiles: architecture.checkedFiles,
      diagnostics,
    };
  }
  if (app.kind === 'browser') {
    const report = await inspectBrowserProject(root);
    return {
      checks: ['browser'],
      checkedFiles: report.checkedFiles,
      diagnostics: report.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message),
    };
  }
  if (app.kind === 'service') {
    const service = await checkServiceWorkspace(root);
    return {
      checks: [
        'service boundaries',
        service.choice?.mode === 'architecture-only' ? 'architecture' : 'contracts',
      ],
      diagnostics: messages(service.diagnostics),
    };
  }
  if (app.kind === 'api') {
    const { target, mode } = await backendScope(root);
    const report = await inspectBackendArchitecture(root, target);
    const diagnostics = messages(report.diagnostics);
    const checks = [target + ' architecture'];
    if (mode !== 'architecture-only') {
      checks.push('contracts');
      diagnostics.push(...messages((await inspectBackend(root, target)).diagnostics));
    }
    return { checks, checkedFiles: report.files.length, diagnostics };
  }
  // A registered shared package has no Srijika owner profile. Its boundary
  // and marker were validated with the entire registry before selection.
  return { checks: ['package marker'], diagnostics: [] };
}

export function safeMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Workspace verification failed.';
}

export async function runMixedWorkspace(
  start: string,
  operation: 'inspect' | 'check',
  projectId: string | undefined,
  json: boolean,
) {
  try {
    const mixed = await mixedWorkspace(start, projectId);
    if (!mixed) return;
    const { fs, members } = mixed;
    const policy = await disclosurePolicy(fs.root);
    const visibleIDs = await visibleMixedApps(fs, mixed.registry.apps);
    const rows: Array<MixedApp & Partial<RootCheck> & { status?: string }> = [];
    const policyRoots: { id: string; root: string }[] = [];
    let passed = true;
    for (const {
      id,
      root,
      kind,
      mount,
      databaseRef,
      owner,
      contractVersion,
      dependsOn,
    } of mixed.apps) {
      const child = visibleIDs.get(id) ?? policy;
      const visible = (text: string) => child.allowsText(text) && policy.allowsText(text);
      const base = {
        id,
        root,
        kind,
        ...(mount && visible(mount) && { mount }),
        ...(databaseRef && visible(databaseRef) && { databaseRef }),
        ...(owner && visible(owner) && { owner }),
        ...(contractVersion && visible(contractVersion) && { contractVersion }),
        ...(dependsOn && {
          dependsOn: dependsOn.map((dep) =>
            visibleIDs.has(dep) && visible(dep) ? dep : '[withheld]',
          ),
        }),
        ...(members.has(id) && {
          members: members
            .get(id)
            ?.filter((member) => visible(member.id) && child.allowsPath(member.root)),
        }),
      };
      if (!visibleIDs.has(id) || !child.allowsText(id)) {
        passed = false;
        rows.push({
          id: '[withheld]',
          kind,
          root: '[withheld]',
          status: 'failed',
          diagnostics: ['Root withheld by disclosure policy.'],
        });
        continue;
      }
      if (operation === 'inspect') {
        rows.push(base);
        continue;
      }
      policyRoots.push({ id, root });
      for (const member of members.get(id) ?? []) {
        policyRoots.push({ id: id + '::' + member.id, root: root + '/' + member.root });
      }
      let report: RootCheck;
      try {
        report = await checkRoot(base, fs.resolve(root));
      } catch (error) {
        report = { checks: [], diagnostics: [safeMessage(error)] };
      }
      const status = report.diagnostics.length ? 'failed' : 'passed';
      if (status === 'failed') passed = false;
      const diagnostics = report.diagnostics.map((message) =>
        child.allowsText(message.replaceAll('\\', '/')) ? message : '[withheld]',
      );
      rows.push({ ...base, ...report, diagnostics, status });
    }
    const productPolicy =
      operation === 'check' ? await workspacePolicyLayers(fs.root, policyRoots) : [];
    if (productPolicy.some(({ status }) => status === 'failed')) passed = false;
    const result = {
      version: 3,
      source: 'mixed',
      status: passed ? 'passed' : 'failed',
      apps: rows,
      ...(productPolicy.length && { productPolicy }),
    };
    if (json) console.log(JSON.stringify(result, null, 2));
    else
      for (const row of rows) {
        console.log(
          [
            row.id,
            row.kind,
            row.root,
            row.mount,
            row.owner,
            row.contractVersion,
            row.dependsOn?.join(', '),
            row.status,
            row.checks?.join(', '),
          ]
            .filter(Boolean)
            .join(' · '),
        );
        if (row.diagnostics)
          for (const diagnostic of row.diagnostics) console.log('  ' + diagnostic);
      }
    if (!json) printWorkspacePolicy(productPolicy);
    return passed ? 0 : 1;
  } catch (error) {
    if (!json) throw error;
    console.log(JSON.stringify({ status: 'failed', diagnostics: [safeMessage(error)] }, null, 2));
    return 1;
  }
}
