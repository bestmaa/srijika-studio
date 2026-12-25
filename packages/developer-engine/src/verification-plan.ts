import {
  classifySrijikaArchitecturePath,
  parseSrijikaProjectArchitectureConfig,
} from '@srijika/architecture-rules';
import { basename } from 'node:path';
import {
  planAffectedTests,
  supportsNodeTestFile,
  type AffectedTestPlan,
} from './backend/affected-tests.js';
import { loadProjectImpact } from './backend/context.js';
import { discloseGraph, disclosurePolicy } from './disclosure.js';
import { pathPolicies } from './integration-checks.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { configInput, validatedPaths } from './workspace-build-plan.js';
import { discoverWorkspaceApps } from './workspace-discovery.js';
import { loadWorkspaceGraph } from './workspace-graph.js';
import { manifest } from './workspace-markers.js';

type UnitCheck = AffectedTestPlan['tests'][number] & { runner: 'unverified' | 'unsupported' };
type Evidence = { file: string; node: string; label: string; change: string };
type IntegrationCheck = Evidence & {
  kind: 'consumer' | 'contract' | 'migration';
  provider?: string;
  consumer?: string;
};
interface Recommendation {
  revision: string | null;
  source: 'mixed' | 'project' | 'unavailable';
  mode: 'affected' | 'full';
  requiredUnitChecks: UnitCheck[];
  integrationChecks: IntegrationCheck[];
  fullCiTriggers: { files: string[]; reason: string }[];
  changedOwners: { file: string; app: string; owner?: string }[];
  components: Evidence[];
  publicRoutes: Evidence[];
  execution: null;
  requiredChecksPreserved: true;
}

export function fallbackPlan(reason: string): Recommendation {
  return {
    revision: null,
    source: 'unavailable',
    mode: 'full',
    requiredUnitChecks: [],
    integrationChecks: [],
    fullCiTriggers: [{ files: [], reason }],
    changedOwners: [],
    components: [],
    publicRoutes: [],
    execution: null,
    requiredChecksPreserved: true,
  };
}

export function widen(plan: Recommendation, reason: string, files: string[] = []) {
  plan.mode = 'full';
  if (plan.fullCiTriggers.length < 64) plan.fullCiTriggers.push({ files, reason });
}

export function evidenceFiles(plan: Recommendation) {
  return [
    ...new Set(
      [
        ...plan.requiredUnitChecks,
        ...plan.components,
        ...plan.publicRoutes,
        ...plan.integrationChecks,
      ].map((item) => item.file),
    ),
  ];
}

