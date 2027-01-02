import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { disclosurePolicy } from '../disclosure.js';
import { digest, writePlan } from '../backend/modules/files.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { activeGuardPacks, closed, guardInput, inspectGuardPack, sha } from './packs.js';

export { inspectGuardPack };
const path = 'srijika.guard.json';
const mode = Type.Union([
  Type.Literal('off'),
  Type.Literal('observe'),
  Type.Literal('balanced'),
  Type.Literal('strict'),
]);
const schema = Type.Object(
  {
    version: Type.Literal(1),
    mode,
    packs: Type.Optional(
      Type.Array(Type.Object({ path: Type.String({ maxLength: 512 }), sha256: sha }, closed), {
        maxItems: 16,
      }),
    ),
  },
  closed,
);

export type GuardMode = Static<typeof mode>;
export type GuardPolicy = Awaited<ReturnType<typeof resolveGuardPolicy>>;

export async function initGuard(root: string, choice: string) {
  if (!Value.Check(mode, choice)) throw new Error('Choose off, observe, balanced or strict.');
  const fs = await FS.open(root);
  if (await fs.isRegularFile(path)) throw new Error('Review the existing srijika.guard.json file.');
  const source = JSON.stringify({ version: 1, mode: choice, packs: [] }, null, 2) + '\n';
  await writePlan(fs, [{ path, status: 'create', current: null, edited: false, source }]);
  return { path, mode: choice };
}

export async function resolveGuardPolicy(root: string, forceStrict = false) {
  const fs = await FS.open(root);
  const configured = await fs.isRegularFile(path);
  const config = configured ? (await guardInput(fs, path)).value : { version: 1, mode: 'off' };
  if (!Value.Check(schema, config))
    throw new Error('Invalid srijika.guard.json. Use version 1, mode and optional approved packs.');
  const selected = forceStrict ? 'strict' : config.mode;
  const packs = [];
  if (selected !== 'off')
    for (const pin of config.packs ?? []) {
      packs.push(await inspectGuardPack(root, pin.path, pin.sha256));
    }
  const active = await activeGuardPacks(fs, packs);
  const tests =
    selected === 'strict' ||
    active.some((pack) => pack.requirements.some((pin) => pin.checks.includes('tests')));
  const exposure = await disclosurePolicy(fs.root);
  const policyId = digest(
    JSON.stringify([1, selected, config, exposure.revision, active.map((p) => p.sha256)]),
  );
  return {
    configured,
    mode: selected,
    policyId,
    tests,
    activePacks: active.map((p) => p.manifest.name),
    disabledPacks: packs.length - active.length,
  };
}
