import { sceneImpact } from '../scene-impact.js';
import { webImpact } from '../web-impact.js';
import type { SrijikaSafeTextFile } from '../project-filesystem.js';
import { projectAnalysis } from './analysis-index.js';
import { moduleImpact } from './impact-modules.js';
import { bindingImpact } from './impact-bindings.js';
import { pythonImpact } from './impact-python.js';
import { nativeImpact } from './impact-native.js';
import { jsonLocations } from './impact-locations.js';
import { openImpactCache, type ImpactCacheOptions } from './impact-cache.js';
import { listScriptPaths, sourceImpact } from './context-source.js';
import { readGateways, gatewayFile, externalDependencies } from './gateway-contract.js';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendTarget } from './binding-plan.js';
import { inspectBackendProject } from './compiler.js';

import {
  BackendImpactIndex,
  digest,
  sourceAt,
  type ImpactEdge,
  type ImpactPart,
  type ImpactKind,
} from './impact.js';
import { readMigrations } from './migrations.js';
import type { BackendModel } from './model.js';
import { serviceWorkspaceAt, type ServiceApp } from './workspace.js';
import type { DatabaseSchema } from './postgres-plan.js';

function frontendImpact(app: ServiceApp, model: BackendModel, part: ImpactPart) {
  if (app.kind === 'admin') {
    const page = 'file/' + app.root + '/app/[[...segments]]/page.';
    const loc =
      part.nodes.find((n) => n.id === page + 'tsx')?.location ??
      part.nodes.find((n) => n.id === page + 'jsx')?.location;
    if (!loc) return;
    for (const r of model.resources) {
      const id = 'screen/' + app.id + '/' + r.id;
      part.nodes.push({
        id,
        kind: 'screen',
        app: app.id,
        resource: r.id,
        label: app.id + ' · ' + r.id,
        location: loc,
      });
      for (const op of Object.keys(r.operations))
        part.edges.push({
          from: id,
          to: r.id + '/client/' + op,
          reason: 'Renders the permitted operation',
          location: loc,
        });
    }
  }
}

interface DeclaredItem {
  id: string;
  kind: 'test' | 'screen' | 'gateway' | 'external';
  file: string;
  line: number;
  label: string;
  app?: string;
}
interface DeclaredEdge {
  from: string;
  to: string;
  file: string;
  line: number;
  reason: string;
}
// Retain authorship for path inspection without changing graph exports or revisions.
const declaredEdges = new WeakSet<ImpactEdge>();
export function declaredConnection(edge: ImpactEdge) {
  return edge.provenance === 'reviewed' || declaredEdges.has(edge);
}

const allowedKinds = new Set<ImpactKind>(['test', 'screen', 'gateway', 'external']);
export async function declaredImpact(
  fs: SrijikaProjectFileSystem,
  part: ImpactPart,
  hashes: string[],
  reviewed = false,
) {
  await webImpact(fs, part, hashes);
  await sceneImpact(fs, part, hashes);
  const file = 'srijika.connections.json';
  if (!(await fs.isRegularFile(file))) return;
  const body = (await fs.readText(file, 256 * 1024)).source;
  const conf = JSON.parse(body) as {
    version: number;
    nodes: DeclaredItem[];
    edges: DeclaredEdge[];
  };
  if (
    conf.version !== 1 ||
    !Array.isArray(conf.nodes) ||
    !Array.isArray(conf.edges) ||
    conf.nodes.length + conf.edges.length > 2048
  )
    throw new Error('Invalid connections manifest.');
  const lineCounts = new Map<string, { offsets: number[]; length: number }>();
  let remaining = 32 * 1024 * 1024;
  async function where(path: string, line: number) {
    if (
      typeof path !== 'string' ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((s) => !s || s === '.' || s === '..') ||
      !Number.isSafeInteger(line) ||
      line < 1
    )
      throw new Error('Invalid connection source.');
    let lines = lineCounts.get(path);
    if (lines === undefined) {
      const { source, size } = await fs.readText(path, Math.min(remaining, 512 * 1024));
      remaining -= size;
      const offsets = [0];
      for (let i = 0; i < source.length; i++) if (source[i] === '\n') offsets.push(i + 1);
      lines = { offsets, length: source.length };
      lineCounts.set(path, lines);
      hashes.push(path + ':' + digest(source));
    }
    if (line > lines.offsets.length) throw new Error('Connection line outside source.');
    return {
      ...sourceAt(path, line),
      start: lines.offsets[line - 1]!,
      end: lines.offsets[line] ?? lines.length,
    };
  }
  hashes.push(file + ':' + digest(body));
  const ids = new Set(part.nodes.map((node) => node.id));
  for (const n of conf.nodes) {
    if (
      !allowedKinds.has(n.kind) ||
      typeof n.id !== 'string' ||
      !n.id.startsWith(n.kind + '/') ||
      !/^[a-z0-9_./-]+$/i.test(n.id) ||
      ids.has(n.id) ||
      typeof n.label !== 'string' ||
      !n.label ||
      n.label.length > 180
    )
      throw new Error('Invalid declared graph node.');
    ids.add(n.id);
    part.nodes.push({
      id: n.id,
      kind: n.kind,
      label: n.label,
      location: await where(n.file, n.line),
      ...(typeof n.app === 'string' && { app: n.app }),
    });
  }
  const aliases = new Map(
    reviewed
      ? part.nodes
          .filter((n) => n.id.startsWith('file/'))
          .map((n) => ['file/' + n.location.file, n.id] as const)
      : [],
  );
  for (const e of conf.edges) {
    if (typeof e.reason !== 'string' || !e.reason || e.reason.length > 180)
      throw new Error('Invalid connection reason.');
    const edge: ImpactEdge = {
      from: aliases.get(e.from) ?? e.from,
      to: aliases.get(e.to) ?? e.to,
      reason: e.reason,
      ...(reviewed && { provenance: 'reviewed' as const }),
      location: await where(e.file, e.line),
    };
    declaredEdges.add(edge);
    part.edges.push(edge);
  }
}