async function recommend(fs: FS, files: string[], revision?: string) {
  const policies = pathPolicies([fs]);
  if (!(await policies.allowed(files)))
    return fallbackPlan('Changed paths withheld by disclosure policy.');
  const registry = (await fs.isRegularFile(manifest))
    ? await discoverWorkspaceApps(fs.root)
    : undefined;
  const mixed = registry?.source === 'mixed';
  const graph = mixed
    ? await loadWorkspaceGraph(fs.root, { cache: 'off' })
    : discloseGraph(
        (await loadProjectImpact(fs.root, undefined, { cache: 'off' })).graph,
        await disclosurePolicy(fs.root),
      ).graph;
  const plan: Recommendation = {
    ...fallbackPlan(''),
    source: mixed ? 'mixed' : 'project',
    revision: graph.revision,
    mode: 'affected',
    fullCiTriggers: [],
  };
  if (revision !== undefined && revision !== graph.revision)
    widen(plan, 'Stale graph revision. Review these inputs again.', files);
  if (graph.withheld || ('requiresFullVerification' in graph && graph.requiresFullVerification))
    widen(plan, 'Graph evidence is incomplete or withheld.', files);
  const owners = new Map(
    files.map((file) => [file, registry?.apps.find((a) => file.startsWith(a.root + '/'))]),
  );
  const contracts = new Set<string>(),
    migrations = new Set<string>(),
    consumers = new Set<string>();
  const configs = files.filter((file) => configInput.test(basename(file)));
  if (configs.length) widen(plan, 'Configuration changes can affect the entire suite.', configs);
  const react = !registry && (await fs.isRegularFile('srijika.config.json'));
  const architecture = react
    ? parseSrijikaProjectArchitectureConfig(
        (await fs.readText('srijika.config.json', 65536)).source,
      )
    : undefined;
  for (const [file, app] of owners) {
    if (app) plan.changedOwners.push({ file, app: app.id, ...(app.owner && { owner: app.owner }) });
    else if (react) {
      const scope = classifySrijikaArchitecturePath(file, architecture ? { architecture } : {});
      const owner = [scope.feature, scope.slot, scope.part, scope.shared].filter(Boolean).join('/');
      if (owner) plan.changedOwners.push({ file, app: '.', owner });
    }
    if (/(?:^|\/)migrations?(?:[./]|$)|\.sql$/iu.test(file)) migrations.add(file);
    if (
      /(?:^|\/)(?:schemas?|openapi|contracts?)(?:[./]|$)|\.(?:graphql|proto|resource\.ts)$/iu.test(
        file,
      )
    )
      contracts.add(file);
  }
  const selected = planAffectedTests(
    graph,
    files.map((file) => 'file:' + file),
    false,
    (node, selector) => {
      const change = selector.slice(5);
      const app = owners.get(change);
      const evidence = { change, file: node.location.file, node: node.id, label: node.label };
      if (node.kind === 'component' || node.kind === 'screen') plan.components.push(evidence);
      const route =
        (node.kind === 'route' || node.kind === 'contract') && /^[A-Z]+ \//u.test(node.label);
      if (route) {
        const mount = registry?.apps.find((a) => a.id === node.app)?.mount?.replace(/\/$/u, '');
        if (mount) evidence.label = node.label.replace(' /', ' ' + mount + '/');
        plan.publicRoutes.push(evidence);
      }
      if (node.app && app && node.app !== app.id && !consumers.has(change + '\0' + node.app)) {
        consumers.add(change + '\0' + node.app);
        plan.integrationChecks.push({
          ...evidence,
          kind: 'consumer',
          provider: app.id,
          consumer: node.app,
        });
      }
      if (route || node.kind === 'contract' || node.kind === 'resource' || node.kind === 'export') {
        contracts.add(change);
        plan.integrationChecks.push({
          ...evidence,
          kind: 'contract',
          ...(node.app && { provider: node.app }),
        });
      }
      if (node.kind === 'migration' || node.kind === 'database' || node.kind === 'storage')
        migrations.add(change);
      if (plan.integrationChecks.length + plan.components.length + plan.publicRoutes.length > 512)
        throw new Error('Exceeded evidence budget.');
    },
  );
  for (const file of migrations)
    plan.integrationChecks.push({
      kind: 'migration',
      file,
      change: file,
      node: 'file:' + file,
      label: 'Verify migration, rollback and database clients',
    });
  if (migrations.size)
    widen(plan, 'Database changes need migration and caller verification.', [...migrations]);
  if (contracts.size) {
    for (const file of contracts)
      if (!plan.integrationChecks.some((item) => item.change === file && item.kind === 'contract'))
        plan.integrationChecks.push({
          kind: 'contract',
          file,
          change: file,
          node: 'file:' + file,
          label: 'Compare the approved schema and exercise clients',
        });
    widen(plan, 'Public compatibility needs verification against an approved baseline.', [
      ...contracts,
    ]);
  }
  for (const warning of selected.warnings.slice(0, 64)) widen(plan, warning, files);
  plan.requiredUnitChecks = selected.tests.slice(0, 256).map((test) => ({
    ...test,
    runner: supportsNodeTestFile(test.file) ? 'unverified' : 'unsupported',
  }));
  if (selected.tests.length > plan.requiredUnitChecks.length)
    widen(plan, 'The selection exceeds 256 test files. Run the complete suite.', files);
  const unsupported = plan.requiredUnitChecks.filter((item) => item.runner === 'unsupported');
  if (unsupported.length)
    widen(
      plan,
      'The Node runner does not support these files. Use their project runners.',
      unsupported.map((item) => item.file),
    );
  if (!(await policies.allowed(evidenceFiles(plan))) || !policies.allowsText(JSON.stringify(plan)))
    return fallbackPlan('Evidence withheld by disclosure policy.');
  return plan;
}

export async function verificationPlan(
  root: string,
  changed: readonly string[],
  revision?: string,
) {
  const files = validatedPaths({ changed });
  if (!files.length) throw new Error('Provide 1–64 project-relative changed paths.');
  const fs = await FS.open(root);
  try {
    return await recommend(fs, files, revision);
  } catch {
    return fallbackPlan('Cannot verify current project evidence. Run all required checks.');
  }
}
