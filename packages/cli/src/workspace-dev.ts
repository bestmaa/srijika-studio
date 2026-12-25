import { createHash } from 'node:crypto';
import {
  disclosurePolicy,
  parseMixedWorkspace,
  prepareWorkspaceBuild,
  SrijikaProjectFileSystem,
  validateMixedWorkspace,
  type MixedApp,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { startDevelopment, type DevelopmentStep } from './workspace-dev-process.js';

const manifest = 'srijika.workspace.json';
const config = 'srijika.dev.json';
const limit = 64 * 1024;

function object(value: unknown, allowed?: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (!allowed || Object.keys(value).every((key) => allowed.includes(key)))
  );
}

function command(app: MixedApp, value: unknown): DevelopmentStep {
  if (!object(value, ['argv', 'readyPort', 'timeoutMs']))
    throw new Error('Invalid development command.');
  const argv = value['argv'],
    port = value['readyPort'],
    timeout = value['timeoutMs'];
  if (
    !Array.isArray(argv) ||
    !argv.length ||
    argv.length > 64 ||
    !argv.every(
      (arg): arg is string => typeof arg === 'string' && arg.length <= 1024 && !/\p{Cc}/u.test(arg),
    ) ||
    !/^[a-z0-9][a-z0-9_.+-]{0,63}$/i.test(argv[0]!) ||
    /\.(?:cmd|bat)$/i.test(argv[0]!)
  )
    throw new Error('Use an executable name and a bounded argument array for development.');
  if (
    port !== undefined &&
    (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
  )
    throw new Error('Choose a loopback readiness port from 1 to 65535.');
  if (
    timeout !== undefined &&
    (port === undefined ||
      typeof timeout !== 'number' ||
      !Number.isInteger(timeout) ||
      timeout < 100 ||
      timeout > 120000)
  )
    throw new Error('Choose a readiness timeout from 100 to 120000 ms with a port.');
  return {
    id: app.id,
    root: app.root,
    argv,
    ...(port !== undefined && { readyPort: port, timeoutMs: timeout ?? 30000 }),
  };
}

function commands(source: string, apps: MixedApp[], selected?: string) {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('Invalid development configuration JSON.');
  }
  if (!object(data, ['version', 'commands']) || data['version'] !== 1 || !object(data['commands']))
    throw new Error('Use version 1 with a commands object in srijika.dev.json.');
  const jobs = new Map<string, DevelopmentStep>();
  const byId = new Map(apps.map((app) => [app.id, app]));
  for (const [id, value] of Object.entries(data['commands'])) {
    const app = byId.get(id);
    if (!app) throw new Error('Development commands must belong to registered applications.');
    jobs.set(id, command(app, value));
  }
  const steps: DevelopmentStep[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const ports = new Set<number>();
  function add(id: string) {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new Error('Development dependencies contain a cycle.');
    const target = jobs.get(id);
    if (!target) throw new Error('Provide a command for the selected app and every dependency.');
    visiting.add(id);
    for (const dependency of byId.get(id)!.dependsOn ?? []) add(dependency);
    visiting.delete(id);
    if (target.readyPort) {
      if (ports.has(target.readyPort)) throw new Error('Use separate readiness ports.');
      ports.add(target.readyPort);
    }
    done.add(id);
    steps.push(target);
  }
  for (const id of selected ? [selected] : [...jobs.keys()].sort()) add(id);
  if (!steps.length || steps.length > 16)
    throw new Error('Select between 1 and 16 development commands.');
  return steps;
}

async function prepare(root: string, selected?: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const registryFile = await fs.readText(manifest, 256 * 1024);
  const registry = parseMixedWorkspace(registryFile.source);
  await validateMixedWorkspace(fs, registry);
  const parent = await disclosurePolicy(fs.root);
  if (!parent.allowsPath(config) || !parent.allowsPath(manifest))
    throw new Error('Development configuration is withheld by policy.');
  if (!(await fs.isRegularFile(config)))
    throw new Error('Declare the reviewed commands in srijika.dev.json.');
  const configFile = await fs.readText(config, limit);
  const steps = commands(configFile.source, registry.apps, selected);
  const policies = new Map<string, string>();
  for (const step of steps) {
    const child = await disclosurePolicy(fs.resolve(step.root));
    const fields = [step.id, step.root, ...step.argv, step.argv.join(' ')];
    if (
      !parent.allowsPath(step.root) ||
      fields.some((field) => !parent.allowsText(field) || !child.allowsText(field)) ||
      step.argv.some((arg) => /^--?(?:password|token|secret|authorization|api[-_]?key)$/i.test(arg))
    )
      throw new Error('A selected development command is withheld by policy.');
    policies.set(step.id, child.revision);
  }
  // Reuse the bounded source, toolchain, environment and disclosure fingerprints.
  const { plan: snapshot, assertFresh } = await prepareWorkspaceBuild(fs.root, { full: true });
  const planId = createHash('sha256')
    .update(
      JSON.stringify([
        'dev-v1',
        snapshot.planId,
        selected,
        process.execPath,
        registryFile.source,
        configFile.source,
        steps,
      ]),
    )
    .digest('hex');
  async function directory(step: DevelopmentStep, startedRoots: readonly string[]) {
    await fs.inspectDirectory(step.root);
    const path = fs.resolve(step.root);
    if (
      (await fs.readText(manifest, 256 * 1024)).source !== registryFile.source ||
      (await fs.readText(config, limit)).source !== configFile.source ||
      (await disclosurePolicy(fs.root)).revision !== parent.revision ||
      (await disclosurePolicy(path)).revision !== policies.get(step.id)
    )
      throw new Error('Development configuration changed. Preview again.');
    try {
      // A running service can create runtime files while its dependents wait.
      await assertFresh(startedRoots);
    } catch (cause) {
      throw new Error('Development inputs changed or could not be verified. Preview again.', {
        cause,
      });
    }
    return path;
  }
  return { plan: { version: 1, planId, steps }, directory };
}

export async function runWorkspaceDev(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['app', 'apply', 'json']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace dev accepts one registry root.');
  const json = booleanOption(parsed, 'json');
  const reviewed = stringOption(parsed, 'apply');
  const { plan, directory } = await prepare(root, stringOption(parsed, 'app'));
  if (reviewed === undefined) {
    if (json) console.log(JSON.stringify(plan));
    else {
      console.log('Development plan · ' + plan.planId);
      for (const step of plan.steps)
        console.log(
          [
            step.id,
            step.root,
            JSON.stringify(step.argv),
            ...(step.readyPort
              ? ['127.0.0.1:' + step.readyPort + ' within ' + step.timeoutMs + ' ms']
              : []),
          ].join(' · '),
        );
      console.log(
        'Review the commands and their sources in a trusted checkout. Repeat with --apply ' +
          plan.planId,
      );
    }
    return 0;
  }
  if (reviewed !== plan.planId)
    throw new Error('Stale development plan. Preview again before starting.');
  const result = await startDevelopment(plan.steps, directory);
  if (json) console.log(JSON.stringify({ planId: plan.planId, ...result }));
  else console.log([result.status, result.app, result.message].filter(Boolean).join(' · '));
  return result.code;
}
