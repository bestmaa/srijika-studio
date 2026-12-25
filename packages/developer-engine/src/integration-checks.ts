import { projectIdentity } from './artifact-store.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { combine, type IntegrationInput } from './integration-tree.js';
import { loadProjectImpact } from './backend/context.js';
import { digest } from './backend/impact.js';
import { planAffectedTests } from './backend/affected-tests.js';
import { compareWorkspaces } from './workspace-compare.js';
import { disclosurePolicy } from './disclosure.js';
import { buildInputs } from './workspace-build-plan.js';
import type { WorkPermissions } from './work-permissions.js';
export type { IntegrationInput } from './integration-tree.js';

export interface CombinedCheck {
  mode: 'selected' | 'full';
  revision: string;
  tests: string[];
}
export interface CombinedEvidence {
  revision: string;
  mode: 'selected' | 'full';
  passed: boolean;
  checks: number;
  failed: number;
  tests: readonly string[];
}
export interface IntegrationHost {
  task: string;
  boundary: WorkPermissions;
  verify: (directory: string, checks: Readonly<CombinedCheck>) => Promise<CombinedEvidence>;
}

const expectations =
  /(?:^|\/)(?:tests?|__tests__|fixtures|__snapshots__|\.github)(?:\/|$)|(?:\.test\.|\.spec\.|_test\.|\.snap$|(?:vitest|jest|playwright)\.config\.|package\.json$)/iu;
const contract =
  /(?:\.resource\.|\.bindings\.|\.(?:graphql|proto|sql)$|(?:^|\/)(?:public|routes?|openapi|contracts?)(?:[./]|$))/iu;
export function pathPolicies(trees: SrijikaProjectFileSystem[]) {
  const seen = new Map<string, Awaited<ReturnType<typeof disclosurePolicy>>[]>();
  async function permits(file: string) {
    const parts = file.split('/');
    let prefix = '';
    for (let i = 0; i < parts.length; i++) {
      let policies = seen.get(prefix);
      if (!policies) {
        if (seen.size > 4096) throw new Error('Too many integration directories.');
        policies = [];
        for (const tree of trees) {
          if (!prefix || (await tree.isRegularFile(prefix + 'srijika.disclosure.json')))
            policies.push(await disclosurePolicy(tree.resolve(prefix)));
        }
        seen.set(prefix, policies);
      }
      if (policies.some((policy) => !policy.allowsPath(file.slice(prefix.length)))) return false;
      prefix += parts[i] + '/';
    }
    return true;
  }
  async function allowed(paths: readonly string[]) {
    for (const file of paths) if (!(await permits(file))) return false;
    return true;
  }
  const revision = () =>
    digest(
      JSON.stringify(
        [...seen].map(([prefix, entries]) => [prefix, entries.map((p) => p.revision)]),
      ),
    );
  const allowsText = (text: string) =>
    [...seen.values()].every((rules) => rules.every((rule) => rule.allowsText(text)));
  return { allowed, revision, allowsText };
}
async function examine(
  root: string,
  request: IntegrationInput,
  approval?: string,
  host?: IntegrationHost,
) {
  const input = { ...request };
  const local = await SrijikaProjectFileSystem.open(root);
  const identity = await projectIdentity(local);
  return combine(root, input, async ({ before, after, head, target, changed }) => {
    const policies = pathPolicies([local, before, after]);
    if (!(await policies.allowed(changed)))
      throw new Error('Changed scope withheld by disclosure policy. Verify locally.');
    const reasons = new Set<string>();
    const testsChanged = changed.filter((path) => expectations.test(path));
    const contractsChanged = changed.filter((path) => contract.test(path));
    if (testsChanged.length) reasons.add('test-review');
    if (contractsChanged.length) reasons.add('contract-review');
    if (input.full) reasons.add('requested');
    const mixed =
      (await before.isRegularFile('srijika.workspace.json')) ||
      (await after.isRegularFile('srijika.workspace.json'));
    let compatibility;
    if (mixed) {
      reasons.add('cross-project');
      try {
        const comparison = await compareWorkspaces(before.root, after.root);
        compatibility = comparison.totals;
        if (compatibility.breaking) reasons.add('contract-review');
        if (comparison.requiresFullVerification) reasons.add('incomplete');
      } catch {
        reasons.add('incomplete');
      }
    }
    const tests: string[] = [];
    if (!reasons.size) {
      try {
        const { graph } = await loadProjectImpact(after.root, undefined, { cache: 'off' });
        const plan = planAffectedTests(graph, changed);
        if (
          plan.mode !== 'selected' ||
          !plan.tests.length ||
          !(await policies.allowed(plan.tests.map((row) => row.file)))
        )
          reasons.add('incomplete');
        else tests.push(...plan.tests.map((row) => row.file));
      } catch {
        reasons.add('incomplete');
      }
    }
    const mode = reasons.size ? ('full' as const) : ('selected' as const);
    const current = (await buildInputs(after)).revision;
    const revision = digest(
      JSON.stringify([
        identity,
        head,
        input.base,
        input.left,
        input.right,
        target,
        current,
        mode,
        tests,
        policies.revision(),
      ]),
    );
    const summary = {
      version: 1 as const,
      revision,
      tree: target,
      checkoutRevision: current,
      mode,
      tests,
      changedCount: changed.length,
      changed: changed.slice(0, 64),
      testChanges: testsChanged.length,
      contractChanges: contractsChanged.length,
      ...(compatibility && { compatibility }),
      reasons: [...reasons],
    };
    if (!host) return { ...summary, status: 'preview' as const };
    if (!approval || approval !== revision)
      throw new Error('Review the exact combined revision before verification.');
    const scope = { root, task: host.task, revision };
    const outcome = await host.boundary.execute(
      { scope, capability: 'test', action: 'integration.verify', paths: ['.'] },
      () => host.verify(after.root, { mode, revision, tests: [...tests] }),
    );
    if ((await buildInputs(after)).revision !== current)
      throw new Error('Combined inputs changed during verification.');
    const valid =
      outcome.revision === revision &&
      outcome.mode === mode &&
      Number.isSafeInteger(outcome.checks) &&
      outcome.checks > 0 &&
      outcome.passed === true &&
      outcome.failed === 0 &&
      Array.isArray(outcome.tests) &&
      tests.every((file) => outcome.tests.includes(file));
    return {
      ...summary,
      status: valid ? ('verified' as const) : ('failed' as const),
      checks: Number.isSafeInteger(outcome.checks) ? outcome.checks : 0,
    };
  });
}

export function previewIntegration(root: string, input: IntegrationInput) {
  return examine(root, input);
}
export function verifyIntegration(
  root: string,
  input: IntegrationInput,
  approval: string,
  host: IntegrationHost,
) {
  if (!host?.boundary || !host.verify)
    throw new Error('A trusted verifier and test grant are required.');
  return examine(root, input, approval, host);
}
