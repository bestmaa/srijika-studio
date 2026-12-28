import { srijikaProjectAliases } from '@srijika/architecture-rules';
import { describe, expect, it } from 'vitest';
import {
  checkArchitectureWorkspace,
  parseSrijikaCodeProjectConfig,
} from '../src/architecture-adapter';
import { compileUiSource } from '../src/compiler-adapter';
import { srijikaJsxCompletions } from '../src/completion-model';
import { parseSrijikaEditorProject } from '../src/project-profile';
import { buildSrijikaProjectArchitectureGraph } from '../src/project-architecture-graph';
import { libraryHints, previewOptions } from '../src/library-preview';

const fileName = 'src/features/map/Map.ui.tsx';
const source = `import { IndoorMap as MapView } from '@example/maps/react';
import * as Icons from 'icons';
export function MapUI() {
  return <main><MapView sessionToken="unpublished-value"><Icons.Pin /></MapView></main>;
}`;

function preview(libraries?: unknown, aliases: Record<string, string> = {}) {
  const config = parseSrijikaCodeProjectConfig(
    JSON.stringify({ sourceOfTruth: 'tsx', entry: fileName, libraries }),
  );
  return compileUiSource({ source, fileName }, previewOptions(config, aliases));
}

describe('library guidance in editor buffers', () => {
  it('attaches one safe hint per opening tag and leaves external props to TypeScript', () => {
    const result = preview();
    expect(result.diagnostics).toEqual([]);
    const hints = libraryHints(result, source);
    expect(hints).toHaveLength(2);
    expect(hints.map(({ start, end }) => source.slice(start, end)).sort()).toEqual([
      'Icons.Pin',
      'MapView',
    ]);
    expect(hints.map(({ message }) => message).join(' ')).not.toMatch(
      /sessionToken|unpublished-value/,
    );
    expect(srijikaJsxCompletions('<MapView ', 9, [])).toEqual([]);
    expect(srijikaJsxCompletions('<button ', 8, [])).not.toHaveLength(0);
  });

  it('uses the scanned baseUrl targets for the graph, ownership check and library preview', () => {
    const local =
      "import { TwoUI } from 'features/two/Two.ui'; export function MapUI() { return <TwoUI />; }";
    const relative = {
      [fileName]: local,
      'src/features/map/Map.connector.tsx': 'export {};',
      'src/features/two/Two.ui.tsx': 'export function TwoUI() { return <div />; }',
      'src/features/two/Two.connector.tsx': 'export {};',
    };
    const profile = parseSrijikaEditorProject(
      JSON.stringify({ sourceOfTruth: 'tsx', entry: fileName }),
      undefined,
      JSON.stringify({ compilerOptions: { baseUrl: './src' } }),
    );
    const aliases = srijikaProjectAliases(profile, Object.keys(relative));
    const options = previewOptions(profile.config, aliases);
    const result = compileUiSource({ fileName, source: local }, options);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'SRIJIKA2001' }));
    expect(libraryHints(result, local)).toEqual([]);
    expect(compileUiSource({ fileName, source }, options).diagnostics).toEqual([]);
    const workspace = {
      projectRoot: '/project',
      aliases,
      entry: fileName,
      architecture: profile.config.architecture,
      files: Object.entries(relative).map(([path, text]) => ({
        fileName: '/project/' + path,
        source: text,
      })),
    };
    const { diagnostics } = checkArchitectureWorkspace(workspace);
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'SRIJIKA4116' }));
    const graph = buildSrijikaProjectArchitectureGraph({
      projectName: 'test',
      ...workspace,
      diagnostics,
    });
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        source: 'file:' + fileName,
        target: 'file:src/features/two/Two.ui.tsx',
        kind: 'forbidden',
      }),
    );
  });

  it('respects the exact package policy, project aliases and approved subpaths', () => {
    const blocked = preview({
      externalComponents: 'restricted',
      allowedImports: ['@example/maps', 'icons'],
    });
    const problem = blocked.diagnostics.find(({ code }) => code === 'SRIJIKA2006');
    expect(source.slice(problem?.span.start, problem?.span.end)).toBe('MapView');
    expect(problem?.quickFixes).toBeUndefined();
    expect(
      preview({
        externalComponents: 'restricted',
        allowedImports: ['@example/maps/react', 'icons'],
      }).diagnostics,
    ).toEqual([]);
    expect(preview(undefined, { '@example/': 'src/private' }).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SRIJIKA2001' }),
    );
  });
});
