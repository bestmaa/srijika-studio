import { pythonFactory } from './python-project.js';
import { parseGo } from '../go-syntax.js';
import { goOptions } from '../go-options.js';
import { implementationNames } from '../binding-symbols.js';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import type { Binding, Native } from './support.js';
import { digest } from './files.js';

const manifest = 'srijika.module-providers.json';

function record(input: unknown, keys: string[]): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !keys.includes(key))
  )
    throw new Error('Invalid ' + manifest + '.');
  return input as Record<string, unknown>;
}

export type Providers = Partial<Record<Binding, { file: string; symbol: string; hash: string }>>;

export async function moduleProviders(
  fs: SrijikaProjectFileSystem,
  target: Native,
  required: Set<Binding>,
  names: string[],
) {
  const bindings: Providers = {};
  const optional = target === 'python' && names.includes('settings');
  if (!required.size && !optional) return bindings;
  if (!required.size && !(await fs.isRegularFile(manifest))) return bindings;
  if (!(await fs.isRegularFile(manifest)))
    throw new Error('Missing ' + [...required].join(', ') + ' binding. Add ' + manifest + '.');
  const { source } = await fs.readText(manifest, 64 * 1024);
  const keys = ['version', 'files', 'delivery'];
  if (target === 'python') keys.push('queue', 'cache');
  const data = record(JSON.parse(source), keys);
  if (optional && 'cache' in data) required.add('cache');
  if (target === 'python' && names.includes('notifications') && 'queue' in data)
    required.add('queue');
  if (data['version'] !== 1) throw new Error('Expected version 1 in ' + manifest + '.');
  for (const key of required) {
    const error = 'Missing or invalid ' + key + ' binding in ' + manifest + '.';
    if (!data[key]) throw new Error(error);
    const { file, symbol } = record(data[key], ['file', 'symbol']);
    if (typeof file !== 'string' || typeof symbol !== 'string') throw new Error(error);
    if (target === 'python') {
      const content = await pythonFactory(fs, file, symbol, error);
      bindings[key] = { file, symbol, hash: digest(content) };
      continue;
    }
    if (
      !/^src\/shared\/(?!modules\/|node_modules\/)[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.(?:go|rs)$/u.test(
        file,
      ) ||
      !file.endsWith(target === 'go' ? '.go' : '.rs') ||
      file.endsWith('_test.go') ||
      !(await fs.isRegularFile(file))
    )
      throw new Error(error);
    const content = await fs.readText(file, 256 * 1024);
    if (target === 'go') {
      const parsed = parseGo(
        { path: file, source: content.source },
        { ...(await goOptions(fs)), tests: false },
      );
      if (!parsed || parsed.diagnostics.length || !parsed.exports.includes(symbol))
        throw new Error(error);
    }
    if (!implementationNames(target, file, content.source, true).has(symbol))
      throw new Error(error);
    bindings[key] = { file, symbol, hash: digest(content.source) };
  }
  return bindings;
}
