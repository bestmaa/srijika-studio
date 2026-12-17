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

export async function moduleProviders(
  fs: SrijikaProjectFileSystem,
  target: Native,
  required: Set<Binding>,
) {
  const bindings: Partial<Record<Binding, { file: string; symbol: string; hash: string }>> = {};
  if (!required.size) return bindings;
  if (!(await fs.isRegularFile(manifest)))
    throw new Error('Missing ' + [...required].join(', ') + ' binding. Add ' + manifest + '.');
  const { source } = await fs.readText(manifest, 64 * 1024);
  const data = record(JSON.parse(source), ['version', 'files', 'delivery']);
  if (data['version'] !== 1) throw new Error('Expected version 1 in ' + manifest + '.');
  for (const key of required) {
    const error = 'Missing or invalid ' + key + ' binding in ' + manifest + '.';
    if (!data[key]) throw new Error(error);
    const { file, symbol } = record(data[key], ['file', 'symbol']);
    if (
      typeof file !== 'string' ||
      typeof symbol !== 'string' ||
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
