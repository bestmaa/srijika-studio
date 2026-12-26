import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { planModuleActivation, applyModuleActivation } from '../activation/index.js';
import { digest } from '../files.js';
import { catalog } from '../catalog.js';
import { orderModules } from '../definition.js';
import { modulePermissionIds } from '../features.js';
import { planModules, applyModules, isModule } from '../index.js';
import { planModuleDeparture, applyModuleDeparture } from '../lifecycle/departure.js';
import { sourceRevision } from './inventory.js';
import {
  acknowledge,
  closed,
  expiry,
  id,
  localState,
  post,
  verifiedConnection,
  type Connection,
} from './session.js';

const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const intentSchema = Type.Object(
  {
    id,
    organizationId: id,
    projectId: id,
    connectionId: id,
    revision: hash,
    action: Type.Union([
      Type.Literal('install'),
      Type.Literal('enable'),
      Type.Literal('disable'),
      Type.Literal('remove'),
      Type.Literal('eject'),
    ]),
    name: id,
    planId: Type.Union([hash, Type.Null()]),
    expiresAt: expiry,
  },
  closed,
);
const response = Type.Object({ intent: Type.Union([intentSchema, Type.Null()]) }, closed);
type Intent = Static<typeof intentSchema>;

function valid(session: Connection, intent: Intent) {
  if (session.expiresAt <= Date.now() || intent.expiresAt <= Date.now())
    throw new Error('Expired intent or connection.');
}

async function preview(root: string, { name, action }: Intent) {
  const options = { app: 'api' };
  if (action === 'install') return planModules(root, name, options);
  if (action === 'disable' || action === 'enable')
    return planModuleActivation(root, name, action, options);
  return planModuleDeparture(root, name, action, options);
}

async function apply(root: string, { name, action }: Intent, localId: string) {
  const options = { app: 'api' };
  if (action === 'install') await applyModules(root, name, localId, options);
  else if (action === 'disable' || action === 'enable')
    await applyModuleActivation(root, name, action, localId, options);
  else await applyModuleDeparture(root, name, action, localId, options);
}

export async function processProjectIntent(root: string, approvedPlan?: string) {
  const { fs, session, store, file } = await verifiedConnection(root);
  if (session.scope !== 'actions') throw new Error('Pair this checkout with the actions scope.');
  const result = await post(session, 'next');
  if (!Value.Check(response, result)) throw new Error('Invalid module intent.');
  const { intent } = result;
  if (!intent) return { state: 'idle' };
  const { id, organizationId, projectId, connectionId, revision, action, name, expiresAt } = intent;
  if (
    !isModule(name) ||
    session.organizationId !== organizationId ||
    session.projectId !== projectId ||
    session.connectionId !== connectionId
  )
    throw new Error('Mismatched project, connection or module.');
  const receipt = (state: string, details: object = {}) =>
    acknowledge(session, 'receipt', { id, state, ...details });
  const key = digest(JSON.stringify([session.origin, file, connectionId, id])) + '.intent';
  const stamp = digest(
    JSON.stringify([
      id,
      organizationId,
      projectId,
      connectionId,
      revision,
      action,
      name,
      expiresAt,
    ]),
  );
  const prior = await store.read(key, 256);
  if (prior !== undefined) {
    if (prior !== stamp + ':' + intent.planId)
      throw new Error('Intent already claimed. Inspect local changes before recovery.');
    await receipt('applied');
    return { id, state: 'applied', replayed: true };
  }
  if (approvedPlan !== undefined && intent.planId !== approvedPlan)
    throw new Error('Wait for approval of the exact local plan.');
  const checkRevision = async () => {
    if ((await sourceRevision(fs)) !== revision)
      throw new Error('Stale source revision. Sync and request a new plan.');
    valid(session, intent);
  };
  const reject = () => receipt('rejected').catch(() => undefined);
  const review = async () => {
    await checkRevision();
    if (!intent.planId) await receipt('planning');
    const plan = await preview(fs.root, intent);
    if (plan.files.some((f) => f.status === 'conflict'))
      throw new Error('Resolve local module conflicts.');
    const planId = digest(JSON.stringify([stamp, plan.planId]));
    if (intent.planId && intent.planId !== planId) throw new Error('Stale intent plan.');
    const files = plan.files
      .filter((f) => f.status !== 'unchanged')
      .map(({ path, status }) => ({ path, status }));
    const summary = {
      fileCount: files.length,
      permissions: [
        ...new Set(
          (action === 'install'
            ? orderModules([name], catalog).map((item) => item.name)
            : [name]
          ).flatMap((module) => modulePermissionIds(module, plan.target)),
        ),
      ].sort(),
      migration: 'migration' in plan && plan.migration.sql.length > 0,
    };
    await checkRevision();
    return { planId, localId: plan.planId, files, summary };
  };
  const { planId, localId, files, summary } = await review().catch(async (error: unknown) => {
    await reject();
    throw error;
  });
  if (approvedPlan === undefined) {
    if (!intent.planId) await receipt('planned', { planId, ...summary });
    return {
      id,
      state: intent.planId ? 'approved' : 'planned',
      action,
      name,
      planId,
      files,
      ...summary,
    };
  }
  // Exclusive local claim survives a process crash. Never automatically replay a partial write.
  await store.create(key, 'claimed');
  try {
    const fresh = await verifiedConnection(fs.root);
    if (fresh.file !== file || fresh.session.token !== session.token)
      throw new Error('Connection changed.');
    await acknowledge(session, 'confirm', { intent });
    await receipt('applying');
    await checkRevision();
    const current = await localState(fs.root);
    if (
      current.file !== file ||
      !current.session ||
      !('token' in current.session) ||
      current.session.token !== session.token
    )
      throw new Error('Checkout disconnected or replaced.');
    valid(session, intent);
    await apply(fs.root, intent, localId);
  } catch (error) {
    await reject();
    throw error;
  }
  await store.save(key, stamp + ':' + planId);
  await receipt('applied');
  return { id, state: 'applied', action, name, planId };
}
