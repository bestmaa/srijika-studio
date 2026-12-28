import { describe, expect, it } from 'vitest';
import { parseSrijikaProjectConfig, validateSrijikaArchitecture } from '../src';

const adapter = {
  moduleSpecifier: '@example/maps/react',
  exportName: 'IndoorMap',
  displayName: 'Venue map',
  preview: 'container',
};
function parse(libraries?: unknown) {
  return parseSrijikaProjectConfig(
    JSON.stringify({
      sourceOfTruth: 'tsx',
      entry: 'src/features/map/Map.ui.tsx',
      libraries,
    }),
  ).libraries;
}

describe('external JSX policy', () => {
  it('keeps existing projects valid and freezes validated metadata', () => {
    expect(parse()).toBeUndefined();
    expect(parse({})).toEqual({ externalComponents: 'auto', allowedImports: [], adapters: [] });
    const value = parse({
      externalComponents: 'restricted',
      allowedImports: [adapter.moduleSpecifier],
      adapters: [adapter],
    });
    expect(value?.adapters[0]).toEqual(adapter);
    expect(Object.isFrozen(value?.adapters[0])).toBe(true);
    expect(
      parse({
        externalComponents: 'registered',
        adapters: [{ ...adapter, exportName: 'default', preview: 'text' }],
      })?.adapters[0]?.preview,
    ).toBe('text');
  });

  it.each([
    null,
    [],
    { externalComponents: 'loose' },
    { externalComponents: null },
    { allowedImports: ['example'] },
    { adapters: [adapter, adapter] },
    { adapters: [{ ...adapter, handler: 'run' }] },
    { adapters: [{ ...adapter, displayName: '<script>' }] },
    { adapters: [{ ...adapter, preview: 'html' }] },
    { externalComponents: 'restricted', allowedImports: ['@example/maps'], adapters: [adapter] },
    { adapters: Array(129).fill(adapter) },
    { adapters: [{ ...adapter, exportName: '*' }] },
    ...[
      '../private',
      '@/local',
      'next/image',
      'pkg/*',
      'pkg/../demo',
      'pkg\\lib',
      'https://example.org',
      'node:fs',
      '/etc',
      'file:ui',
      'pkg?raw',
    ].map((moduleSpecifier) => ({ adapters: [{ ...adapter, moduleSpecifier }] })),
  ])('rejects invalid or conflicting settings %#', (value) => {
    expect(() => parse(value)).toThrow(/libraries/u);
  });

  it('allows only presentation use even when valid and invalid uses share an import', () => {
    function check(source: string) {
      return validateSrijikaArchitecture(
        [
          { fileName: '/project/src/features/map/Map.ui.tsx', source },
          { fileName: '/project/src/features/map/Map.connector.tsx', source: 'export {};' },
        ],
        { projectRoot: '/project' },
      ).diagnostics;
    }
    expect(
      check(
        "import * as MapKit from '@example/maps/react'; export function MapUI(){return <MapKit.IndoorMap />;}",
      ),
    ).toEqual([]);
    for (const source of [
      "import { IndoorMap, zoomIn } from '@example/maps/react'; export function MapUI(){zoomIn(); return <IndoorMap/>;}",
      "import * as MapKit from '@example/maps/react'; export function MapUI(){return <MapKit.IndoorMap onReady={()=>MapKit.zoomIn()}/>;}",
      "import { IndoorMap } from '@example/maps/react'; export function MapUI(){return IndoorMap();}",
    ])
      expect(check(source)).toContainEqual(expect.objectContaining({ code: 'SRIJIKA4101' }));
  });
});
