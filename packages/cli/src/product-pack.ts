import {
  applyProductPackChange,
  backendTarget,
  downloadProductPack,
  packActions,
  planProductPackChange,
  processProductPack,
  resolveProductPack,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export const packHelp = `  srijika pack inspect|install|upgrade|disable|enable|remove|rollback <pack.json> [--project dir]
               [--target typescript|go|rust|python] [--bindings names] [--sha256 digest]
               [--apply planId] [--migration-consent digest] [--json]
  srijika pack download <pack.json> --sha256 digest --origin url --registry-id id --key publicKey [--device id]
  srijika pack process --project dir --origin url --registry-id id --key publicKey [--apply planId | --interrupt planId]`;

export async function runPack(parsed: ParsedArguments) {
  const [action, path, ...extra] = parsed.positionals;
  const common = ['project', 'json', 'target', 'bindings'];
  const registry = ['origin', 'registry-id', 'key'];
  const change = ['apply', 'migration-consent'];
  const option = (name: string) => stringOption(parsed, name);
  const need = (name: string) => {
    const s = option(name);
    if (!s) throw new Error('Choose --' + name + '.');
    return s;
  };
  const json = booleanOption(parsed, 'json');
  const root = option('project') ?? process.cwd();
  const target = option('target'),
    bindings = option('bindings');
  const options = {
    ...(target !== undefined && { target: backendTarget(target) }),
    ...(bindings !== undefined && { bindings: bindings.split(',') }),
  };
  const approval = option('apply'),
    consent = option('migration-consent'),
    interrupt = option('interrupt');
  if (consent && !approval) throw new Error('Migration consent requires the matching plan ID.');
  const trust = () => ({
    origin: need('origin'),
    registryId: need('registry-id'),
    publicKey: need('key'),
  });
  const output = (value: object, ok = true) => {
    console.log(JSON.stringify(value, null, json ? undefined : 2));
    return ok ? 0 : 1;
  };
  if (action === 'process' && !path) {
    assertKnownOptions(parsed, [...common, ...registry, ...change, 'interrupt']);
    if (interrupt && approval) throw new Error('Do not combine --interrupt and --apply.');
    const result = await processProductPack(need('project'), {
      ...options,
      ...trust(),
      ...(approval && { apply: approval }),
      ...(consent && { migrationConsent: consent }),
      ...(interrupt && { interrupt }),
    });
    return output(result, result.status !== 'blocked' && result.status !== 'review-interruption');
  }
  if (!path || extra.length) throw new Error('Choose one project-relative pack manifest.');
  const sha256 = option('sha256');
  const selection = { ...options, ...(sha256 && { sha256 }) };
  if (action === 'inspect' || action === 'download') {
    assertKnownOptions(parsed, [
      ...common,
      'sha256',
      ...(action === 'download' ? [...registry, 'device'] : []),
    ]);
    const resolve = async () => {
      if (action === 'inspect') return resolveProductPack(root, path, selection);
      const token = process.env['SRIJIKA_REGISTRY_TOKEN'];
      const device = option('device');
      const keys = trust();
      if (token && keys.origin !== process.env['SRIJIKA_REGISTRY_ORIGIN'])
        throw new Error('Bind the registry credential to the exact origin.');
      return downloadProductPack(root, path, {
        ...keys,
        ...options,
        sha256: need('sha256'),
        ...(device && { device }),
        ...(token && { token }),
      });
    };
    const { manifest, digest, order, target, bindings } = await resolve();
    return output({ manifest, digest, order, target, bindings });
  }
  const mode = packActions.find((id) => id === action);
  if (!mode)
    throw new Error(
      'Expected pack inspect, download, install, upgrade, disable, enable, remove, rollback or process.',
    );
  assertKnownOptions(parsed, [...common, 'sha256', 'dry-run', ...change]);
  if (booleanOption(parsed, 'dry-run') && approval)
    throw new Error('Preview and apply separately.');
  const plan = approval
    ? await applyProductPackChange(root, path, mode, approval, {
        ...selection,
        ...(consent && { migrationConsent: consent }),
      })
    : await planProductPackChange(root, path, mode, selection);
  return output({ ...plan, applied: !!approval }, !plan.blockers.length);
}
