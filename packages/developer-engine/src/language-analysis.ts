import { posix } from 'node:path';
import {
  classifySrijikaArchitecturePath,
  parseSrijikaProjectConfig,
  type SrijikaArchitectureOwnership,
} from '@srijika/architecture-rules';
import { SrijikaArchitectureIndex } from './architecture.js';
import { projectIdentity } from './artifact-store.js';
import { loadProjectImpact } from './backend/context.js';
import {
  BackendImpactIndex,
  compareText,
  digest,
  sourceAt,
  type BackendImpactGraph,
  type ImpactEdge,
  type ImpactLocation,
  type ImpactNode,
} from './backend/impact.js';
import { discloseGraph, disclosurePolicy } from './disclosure.js';
import {
  createExtensionRequest,
  parseExtensionManifest,
  validateExtensionResult,
  type ExtensionDiagnostic,
  type ExtensionManifest,
} from './extension.js';
import {
  languageAnalysisVersion,
  languageFileLimit,
  type LanguageAnalysisOptions,
  type LanguageAnalysisReport,
  type LanguageProvider,
  type LanguageRule,
  type LanguageSource,
} from './language-contract.js';
import { languagePath, languageSlug, loadLanguageFacts, sourceLines } from './language-facts.js';
import {
  SrijikaProjectFileSystem,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  sameFileIdentity,
} from './project-filesystem.js';

export type {
  LanguageAnalysisOptions,
  LanguageAnalysisReport,
  LanguageFacts,
  LanguageImport,
  LanguageOwnerKind,
  LanguageProvider,
  LanguageRule,
  LanguageSource,
  LanguageSymbol,
} from './language-contract.js';

type Provider = Omit<LanguageProvider, 'manifest'> & { manifest: ExtensionManifest };
type Facts = ReturnType<typeof loadLanguageFacts>;
type FileResult = LanguageAnalysisReport['files'][number];
type Readable = { result: FileResult; byteRevision: string; facts?: Facts; provider: Provider };
type CacheEntry = { facts: Facts; inspect: LanguageProvider['inspect'] };

const hex = /^[a-f0-9]{64}$/u;
const scopes = [
  'outside',
  'feature',
  'slot',
  'part',
  'shared-ui',
  'shared-widget',
  'shared-capability',
];
const stable = (a: string, b: string) => compareText(a, b);
const lineLimit = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= 10_000;
function configuration(options: LanguageAnalysisOptions) {
  if (
    !languageSlug.test(options.project) ||
    typeof options.authorize !== 'function' ||
    !options.roots.length ||
    options.roots.length > 12 ||
    options.roots.some((path) => path !== '.' && !languagePath(path)) ||
    !options.providers.length ||
    options.providers.length > 8 ||
    (options.maxLines !== undefined && !lineLimit(options.maxLines)) ||
    (options.mode !== undefined && options.mode !== 'incremental' && options.mode !== 'full')
  )
    throw new Error('Select bounded project roots, language providers and line limits.');
  const match = new Map<string, Provider>();
  const ids = new Set<string>();
  for (const provider of options.providers) {
    const manifest = parseExtensionManifest(provider.manifest);
    if (
      ids.has(manifest.id) ||
      !manifest.capabilities.includes('analyze') ||
      manifest.permissions?.some((item) => item !== 'read') ||
      !languageSlug.test(provider.language) ||
      !hex.test(provider.implementationRevision) ||
      typeof provider.inspect !== 'function' ||
      !provider.suffixes.length ||
      provider.suffixes.length > 12
    )
      throw new Error('Choose a unique reviewed source-only language provider.');
    ids.add(manifest.id);
    for (const suffix of provider.suffixes) {
      if (
        !/^\.[a-z][a-z0-9.]{0,15}$/u.test(suffix) ||
        [...match.keys()].some((known) => known.endsWith(suffix) || suffix.endsWith(known))
      )
        throw new Error('Language provider suffixes must be unique and unambiguous.');
      match.set(suffix, { ...provider, manifest });
    }
  }
  const rules = new Map<string, LanguageRule>();
  if ((options.rules?.length ?? 0) > 16) throw new Error('Select at most sixteen framework rules.');
  for (const rule of options.rules ?? []) {
    if (
      !languageSlug.test(rule.framework) ||
      rules.has(rule.framework) ||
      (rule.maxLines !== undefined && !lineLimit(rule.maxLines)) ||
      (rule.ownerKinds !== undefined &&
        (!rule.ownerKinds.length || rule.ownerKinds.some((kind) => !scopes.includes(kind))))
    )
      throw new Error('Review the framework rule, line limit and owner scopes.');
    rules.set(rule.framework, {
      ...rule,
      ...(rule.ownerKinds && { ownerKinds: [...rule.ownerKinds] }),
    });
  }
  const revision = digest(
    JSON.stringify([
      options.project,
      [...new Set(options.roots)].sort(stable),
      options.maxLines ?? null,
      [...rules].sort(([a], [b]) => stable(a, b)),
      [...match]
        .sort(([a], [b]) => stable(a, b))
        .map(([suffix, item]) => [
          suffix,
          item.language,
          item.manifest,
          item.implementationRevision,
        ]),
    ]),
  );
  return { match, rules, revision };
}

