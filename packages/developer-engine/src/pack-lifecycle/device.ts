import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { verifiedConnection, withCurrentConnection } from '../backend/modules/connector/session.js';
import { sourceRevision } from '../backend/modules/connector/inventory.js';
import {
  nextProductPackIntent,
  planProductPackIntent,
  claimProductPackIntent,
  receiptProductPackIntent,
  downloadProductPack,
  type ProductPackOptions,
} from '../product-packs/index.js';
import { planProductPackChange, applyProductPackChange } from './index.js';

export interface PackDeviceOptions extends ProductPackOptions {
  origin: string;
  registryId: string;
  publicKey: string;
  apply?: string;
  migrationConsent?: string;
  interrupt?: string;
}

export async function processProductPack(root: string, options: PackDeviceOptions) {
  const { intent, manifest } = await nextProductPackIntent(root);
  if (!intent) return { status: 'idle' } as const;
  const fs = await SrijikaProjectFileSystem.open(root);
  if (intent.state === 'applying') {
    if (!options.interrupt)
      return { status: 'review-interruption', id: intent.id, planId: intent.planId } as const;
    if (options.apply || options.interrupt !== intent.planId)
      throw new Error('Review this interrupted plan before acknowledging it.');
    await receiptProductPackIntent(root, intent, {
      outcome: 'interrupted',
      resultRevision: null,
      recoveryDigest: intent.previousDigest,
    });
    return { status: 'interrupted', id: intent.id } as const;
  }
  if (options.interrupt || !manifest) throw new Error('No interrupted pack to acknowledge.');
  if ((await sourceRevision(fs)) !== intent.revision)
    throw new Error('Project revision changed. Sync the project and request a new plan.');
  const path = 'packs/' + intent.packDigest + '/pack.json';
  const selection = {
    ...(options.target && { target: options.target }),
    ...(options.bindings && { bindings: options.bindings }),
    sha256: intent.packDigest,
  };
  await downloadProductPack(root, path, {
    ...selection,
    manifest,
    device: intent.device,
    origin: options.origin,
    registryId: options.registryId,
    publicKey: options.publicKey,
  });
  const plan = await planProductPackChange(root, path, intent.kind, selection);
  if (
    plan.revision !== intent.revision ||
    plan.previousDigest !== intent.previousDigest ||
    plan.digest !== intent.packDigest
  )
    throw new Error('The project or pack no longer matches this request.');
  if (!plan.planId) return { status: 'blocked', plan } as const;
  if (intent.state === 'queued') {
    if (options.apply) throw new Error('Send the exact preview for approval before applying.');
    await planProductPackIntent(root, intent, {
      planId: plan.planId,
      fileCount: plan.files.length,
      migrationDigest: plan.migrationDigest,
    });
    return { status: 'planned', plan } as const;
  }
  if (
    plan.planId !== intent.planId ||
    plan.files.length !== intent.fileCount ||
    plan.migrationDigest !== intent.migrationDigest
  )
    throw new Error('Pack review changed. Request a fresh approval.');
  if (!options.apply) return { status: intent.state, plan } as const;
  if (
    intent.state !== 'approved' ||
    options.apply !== plan.planId ||
    (options.migrationConsent ?? null) !== plan.migrationDigest
  )
    throw new Error('Review the local and remote approvals for this exact change.');
  await claimProductPackIntent(root, intent);
  try {
    const local = await verifiedConnection(root);
    const { session } = local;
    const approval = plan.planId;
    if (
      session.scope !== 'actions' ||
      session.projectId !== intent.project ||
      session.connectionId !== intent.device ||
      session.origin !== options.origin
    )
      throw new Error('Project connection changed before writing.');
    await withCurrentConnection(local, () =>
      applyProductPackChange(
        root,
        path,
        intent.kind,
        approval,
        {
          ...selection,
          ...(options.migrationConsent && { migrationConsent: options.migrationConsent }),
        },
        () => {
          if (session.expiresAt <= Date.now() || intent.expiresAt <= Date.now())
            throw new Error('Pack approval or connection expired.');
        },
      ),
    );
  } catch (error) {
    await receiptProductPackIntent(root, intent, {
      outcome: 'failed',
      resultRevision: null,
      recoveryDigest: plan.recoveryDigest,
    });
    throw error;
  }
  const resultRevision = await sourceRevision(fs);
  await receiptProductPackIntent(root, intent, {
    outcome: 'applied',
    resultRevision,
    recoveryDigest: plan.recoveryDigest,
  });
  return {
    status: 'applied',
    planId: plan.planId,
    resultRevision,
    packDigest: plan.digest,
  } as const;
}
