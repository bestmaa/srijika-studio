import {
  readChanges,
  validateComparison,
  MissingParent,
  type ChangeOptions,
  type FileChange,
} from './change-input.js';
import { pathPolicies } from './integration-checks.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { evidenceFiles, fallbackPlan, verificationPlan, widen } from './verification-plan.js';
import { compareWorkspaces } from './workspace-compare.js';

type Plan = Awaited<ReturnType<typeof verificationPlan>>;
type Comparison = Awaited<ReturnType<typeof compareWorkspaces>>;
interface Report {
  status: 'complete' | 'incomplete';
  historyComplete: boolean;
  base: string | null;
  commit: string | null;
  target: 'working-tree' | 'commit';
  workingRevision?: string;
  includeUntracked: boolean;
  changes: FileChange[];
  before: Plan | null;
  plan: Plan;
  comparison: Comparison | null;
  requiresFullVerification: boolean;
}

export async function changeContext(root: string, options: ChangeOptions): Promise<Report> {
  validateComparison(options);
  const report: Report = {
    status: 'incomplete',
    historyComplete: false,
    base: null,
    commit: null,
    target: options.workingTree ? 'working-tree' : 'commit',
    includeUntracked: !!options.untracked,
    changes: [],
    before: null,
    plan: fallbackPlan(
      'Git history or inputs unavailable. Check the local repository and run full verification.',
    ),
    comparison: null,
    requiresFullVerification: true,
  };
  try {
    return await readChanges(
      root,
      options,
      async ({ before, head, after, base, commit, changes, shallow, workingRevision }) => {
        const summary = {
          ...report,
          base,
          commit,
          historyComplete: !shallow,
          ...(workingRevision && { workingRevision }),
        };
        const local = await FS.open(root);
        const policies = pathPolicies([
          local,
          ...(before ? [before] : []),
          ...(head ? [head] : []),
          after,
        ]);
        const paths = [
          ...new Set(changes.flatMap((c) => (c.previous ? [c.previous, c.file] : [c.file]))),
        ].sort();
        if (paths.length > 64)
          return {
            ...summary,
            plan: fallbackPlan('More than 64 changed paths. Review the complete suite.'),
          };
        const withheld = {
          ...summary,
          plan: fallbackPlan('Change evidence withheld by disclosure policy.'),
        };
        if (!(await policies.allowed(paths))) return withheld;
        const prior = [
          ...new Set(
            changes
              .filter((c) => c.status !== 'A' && c.status !== '?')
              .map((c) => c.previous ?? c.file),
          ),
        ];
        const previous = before && prior.length ? await verificationPlan(before.root, prior) : null;
        const current = [...new Set(changes.map((c) => c.file))];
        const plan = current.length
          ? await verificationPlan(after.root, current)
          : fallbackPlan('No changes selected.');
        let comparison: Comparison | null = null;
        if (shallow) widen(plan, 'Shallow repository. Verify the complete history.', paths);
        if (previous?.mode === 'full')
          widen(
            plan,
            'The earlier graph needs full verification. Review its callers and tests.',
            prior,
          );
        if (before && current.length && (previous?.source === 'mixed' || plan.source === 'mixed')) {
          comparison = await compareWorkspaces(before.root, after.root, { limit: 100 }).catch(
            () => null,
          );
          if (!comparison || comparison.requiresFullVerification || comparison.nextOffset !== null)
            widen(
              plan,
              'Contract comparison is incomplete. Review all registered services.',
              paths,
            );
          if (comparison?.totals.breaking)
            widen(
              plan,
              'Breaking public declarations found. Verify compatibility and clients.',
              paths,
            );
        }
        const evidence = [
          ...evidenceFiles(plan),
          ...(previous ? evidenceFiles(previous) : []),
          ...(comparison?.items.map((item) => item.location.file) ?? []),
        ];
        const incomplete =
          shallow || (current.length > 0 && !plan.revision) || (previous && !previous.revision);
        const result: Report = {
          ...summary,
          status: incomplete ? 'incomplete' : 'complete',
          changes,
          before: previous,
          plan,
          comparison,
          requiresFullVerification: plan.mode === 'full',
        };
        return (await policies.allowed(evidence)) && policies.allowsText(JSON.stringify(result))
          ? result
          : withheld;
      },
    );
  } catch (error) {
    if (error instanceof MissingParent)
      return {
        ...report,
        commit: error.commit,
        base: error.base,
        plan: fallbackPlan(error.message),
      };
    return report;
  }
}