function ownership(owner: SrijikaArchitectureOwnership) {
  return [owner.kind, owner.feature, owner.slot, owner.part, owner.shared]
    .filter(Boolean)
    .join('/');
}

// The generic language contract checks private boundaries conservatively.
// Native framework entry and capability checks still run in the native validator.
function privateImport(origin: SrijikaArchitectureOwnership, target: SrijikaArchitectureOwnership) {
  if (target.kind === 'outside' || ownership(origin) === ownership(target)) return false;
  if (target.shared) return !target.relativeToShared?.startsWith('index.');
  return (
    origin.feature !== target.feature ||
    (target.slot !== undefined && target.slot !== origin.slot) ||
    (target.part !== undefined && target.part !== origin.part)
  );
}

function issue(
  code: string,
  message: string,
  file: string,
  severity: ExtensionDiagnostic['severity'] = 'error',
  location = sourceAt(file),
): ExtensionDiagnostic {
  return {
    code,
    message,
    severity,
    location: { file, line: location.line, column: location.column },
  };
}

const symbolId = (file: string, provider: Provider, name: string) =>
  'language/' + provider.manifest.id + '/' + file + '#' + name;

export class ProjectLanguageIndex {
  readonly #cache = new Map<string, CacheEntry>();
  readonly #architecture = new SrijikaArchitectureIndex();
  readonly #nativeImpact = new BackendImpactIndex();
  async analyze(root: string, options: LanguageAnalysisOptions): Promise<LanguageAnalysisReport> {
    const fs = await SrijikaProjectFileSystem.open(root);
    const configurationSnapshot = configuration(options);
    const { match, rules } = configurationSnapshot;
    const choose = (file: string) =>
      [...match].find(([suffix]) => file.toLowerCase().endsWith(suffix))?.[1];
    const [policy, identity, react, browser, workspace, backend, pkg] = await Promise.all([
      disclosurePolicy(fs.root),
      projectIdentity(fs),
      fs.isRegularFile('srijika.config.json'),
      fs.isRegularFile('srijika.browser.json'),
      fs.isRegularFile('srijika.workspace.json'),
      fs.isRegularFile('srijika.backend.json'),
      fs.isRegularFile('package.json'),
    ]);
    const full = options.mode === 'full';
    const nativeIndex = full ? new BackendImpactIndex() : this.#nativeImpact;
    const hasNative = react || browser || workspace || backend || pkg;
    const [base, native, config, sources] = await Promise.all([
      hasNative
        ? loadProjectImpact(fs.root, nativeIndex, {
            ...(pkg && !workspace && !backend && !browser && !react && { sourcePackage: true }),
            cache: 'off',
          }).then(({ graph }) => graph)
        : Promise.resolve<BackendImpactGraph>({
            revision: digest('empty-project-impact-v1'),
            nodes: [],
            edges: [],
          }),
      react
        ? (full ? new SrijikaArchitectureIndex() : this.#architecture).check(fs.root)
        : Promise.resolve(null),
      react
        ? fs
            .readText('srijika.config.json', 64 * 1024)
            .then(({ source }) => parseSrijikaProjectConfig(source))
        : Promise.resolve(null),
      fs.walkFilesWithStats([...new Set(options.roots)], {
        maximumFiles: 512,
        maximumEntries: 16_384,
        maximumDirectories: 4096,
        maximumDepth: 24,
        ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
        acceptFile: (file: string) => !!choose(file),
      }),
    ]);
    const classify = (file: string) =>
      classifySrijikaArchitecturePath(file, config ? { architecture: config.architecture } : {});
    const { graph: visible } = discloseGraph(base, policy);
    const nodes = new Map(visible.nodes.map((node) => [node.id, node]));
    const nativeFiles = new Map(
      visible.nodes
        .filter((node) => /(?:^|::)file\//u.test(node.id))
        .map((node) => [node.location.file, node.id]),
    );
    const edges: ImpactEdge[] = [...visible.edges];
    const diagnostics: ExtensionDiagnostic[] = [];
    const files: Readable[] = [];
    const all = sources.files.sort((a, b) => stable(a.relativePath, b.relativePath));
    const children = new Map<string, ReturnType<typeof disclosurePolicy>>();
    const keep = new Set<string>();
    let withheld = 0,
      total = 0,
      inspectedFiles = 0,
      reusedFiles = 0;

    for (const input of all) {
      const file = input.relativePath;
      const provider = choose(file)!;
      const permitted = async () => {
        try {
          return await options.authorize({
            project: options.project,
            file,
            extension: provider.manifest.id,
          });
        } catch {
          return false;
        }
      };
      const folder = posix.dirname(file);
      let scoped = children.get(folder);
      if (!scoped) {
        scoped = folder === '.' ? Promise.resolve(policy) : disclosurePolicy(fs.resolve(folder));
        children.set(folder, scoped);
      }
      const localPolicy = await scoped;
      const allowsText = (text: string) => policy.allowsText(text) && localPolicy.allowsText(text);
      if (
        !languagePath(file) ||
        !policy.allowsPath(file) ||
        !localPolicy.allowsPath(posix.basename(file)) ||
        !(await permitted())
      ) {
        withheld++;
        continue;
      }
      const stat = sources.stats.get(input.absolutePath)!;
      const owner = ownership(classify(file));
      const baseResult = { file, language: provider.language, owner };
      if (
        stat.size > languageFileLimit ||
        stat.nlink !== 1 ||
        (total += stat.size) > 8 * 1024 * 1024
      ) {
        diagnostics.push(
          issue('language.source-limit', 'Source exceeds the language analysis budget.', file),
        );
        files.push({
          result: { ...baseResult, status: 'unsupported' },
          provider,
          byteRevision: 'source-limit',
        });
        continue;
      }
      const read = await fs.readText(file, languageFileLimit);
      if (
        !read.source
          .split(/\r\n|[\r\n\u2028\u2029]/u)
          .every((line) => allowsText(line.replaceAll('\t', ' ')))
      ) {
        withheld++;
        continue;
      }
      const sourceRevision = digest(read.source);
      const inputValue: LanguageSource = {
        kind: 'language-source',
        version: languageAnalysisVersion,
        language: provider.language,
        file,
        sourceRevision,
        source: read.source,
      };
      const key = digest(
        JSON.stringify([
          identity,
          configurationSnapshot.revision,
          policy.revision,
          localPolicy.revision,
          file,
          sourceRevision,
        ]),
      );
      keep.add(key);
      const row = this.#cache.get(key);
      let facts: Facts | undefined;
      if (!full && row?.inspect === provider.inspect) {
        reusedFiles++;
        facts = row.facts;
      } else {
        inspectedFiles++;
        const request = createExtensionRequest(provider.manifest, {
          id: 'file-' + key.slice(0, 48),
          capability: 'analyze',
          project: { id: options.project, revision: sourceRevision },
          input: inputValue,
          limits: { memoryBytes: 2 * 1024 ** 3 },
        });
        try {
          const response = await provider.inspect(request);
          const result =
            'protocol' in response
              ? response
              : {
                  ...response,
                  protocol: 1,
                  id: request.id,
                  extension: request.extension,
                  revision: request.project.revision,
                };
          facts = loadLanguageFacts(validateExtensionResult(result, request), inputValue);
        } catch {
          facts = undefined;
        }
      }
      if (!(await permitted())) {
        keep.delete(key);
        withheld++;
        continue;
      }
      if (!sameFileIdentity(stat, await fs.inspectRegularFile(file))) {
        keep.delete(key);
        diagnostics.push(
          issue('language.stale-source', 'Source changed while analyzing this file.', file),
        );
        files.push({
          result: { ...baseResult, status: 'stale' },
          provider,
          byteRevision: sourceRevision,
        });
        continue;
      }
      if (facts?.status === 'ok' && facts.owner !== owner) {
        facts = undefined;
        diagnostics.push(
          issue('language.owner', 'Reported ownership disagrees with the project path.', file),
        );
      }
      if (
        facts?.status === 'ok' &&
        ((facts.framework !== undefined && !allowsText(facts.framework)) ||
          facts.names.some((item) => !allowsText(item.name)) ||
          facts.edges.some(
            ({ target, symbol }) => !allowsText(target) || (symbol && !allowsText(symbol)),
          ))
      ) {
        keep.delete(key);
        withheld++;
        continue;
      }
      const framework = facts?.status === 'ok' ? facts.framework : undefined;
      const rule = framework && rules.get(framework);
      const count = facts?.count ?? sourceLines(read.source).count;
      const maxLines = Math.min(options.maxLines ?? Infinity, (rule && rule.maxLines) || Infinity);
      if (count > maxLines)
        diagnostics.push(
          issue(
            'language.line-limit',
            'Source exceeds the configured maximum of ' + maxLines + ' lines.',
            file,
          ),
        );
      if (framework && !rule)
        diagnostics.push(
          issue('language.framework-unknown', 'Framework has no reviewed rule.', file, 'warning'),
        );
      if (rule && rule.ownerKinds && !rule.ownerKinds.includes(classify(file).kind))
        diagnostics.push(
          issue('language.framework-owner', 'Framework is unavailable to this owner scope.', file),
        );
      const state = !facts
        ? 'invalid'
        : facts.status === 'ok'
          ? facts.gaps.length || (framework && !rule)
            ? 'unsupported'
            : 'checked'
          : facts.status;
      if (!facts)
        diagnostics.push(
          issue(
            'language.invalid-result',
            'Language provider returned invalid or unavailable facts.',
            file,
          ),
        );
      if (facts?.status === 'stale')
        diagnostics.push(
          issue(
            'language.stale-facts',
            'Language facts belong to a different source revision.',
            file,
          ),
        );
      if (facts?.status === 'failed')
        diagnostics.push(
          issue(
            'language.provider-failed',
            'Language provider could not analyze this source.',
            file,
            'warning',
          ),
        );
      if (facts) {
        for (const diagnostic of facts.diagnostics) {
          if (allowsText(diagnostic.code) && allowsText(diagnostic.message))
            diagnostics.push({
              ...diagnostic,
              code: ('ext-' + provider.manifest.id + '.' + diagnostic.code).slice(0, 144),
            });
          else withheld++;
        }
        if (facts.status === 'ok') this.#cache.set(key, { facts, inspect: provider.inspect });
      }
      files.push({
        result: { ...baseResult, ...(framework && { framework }), status: state },
        provider,
        byteRevision: sourceRevision,
        ...(facts && { facts }),
      });
    }
    for (const [key] of this.#cache) if (!keep.has(key)) this.#cache.delete(key);

    const selected = new Map(files.map((row) => [row.result.file, row]));
    function add(node: ImpactNode) {
      if (!nodes.has(node.id)) nodes.set(node.id, node);
    }
    const link = (from: string, to: string, location: ImpactLocation, reason: string) =>
      edges.push({ from, to, reason, location, provenance: 'reviewed' });
    for (const { result, facts, provider } of files) {
      const { file } = result;
      const id = nativeFiles.get(file) ?? 'file/' + file;
      add({ id, kind: 'logic', label: posix.basename(file), location: sourceAt(file) });
      if (facts?.status !== 'ok') continue;
      for (const symbol of facts.names) {
        const item = symbolId(file, provider, symbol.name);
        add({
          id: item,
          kind: symbol.kind === 'type' ? 'contract' : 'logic',
          label: symbol.name,
          location: symbol.location,
        });
        link(id, item, symbol.location, 'Language symbol declaration');
      }
    }
    for (const { result, facts, provider } of files) {
      const { file } = result;
      const id = nativeFiles.get(file) ?? 'file/' + file;
      if (facts?.status === 'ok') {
        for (const gap of facts.gaps) {
          diagnostics.push(
            issue(
              'language.unsupported',
              'Language provider reported unsupported syntax.',
              file,
              'warning',
              gap.location,
            ),
          );
        }
        for (const item of facts.edges) {
          const target = selected.get(item.target);
          let targetId = target
            ? (nativeFiles.get(item.target) ?? 'file/' + item.target)
            : nativeFiles.get(item.target);
          if (item.symbol)
            targetId = target ? symbolId(item.target, target.provider, item.symbol) : undefined;
          if (!targetId || !nodes.has(targetId)) {
            result.status = 'unsupported';
            diagnostics.push(
              issue(
                'language.unresolved-import',
                'A language import could not be verified.',
                file,
                'warning',
                item.location,
              ),
            );
            continue;
          }
          if (privateImport(classify(file), classify(item.target)))
            diagnostics.push(
              issue(
                'language.private-import',
                'Import crosses a private ownership boundary.',
                file,
                'error',
                item.location,
              ),
            );
          link(id, targetId, item.location, 'Language import');
        }
      }
      if (result.status !== 'checked') {
        const item = 'language/' + provider.manifest.id + '/uncertain/' + file;
        add({
          id: item,
          kind: 'uncertain',
          label: 'Unverified language source',
          location: sourceAt(file),
        });
        link(id, item, sourceAt(file), 'Language facts are incomplete');
      }
    }
    if (
      (await projectIdentity(fs)) !== identity ||
      (await disclosurePolicy(fs.root)).revision !== policy.revision
    )
      throw new Error('Project or disclosure rules changed during language analysis.');
    const stableSources = await Promise.all(
      files.map(async ({ result }) => {
        const previous = sources.stats.get(fs.resolve(result.file));
        return !!previous && sameFileIdentity(previous, await fs.inspectRegularFile(result.file));
      }),
    );
    if (stableSources.some((fresh) => !fresh))
      throw new Error('Source changed during language analysis. Refresh the reviewed snapshot.');
    for (const [folder, cached] of children) {
      if ((await cached).revision !== (await disclosurePolicy(fs.resolve(folder))).revision)
        throw new Error('Disclosure rules changed during language analysis.');
    }
    const graphWithLanguage = new BackendImpactIndex().update(
      { version: 1, resources: [], locations: {}, dependencies: [] },
      '',
      { nodes: [...nodes.values()], edges },
      digest(
        JSON.stringify([
          visible.revision,
          configurationSnapshot.revision,
          files.map(({ result, byteRevision }) => [result, byteRevision]),
          withheld,
        ]),
      ),
    );
    const totalWithheld = (visible.withheld ?? 0) + withheld;
    const graph = { ...graphWithLanguage, ...(totalWithheld > 0 && { withheld: totalWithheld }) };
    const status =
      diagnostics.some(({ severity }) => severity === 'error') ||
      native?.diagnostics.some(({ severity }) => severity === 'error')
        ? 'failed'
        : withheld || files.some(({ result }) => result.status !== 'checked')
          ? 'incomplete'
          : 'checked';
    return {
      version: 1,
      revision: graph.revision,
      graph,
      native,
      status,
      diagnostics,
      files: files.map(({ result }) => result),
      withheld,
      inspectedFiles,
      reusedFiles,
    };
  }
}
