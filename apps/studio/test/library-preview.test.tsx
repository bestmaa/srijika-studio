import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { CodeFirstInspectorPanel } from '../src/components/code-first/CodeFirstInspectorPanel';
import {
  analyzeCodeProjectFileMap,
  previewConfigFromFileMap,
} from '../src/lib/architecture-diagnostics';
import { useCodeProjectStore } from '../src/store/code-project-store';

const fileName = 'src/features/map/Map.ui.tsx';
const source = `import { IndoorMap } from '@example/maps/react';
export function MapUI() {
  return <IndoorMap sessionToken="unpublished-value"><p>Floor one</p></IndoorMap>;
}`;

function configure(libraries: unknown, paths?: Record<string, string[]>) {
  const preview = previewConfigFromFileMap({
    'srijika.config.json': JSON.stringify({ sourceOfTruth: 'tsx', entry: fileName, libraries }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { paths } }),
  });
  useCodeProjectStore
    .getState()
    .setProjectComponents(preview.components, preview.libraries, preview.aliases);
}

describe('library preview in Studio', () => {
  afterEach(() => useCodeProjectStore.getState().clearSource());

  it('checks imported local UI with baseUrl before allowing a library preview', () => {
    const local =
      "import { TwoUI } from 'features/two/Two.ui'; export function MapUI() { return <TwoUI />; }";
    const files = {
      'srijika.config.json': JSON.stringify({ sourceOfTruth: 'tsx', entry: fileName }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: './src' } }),
      [fileName]: local,
      'src/features/map/Map.connector.tsx': 'export {};',
      'src/features/two/Two.ui.tsx': 'export function TwoUI() { return <div />; }',
      'src/features/two/Two.connector.tsx': 'export {};',
    };
    const store = useCodeProjectStore.getState;
    const preview = previewConfigFromFileMap(files);
    store().setProjectComponents(preview.components, preview.libraries, preview.aliases);
    store().loadSource({ fileName, source: local });
    expect(store().diagnostics).toContainEqual(expect.objectContaining({ code: 'SRIJIKA2001' }));
    expect(analyzeCodeProjectFileMap(files, '/project').diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SRIJIKA4116' }),
    );
    store().updateSource(source);
    expect(store().compileStatus).toBe('valid');
  });

  it('keeps the preview policy during source edits, type changes and recovery', () => {
    const store = useCodeProjectStore.getState;
    configure({ externalComponents: 'restricted', allowedImports: ['@example/maps/react'] });
    store().loadSource({ fileName, source });
    expect(store().compileStatus).toBe('valid');
    const good = store().lastValidDocument;
    configure({ externalComponents: 'registered' });
    expect(store().diagnostics.map(({ code }) => code)).toContain('SRIJIKA2006');
    expect(store().lastValidDocument).toBe(good);
    store().updateSource(source.replace('Floor one', 'Floor two'));
    store().setResolvedTypeModules([]);
    expect(store().previewStale).toBe(true);
    configure({
      externalComponents: 'registered',
      adapters: [
        {
          moduleSpecifier: '@example/maps/react',
          exportName: 'IndoorMap',
          displayName: 'Floor plan',
          preview: 'container',
        },
      ],
    });
    expect(store().previewStale).toBe(false);
    expect(store().lastValidDocument?.nodes['root']?.name).toBe('Floor plan');
    expect(store().source).toContain('Floor two');
    configure(undefined, { '@example/*': ['src/private/*'] });
    expect(store().compileStatus).toBe('invalid');
    store().clearSource();
    store().loadSource({ fileName, source });
    expect(store().compileStatus).toBe('valid');
  });

  it('offers source navigation without editing controls for generated placeholders', () => {
    const store = useCodeProjectStore.getState;
    store().loadSource({ fileName, source });
    const { lastValidDocument, framework, sourceMap } = store();
    expect(lastValidDocument).toBeTruthy();
    const ids = framework.primitives[0]?.nodeIds ?? [];
    expect(ids).toHaveLength(2);
    const inspector = (selectedNodeId: string) =>
      renderToStaticMarkup(
        <CodeFirstInspectorPanel
          document={lastValidDocument}
          fileName={fileName}
          sourceMap={sourceMap}
          framework={framework}
          selectedNodeId={selectedNodeId}
          onRevealSource={() => undefined}
          selectedNodeActions={<button>Replace selection</button>}
        />,
      );
    for (const node of ids) {
      const html = inspector(node);
      expect(html).toContain('Read-only library preview');
      expect(html).toContain('Reveal ');
      expect(html).not.toMatch(/Replace selection|Edit selected element|unpublished-value/);
    }
    expect(inspector('root_0_p')).toContain('Edit selected element');
    expect(store().source).toBe(source);
  });
});
