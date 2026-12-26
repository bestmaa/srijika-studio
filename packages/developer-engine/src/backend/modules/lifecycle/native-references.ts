import { posix } from 'node:path';
import { parser as rustParser } from '@lezer/rust';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../../../project-filesystem.js';
import { parseGo } from '../../go-syntax.js';
import { digest } from '../files.js';
import type { Native } from '../support.js';

const ignored = new Set([...SRIJIKA_IGNORED_PROJECT_DIRECTORIES, '__pycache__', '.venv', 'venv']);
const bindingManifest = /^srijika\.(?:bindings|module-providers)\.json$/u;
const pythonWildcard = /\bfrom\s+[\w.]*modules\s+import\s+\*/u;
const candidates = {
  go: /\.(?:go|s|c|h|cc|cpp)$|^go\.(mod|work)$/iu,
  rust: /\.rs$|^Cargo\.toml$/iu,
  python: /\.py[wi]?$|^pyproject\.toml$|^setup\.cfg$/iu,
};

function goReference(path: string, source: string, modulePath: RegExp) {
  if (!path.endsWith('.go')) return modulePath.test(source);
  if (/\/\/go:(embed|linkname)\s/u.test(source)) return true;
  // Review all platforms and tests. A build tag cannot hide a local caller.
  const parsed = parseGo(
    {
      path: 'candidate.go',
      source: source.replace(/^[ \t]*\/\/\s*(?:go:build|\+build)\b.*$/gmu, ''),
    },
    { os: 'linux', arch: 'amd64', tags: ['cgo'], tests: true },
  );
  return (
    !parsed ||
    parsed.diagnostics.length > 0 ||
    parsed.imports.some(({ specifier }) => modulePath.test(specifier))
  );
}

function rustReference(
  path: string,
  source: string,
  name: string,
  modulePath: RegExp,
  inApi: boolean,
) {
  if (!path.endsWith('.rs')) return modulePath.test(source);
  if (modulePath.test(source)) return true;
  const mention = new RegExp(String.raw`\b${name}\b`, 'u');
  const scoped = new RegExp(String.raw`::\s*(?:r#)?${name}\b`, 'u');
  const grouped = new RegExp(String.raw`[,{]\s*(?:r#)?${name}\b`, 'u');
  const tree = rustParser.parse(source);
  let affected = false;
  let offset = 0;
  const code: string[] = [];
  tree.iterate({
    enter(node) {
      if (node.name !== 'BlockComment' && node.name !== 'LineComment') return;
      code.push(source.slice(offset, node.from), ' '.repeat(node.to - node.from));
      offset = node.to;
      return false;
    },
  });
  const clean = code.join('') + source.slice(offset);
  tree.iterate({
    enter(node) {
      if (node.type.isError) affected = true;
      if (
        ![
          'UseDeclaration',
          'ScopedIdentifier',
          'ScopedTypeIdentifier',
          'ModItem',
          'Attribute',
          'MacroInvocation',
          'MacroDefinition',
        ].includes(node.name)
      )
        return;
      const text = clean.slice(node.from, node.to);
      // An inline module can contain ordinary variables with the same name.
      const candidate = node.name === 'ModItem' ? text.split('{', 1)[0]! : text;
      if (
        // A sibling crate may import or re-export a module through a separate alias.
        (mention.test(candidate) &&
          (inApi || /\bmodules\b/u.test(candidate) || scoped.test(candidate))) ||
        (node.name === 'UseDeclaration' &&
          (grouped.test(candidate) ||
            /\binclude(?:_str|_bytes)?\s+as\b/u.test(candidate) ||
            /\bmodules\b[\s\S]*(?:\*|\bas\b)/u.test(candidate))) ||
        (node.name === 'MacroInvocation' &&
          /^(?:[\w:]+::)?include(?:_str|_bytes)?\s*!\s*[({[]\s*(?!\s|"|r#*")/u.test(text))
      )
        affected = true;
    },
  });
  return affected;
}

export async function nativeReferences(
  fs: SrijikaProjectFileSystem,
  target: Native,
  prefix: string,
  name: string,
  owned: readonly string[],
  generated: readonly string[],
  providerChanges: boolean,
) {
  const dir = name.replaceAll('-', '_');
  const path = prefix + 'src/shared/modules/' + dir;
  const modulePath = new RegExp(
    String.raw`(?:^|[/\\])(?:src[/\\]shared[/\\])?modules[/\\]${dir}(?:[./\\'"\s]|$)`,
    'mu',
  );
  const pythonNames = String.raw`\b(?:${dir}${providerChanges ? '|providers' : ''}|importlib|__import__|runpy|exec|eval|getattr|globals|locals)\b`;
  const pythonReference = new RegExp(pythonNames, 'u');
  const extra = await fs.walkFiles([path], {
    maximumFiles: 512,
    maximumEntries: 4096,
    ignoredDirectoryNames: ignored,
  });
  const affected = new Set(
    extra.map((file) => file.relativePath).filter((file) => !owned.includes(file)),
  );
  const candidatesForTarget = candidates[target];
  const files = await fs.walkFiles([''], {
    maximumFiles: 5000,
    maximumEntries: 40000,
    allowIgnoredDirectorySymlinks: true,
    ignoredDirectoryNames: ignored,
    acceptFile: (file) => candidatesForTarget.test(file) || bindingManifest.test(file),
  });
  const inputs: string[] = [];
  let total = 0;
  for (const { relativePath: file } of files) {
    if (owned.includes(file) || generated.includes(file)) continue;
    const { source, size } = await fs.readText(file, 1024 * 1024);
    total += size;
    if (total > 32 * 1024 * 1024)
      throw new Error('Native module reference scan exceeds 32 MiB. Review manually.');
    inputs.push(file, digest(source));
    if (bindingManifest.test(posix.basename(file))) {
      if (modulePath.test(JSON.stringify(JSON.parse(source)))) affected.add(file);
      continue;
    }
    if (
      target === 'go'
        ? goReference(file, source, modulePath)
        : target === 'rust'
          ? file === prefix + 'build.rs' ||
            (file === prefix + 'Cargo.toml' && /^[ \t]*build[ \t]*=[ \t]*['"]/mu.test(source)) ||
            rustReference(file, source, dir, modulePath, file.startsWith(prefix))
          : pythonReference.test(source) || pythonWildcard.test(source)
    )
      affected.add(file);
  }
  return { affected: [...affected].sort(), revision: digest(JSON.stringify(inputs)) };
}