export async function loadBackendImpact(
  start: string,
  index = new BackendImpactIndex(),
  target?: BackendTarget,
  options: ImpactCacheOptions & {
    standalone?: boolean;
    onModel?: (model: BackendModel) => void;
    proposed?: ReadonlyMap<string, string>;
  } = {},
) {
  const started = performance.now();
  const ws = options.standalone ? null : await serviceWorkspaceAt(start);
  const fs = await SrijikaProjectFileSystem.open(ws?.root ?? start);
  const api = ws?.workspace.apps.find((a) => a.kind === 'api');
  const prefix = api ? api.root + '/' : '';
  const root = api ? join(fs.root, api.root) : fs.root;
  const language = target ?? ws?.choice?.target ?? 'typescript';
  const mode = options.proposed ? 'off' : (options.cache ?? 'memory');
  const analysisIndex = projectAnalysis(fs.root, mode);
  const snapshot = options.proposed ? undefined : new Map<string, SrijikaSafeTextFile>();
  const [{ result: compiled, analysis, rules }, listed] = await Promise.all([
    inspectBackendProject(root, language, options.proposed, analysisIndex, snapshot),
    listScriptPaths(fs, ws?.workspace.apps ?? []),
  ]);
  if (!compiled.model)
    throw new Error(
      compiled.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  options.onModel?.(compiled.model);
  const model = compiled.model,
    part: ImpactPart = { nodes: [], edges: [] },
    hashes: string[] = [];
  const apiFs = await SrijikaProjectFileSystem.open(root);
  hashes.push('target:' + language);
  if (rules?.maxMeaningfulLines) hashes.push('maxMeaningfulLines:' + rules.maxMeaningfulLines);
  if (ws?.choice) hashes.push('choice:' + JSON.stringify(ws.choice));
  else if (await fs.isRegularFile('srijika.backend.json'))
    hashes.push('choice:' + digest((await fs.readText('srijika.backend.json', 64 * 1024)).source));
  const cache = await openImpactCache(
    fs.root,
    options.proposed ? { cache: 'off' } : options,
    started,
  );
  await sourceImpact(
    fs,
    cache,
    model,
    ws?.workspace.apps ?? [],
    part,
    hashes,
    false,
    snapshot,
    listed,
  );
  for (const app of ws?.workspace.apps ?? [])
    if (app.kind !== 'api') frontendImpact(app, model, part);
  if (language === 'rust' || language === 'go')
    await nativeImpact(apiFs, prefix, language, part, hashes);
  const gateways = await readGateways(root, model);
  if (language === 'python') await pythonImpact(apiFs, prefix, part, hashes, model, gateways);
  await bindingImpact(fs, prefix, model, part, hashes);
  await moduleImpact(fs, prefix, model, part, hashes);
  const config = gateways.size ? await jsonLocations(fs, prefix + gatewayFile, hashes) : undefined;
  for (const [name, g] of gateways) {
    const id = 'gateway/' + name,
      loc = config!('gateways', name);
    part.nodes.push({ id, kind: 'gateway', label: name, location: loc });
    for (const [i, call] of g.operations.entries()) {
      const [r, op] = call.split('.');
      part.edges.push({
        from: r + '/operation/' + op,
        to: id,
        reason: 'May call typed gateway',
        location: config!('gateways', name, 'operations', i),
      });
    }
    const dependencies = g.manifest ? await externalDependencies(apiFs, g.manifest) : ['opaque'];
    const dependencyAt = g.manifest
      ? await jsonLocations(fs, prefix + g.manifest, hashes)
      : undefined;
    for (const [i, dependency] of dependencies.entries()) {
      const where = dependencyAt?.('dependencies', i) ?? loc;
      const ext = 'external/' + name + '/' + dependency;
      part.nodes.push({
        id: ext,
        kind: 'external',
        label: dependency === 'opaque' ? 'External implementation' : dependency,
        location: where,
      });
      part.edges.push({
        from: id,
        to: ext,
        reason: g.manifest ? 'Declared external dependency' : 'Opaque external implementation',
        location: where,
      });
    }
  }
  if (ws) hashes.push(JSON.stringify(ws.workspace));
  let previous: DatabaseSchema = {};
  for (const migration of await readMigrations(root)) {
    hashes.push(migration.checksum);
    if (migration.sqlite) hashes.push(migration.sqlite.checksum);
    const schema = prefix + 'migrations/srijika/' + migration.id + '/schema.json';
    const loc = sourceAt(schema);
    const column = await jsonLocations(fs, schema, hashes, 2 * 1024 * 1024);
    const id = 'migration/' + migration.id;
    part.nodes.push({ id, kind: 'migration', label: migration.id, location: loc });
    for (const r of model.resources) {
      for (const f of Object.keys(r.fields)) {
        if (JSON.stringify(previous[r.id]?.[f]) !== JSON.stringify(migration.schema[r.id]?.[f]))
          part.edges.push({
            from: id,
            to: r.id + '/field/' + f,
            reason: 'Migration changed this column',
            location: column(r.id, f),
          });
      }
    }
    previous = migration.schema;
  }
  await declaredImpact(fs, part, hashes, language === 'python');
  const result = {
    root: fs.root,
    apiRoot: root,
    target: language,
    mode: ws?.choice?.mode ?? ('managed' as const),
    graph: index.update(
      model,
      prefix,
      part,
      digest(hashes.sort().join('\n')),
      language === 'python',
    ),
  };
  cache.finish(analysis);
  return result;
}
