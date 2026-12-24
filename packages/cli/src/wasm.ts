import {
  applyWasmClient,
  checkWasmInterfaces,
  planWasmClient,
  snapshotWasmInterfaces,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWasm(parsed: ParsedArguments) {
  const [action, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Choose one project directory for the WebAssembly command.');
  const json = booleanOption(parsed, 'json');
  if (action === 'snapshot') {
    assertKnownOptions(parsed, ['json']);
    const snapshot = await snapshotWasmInterfaces(root);
    console.log(JSON.stringify(snapshot, null, json ? 0 : 2));
    return snapshot.unknown.length ? 2 : 0;
  }
  if (action === 'check') {
    assertKnownOptions(parsed, ['baseline', 'json']);
    const baseline = stringOption(parsed, 'baseline');
    if (!baseline) throw new Error('Select a reviewed project-relative --baseline.');
    const result = await checkWasmInterfaces(root, baseline);
    if (json) console.log(JSON.stringify(result));
    else {
      console.log('WebAssembly compatibility · ' + result.status);
      for (const change of result.changes)
        console.log(
          [change.kind, change.module, change.surface, change.name, change.reason].join(' · '),
        );
      for (const note of result.unknown)
        console.log(['unknown', note.file, note.reason].join(' · '));
    }
    return result.status === 'compatible' ? 0 : result.status === 'breaking' ? 1 : 2;
  }
  if (action === 'client') {
    assertKnownOptions(parsed, ['module', 'apply', 'json']);
    const module = stringOption(parsed, 'module');
    if (!module) throw new Error('Select the reviewed --module.');
    const apply = stringOption(parsed, 'apply');
    const plan = apply
      ? await applyWasmClient(root, module, apply)
      : await planWasmClient(root, module);
    if (json) console.log(JSON.stringify(plan));
    else {
      console.log(
        'WebAssembly client · ' +
          ('status' in plan ? String(plan.status) : 'plan') +
          ' · ' +
          plan.planId,
      );
      for (const file of plan.files) console.log(file.file);
    }
    return 0;
  }
  throw new Error('Choose wasm snapshot, check or client.');
}
