import { basename, dirname, resolve } from 'node:path';
import {
  cancelProductWork,
  parseProductWorkJson,
  previewProductWork,
  productWorkStatus,
  ProductCheckFailure,
  runProductWork,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { previewBlueprint, createBlueprint } from './blueprint-create.js';

export const workHelp = `  srijika work plan <goal.json> --project dir [--json]
  srijika work run <goal.json> --project dir --apply planId [--jobs 1..8] [--json]
  srijika work status --project dir [--json]
  srijika work cancel --project dir --apply planId [--json]`;

export async function runWork(parsed: ParsedArguments, version: string) {
  const [action, file, ...extra] = parsed.positionals;
  const root = stringOption(parsed, 'project');
  if (!root || extra.length) throw new Error(workHelp);
  const common = ['project', 'json'];
  const json = booleanOption(parsed, 'json');
  const output = (value: object, ok = true) => {
    console.log(JSON.stringify(value, null, json ? undefined : 2));
    return ok ? 0 : 1;
  };
  const approval = stringOption(parsed, 'apply');
  if (action === 'status' && !file) {
    assertKnownOptions(parsed, common);
    return output(await productWorkStatus(root));
  }
  if (action === 'cancel' && !file && approval) {
    assertKnownOptions(parsed, [...common, 'apply']);
    return output(await cancelProductWork(root, approval));
  }
  if (!file || (action !== 'plan' && action !== 'run')) throw new Error(workHelp);
  assertKnownOptions(parsed, action === 'plan' ? common : [...common, 'apply', 'jobs']);
  const path = resolve(file);
  const fs = await SrijikaProjectFileSystem.open(dirname(path));
  if ((await fs.inspectRegularFile(basename(path))).nlink !== 1)
    throw new Error('Choose a single local goal file.');
  const goal = parseProductWorkJson((await fs.readText(basename(path), 65536)).source);
  const host = { version, preview: previewBlueprint, create: createBlueprint };
  if (action === 'plan') return output(await previewProductWork(root, goal, host));
  if (!approval) throw new Error('Review work plan first and pass --apply with the plan ID.');
  const jobs = stringOption(parsed, 'jobs') ?? '2';
  if (!/^[1-8]$/u.test(jobs)) throw new Error('Choose between one and eight jobs.');
  const control = new AbortController();
  const stop = () => control.abort();
  process.on('SIGINT', stop);
  try {
    const result = await runProductWork(root, goal, host, approval, {
      jobs: Number(jobs),
      signal: control.signal,
    });
    return output(result, result.checkpoint.state === 'completed');
  } catch (error) {
    if (error instanceof ProductCheckFailure)
      return output({ state: 'failed', task: error.task, proof: error.proof }, false);
    throw error;
  } finally {
    process.off('SIGINT', stop);
  }
}
