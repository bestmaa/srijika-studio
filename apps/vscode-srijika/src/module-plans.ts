import {
  applyArchiveInstall,
  applyArchiveUpgrade,
  applyBundledUpgrade,
  applyFeatures,
  applyModuleActivation,
  applyModuleDeparture,
  applyModuleRecovery,
  exportFeature,
  inspectModuleImpact,
  planArchiveInstall,
  planArchiveUpgrade,
  planBundledUpgrade,
  planFeatureExport,
  planFeatures,
  planModuleActivation,
  planModuleDeparture,
  planModuleRecovery,
} from '@srijika/developer-engine';

export type ModuleRequest =
  | { action: 'install'; name: string; app?: string; ui?: string }
  | {
      action: 'archive' | 'archiveUpgrade';
      name: string;
      sha256?: string;
      bindings?: string[];
      expectedModule?: string;
    }
  | { action: 'upgrade'; name: string; app?: string }
  | { action: 'inspect' | 'enable' | 'disable' | 'remove' | 'eject'; name: string; app?: string }
  | { action: 'extract' | 'recover'; name: string };

export interface ModulePreview {
  files: { path: string; status: string; line?: number }[];
  blockers: string[];
  notes: string[];
  sql?: string[];
  approve?: () => Promise<unknown>;
}

function migrationNotes(
  migration: { resources: string[]; warnings: string[]; command: string; sql: string[] } | null,
) {
  return migration
    ? [
        ...migration.warnings,
        ...(migration.resources.length ? ['Resources: ' + migration.resources.join(', ')] : []),
        ...(migration.sql.length ? ['Database review command: ' + migration.command] : []),
      ]
    : [];
}

function upgradePreview(
  plan: Awaited<ReturnType<typeof planArchiveUpgrade | typeof planBundledUpgrade>>,
  approve: (id: string) => Promise<unknown>,
): ModulePreview {
  const id = plan.planId;
  return {
    files: plan.files,
    blockers: plan.blockers,
    notes: [
      plan.name + ' · ' + plan.from + ' → ' + plan.to + ' · ' + plan.target,
      'Core compatibility: ' + plan.core.compatibility,
      ...migrationNotes(plan.migration),
      'Verification mode: ' + plan.verification.mode,
      ...plan.verification.warnings,
    ],
    ...(plan.migration && { sql: plan.migration.sql }),
    ...(id && !plan.unchanged && { approve: () => approve(id) }),
  };
}

export async function modulePreview(root: string, request: ModuleRequest): Promise<ModulePreview> {
  const { action, name } = request;
  if (action === 'recover') {
    const plan = await planModuleRecovery(root, name);
    const id = plan.planId;
    return {
      files: plan.files,
      blockers: plan.blockers,
      notes: ['Recovery restores the reviewed source snapshot. Database recovery is separate.'],
      ...(id && { approve: () => applyModuleRecovery(root, name, id) }),
    };
  }
  if (action === 'extract') {
    const plan = await planFeatureExport(root, name);
    const id = plan.planId;
    return {
      files: [
        ...plan.files.map(({ path, kind }) => ({ path, status: kind })),
        ...plan.edges.map(({ path, kind, line }) => ({ path, status: kind, line })),
      ],
      blockers: plan.blockers,
      notes: [
        'Extraction reviews a portable feature selection. Use module pack to create an archive.',
        'Resources: ' + (plan.resources.join(', ') || 'none'),
        'Operations: ' + (plan.operations.join(', ') || 'none'),
      ],
      ...(id && { approve: () => exportFeature(root, name, id) }),
    };
  }
  if (action === 'archive' || action === 'archiveUpgrade') {
    const options = {
      ...(request.sha256 && { sha256: request.sha256 }),
      ...(request.bindings && { bindings: request.bindings }),
    };
    if (action === 'archiveUpgrade') {
      const upgrade = {
        ...options,
        ...(request.expectedModule && { name: request.expectedModule }),
      };
      const plan = await planArchiveUpgrade(root, name, upgrade);
      return upgradePreview(plan, (id) => applyArchiveUpgrade(root, name, id, upgrade));
    }
    const plan = await planArchiveInstall(root, name, options);
    const id = plan.planId;
    return {
      files: [
        ...plan.manifest.files.map(({ path }) => ({
          path,
          status: plan.unchanged ? 'unchanged' : 'create',
        })),
        { path: plan.record, status: plan.unchanged ? 'unchanged' : 'create' },
      ],
      blockers: plan.blockers,
      notes: [
        plan.manifest.name + ' · ' + plan.manifest.version + ' · ' + plan.target,
        'Archive digest: ' + plan.sha256,
        ...migrationNotes(plan.migration),
        ...plan.manifest.setup,
      ],
      ...(plan.migration && { sql: plan.migration.sql }),
      ...(id && !plan.unchanged && { approve: () => applyArchiveInstall(root, name, id, options) }),
    };
  }
  const options = 'app' in request && request.app !== undefined ? { app: request.app } : {};
  if (action === 'upgrade') {
    const plan = await planBundledUpgrade(root, name, options);
    return upgradePreview(plan, (id) => applyBundledUpgrade(root, name, id, options));
  }
  if (action === 'install') {
    const install = { ...options, ...(request.ui && { ui: request.ui }) };
    const plan = await planFeatures(root, [name], install);
    const id = plan.planId;
    return {
      files: plan.files,
      blockers: plan.blockers,
      notes: [
        'Backend: ' + plan.target,
        'Modules: ' + plan.modules.join(', '),
        ...plan.providers,
        ...(plan.registration ? [plan.registration] : []),
        ...migrationNotes(plan.migration),
      ],
      ...(plan.migration && { sql: plan.migration.sql }),
      ...(id &&
        plan.files.some(({ status }) => status !== 'unchanged') && {
          approve: () => applyFeatures(root, [name], id, install),
        }),
    };
  }
  if (action === 'enable' || action === 'disable') {
    const plan = await planModuleActivation(root, name, action, options);
    return {
      files: plan.files,
      blockers: [],
      notes: plan.notes,
      ...(plan.changed && {
        approve: () => applyModuleActivation(root, name, action, plan.planId, options),
      }),
    };
  }
  if (action !== 'inspect' && action !== 'remove' && action !== 'eject')
    throw new Error('Choose a module action.');
  const impact = await inspectModuleImpact(
    root,
    name,
    action === 'eject' ? 'eject' : 'remove',
    options,
  );
  const notes = [
    'Version ' + impact.version + ' · ' + impact.target,
    'Prerequisites: ' + (impact.dependencies.join(', ') || 'none'),
    'Installed dependents: ' + (impact.consumers.join(', ') || 'none'),
    ...impact.notes,
  ];
  if (action === 'inspect' || impact.blockers.length) {
    return {
      files: [
        ...impact.exclusive,
        ...impact.shared.map((path) => ({ path, status: 'shared' })),
        ...impact.resources.map((path) => ({ path, status: 'retained resource' })),
        { path: impact.lock, status: 'module lock' },
      ],
      notes,
      blockers: impact.blockers,
    };
  }
  const plan = await planModuleDeparture(root, name, action, options);
  return {
    files: [
      ...plan.files,
      ...plan.resources.map((path) => ({ path, status: 'retained resource' })),
    ],
    notes,
    blockers: plan.blockers,
    approve: () => applyModuleDeparture(root, name, action, plan.planId, options),
  };
}
