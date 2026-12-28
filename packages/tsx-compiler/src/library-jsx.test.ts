import { validateUiDocument } from '@srijika/contracts';
import { describe, expect, it } from 'vitest';

import {
  bindSrijikaNodeEvent,
  compileSrijikaTsx,
  insertSrijikaJsxElement,
  insertSrijikaNodeProp,
  replaceSrijikaNodeProp,
  replaceSrijikaTextNode,
  type CompileSrijikaTsxOptions,
} from './index';

const source = `import { IndoorMap as MapView } from '@example/map/react';
import type { Ref } from 'react';
import type { MapHandle } from '@example/map';
interface ViewProps {
  config: { origin: string; venue: string; };
  mapRef: Ref<MapHandle>;
  onReady: () => void;
  onError: (error: Error) => void;
}
export function ViewUI(props: ViewProps) {
  return <MapView ref={props.mapRef} origin={props.config.origin} venue={props.config.venue}
    sessionToken="private-token" onReady={props.onReady} onError={props.onError}
    options={{floor: -2, markers: [true, null, {name: props.config.venue}]}}
    interactive style={{width: '100%', height: '85vh'}}><section>Floor plan</section></MapView>;
}`;

function compile(imports: string, jsx: string, options?: CompileSrijikaTsxOptions) {
  return compileSrijikaTsx(
    'View.ui.tsx',
    imports + '\nexport function ViewUI() { return <div>' + jsx + '</div>; }',
    options,
  );
}

describe('source-only external component previews', () => {
  it('supports an SDK ref, typed callbacks, nested references and literal data without copying values', () => {
    const result = compileSrijikaTsx('View.ui.tsx', source);
    expect(result.diagnostics).toEqual([]);
    expect(validateUiDocument(result.document).valid).toBe(true);
    expect(result.sourceMap.props).toHaveProperty(['config.origin']);
    expect(result.framework.primitives).toMatchObject([
      {
        adapterId: 'srijika.react-library',
        moduleSpecifier: '@example/map/react',
        exportName: 'IndoorMap',
        localName: 'MapView',
        nodeIds: ['root', 'root_library_label'],
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('private-token');
    expect(result.document?.nodes['root']).toMatchObject({
      name: 'MapView',
      componentId: 'srijika.container',
      slots: { children: ['root_library_label', 'root_0_section'] },
    });
    expect(result.document?.nodes['root_library_label']).toMatchObject({
      value: { kind: 'literal', value: 'MapView · @example/map/react' },
    });
    expect(result.document?.nodes['root_0_section_0_text']).toMatchObject({
      value: { value: 'Floor plan' },
    });
    expect(compileSrijikaTsx('View.ui.tsx', source)).toEqual(result);
  });

  it('keeps placeholders read-only while ordinary JSX children retain their own spans', () => {
    const { sourceMap } = compileSrijikaTsx('View.ui.tsx', source);
    expect(sourceMap.readOnlyNodes).toEqual(['root', 'root_library_label']);
    for (const id of sourceMap.readOnlyNodes!) {
      for (const result of [
        replaceSrijikaTextNode(source, sourceMap, id, 'changed'),
        replaceSrijikaNodeProp(source, sourceMap, id, 'sessionToken', 'changed'),
        insertSrijikaNodeProp(source, sourceMap, id, 'id', 'changed'),
        insertSrijikaJsxElement(source, sourceMap, id, { tag: 'span' }),
        bindSrijikaNodeEvent(source, sourceMap, id, 'onClick', 'onReady'),
      ])
        expect(result).toMatchObject({ ok: false, reason: 'read-only-node' });
    }
    expect(
      replaceSrijikaTextNode(source, sourceMap, 'root_0_section_0_text', 'Level 2'),
    ).toMatchObject({ ok: true, source: source.replace('Floor plan', 'Level 2') });
  });

  it('resolves default, named, renamed and namespace exports including scoped package subpaths', () => {
    const result = compile(
      `import Tile, { Card, Title as Caption } from 'tiles';
import * as Icons from '@demo/icons/solid';`,
      '<Tile /><Card /><Caption /><Icons.Pin />',
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.framework.primitives.map((item) => [item.localName, item.exportName])).toEqual([
      ['Tile', 'default'],
      ['Card', 'Card'],
      ['Caption', 'Title'],
      ['Icons.Pin', 'Pin'],
    ]);
    expect(validateUiDocument(result.document).valid).toBe(true);
  });

  it('does not copy comments between a namespace and its member to derived data', () => {
    const result = compile('import * as UI from "tiles";', '<UI./*private-note*/Tile />');
    expect(result.diagnostics).toEqual([]);
    expect(result.framework.primitives[0]?.localName).toBe('UI.Tile');
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it.each([
    ['', '<Misspelled />'],
    ['import type {Tile} from "tiles";', '<Tile />'],
    ['import {type Tile} from "tiles";', '<Tile />'],
    ['import * as Tiles from "tiles";', '<Tiles />'],
    ['import Tile from "tiles";', '<Tile.Member />'],
    ['const Tile = require("tiles");', '<Tile />'],
    ['const Tile = import("tiles");', '<Tile />'],
    ['import * as Tiles from "tiles";', '<Tiles.Tile.Item />'],
    ['import Tile from "tiles";', '<tile />'],
    ['', '<constructor />'],
  ])('rejects non-component or unbound JSX %s %s', (imports, jsx) => {
    expect(compile(imports, jsx).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SRIJIKA2001' }),
    );
  });

  it.each([
    './Tile',
    '../private',
    '@/Tile',
    '@app/Tile',
    'src/common',
    '@private/pkg',
    'widgets',
    'react',
    'react-dom/client',
    'next/server',
    'payload',
    'pg',
    'fs/promises',
    'node:path',
    'https://example.org/pkg',
    'icons/Tile.svg',
    'lib/../private',
    'lib/styles.css',
  ])('does not infer external UI from %s', (specifier) => {
    const result = compile('import Tile from "' + specifier + '";', '<Tile />', {
      libraryAliases: { '@private/': 'src/secret', widgets: 'src/widgets' },
    });
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'SRIJIKA2001' }));
    expect(result.framework.primitives).toHaveLength(0);
  });

  it.each([
    'import Tile from "other";',
    'import { Tile } from "./private";',
    'const Tile = () => null;',
  ])('rejects ambiguous local bindings %s', (duplicate) => {
    expect(compile('import Tile from "tiles";' + duplicate, '<Tile />').diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SRIJIKA2006' }),
    );
  });

  it.each([
    '{...options}',
    'onReady={() => navigate()}',
    'onReady="unsafe"',
    'ref={attach}',
    'lookup={loadData()}',
    'load={window.location}',
    'items={[...other]}',
    'style={{color: pickColor()}}',
    'style={{__proto__: {}}}',
    'style={{[key]: "x"}}',
    'style={{...values}}',
    'setup={{ get key() { return "secret"; } }}',
    'dangerouslySetInnerHTML={{__html:"raw"}}',
    'name="a" name="b"',
    'items={[[[[[[[[[[[0]]]]]]]]]]]}',
    'items={[' + '1,'.repeat(300) + ']}',
  ])('rejects dynamic, ambiguous or unbounded attributes %s', (attributes) => {
    const result = compile('import Tile from "tiles";', '<Tile ' + attributes + ' />');
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'SRIJIKA2007' }));
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('retains the owner prop contract and runtime boundary', () => {
    const invalid = compileSrijikaTsx(
      'View.ui.tsx',
      source
        .replace('props.config.venue', 'props.config.missing')
        .replace('props.onReady', '() => navigate()'),
    );
    expect(invalid.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining(['SRIJIKA1004', 'SRIJIKA2007']),
    );
  });
});

describe('library policy', () => {
  const adapter = {
    moduleSpecifier: '@example/ui',
    exportName: 'Card',
    displayName: 'Account card',
    preview: 'text',
  } as const;
  const registered = {
    externalComponents: 'registered',
    adapters: [adapter],
    allowedImports: [],
  } as const;
  it('matches exact exports, including aliases, and limits the projection to public metadata', () => {
    const result = compile(
      'import { Card as Tile } from "@example/ui";',
      '<Tile token="hidden" />',
      { libraries: registered },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.document?.nodes['root_0_tile']).toMatchObject({
      componentId: 'srijika.text',
      props: { text: { value: 'Account card' } },
    });
    expect(JSON.stringify(result)).not.toContain('hidden');
    expect(validateUiDocument(result.document).valid).toBe(true);
    const nested = compile(
      'import * as UI from "@example/ui";',
      '<UI.Card><div>Account</div></UI.Card>',
      { libraries: registered },
    );
    expect(nested.diagnostics).toEqual([]);
    expect(nested.document?.nodes['root_0_ui_card']).toMatchObject({
      componentId: 'srijika.container',
    });
    expect(nested.document?.nodes['root_0_ui_card_0_div_0_text']).toMatchObject({
      value: { value: 'Account' },
    });
    const denied = compile('import { Other as Card } from "@example/ui";', '<Card />', {
      libraries: registered,
    });
    expect(denied.diagnostics[0]?.code).toBe('SRIJIKA2006');
    expect(denied.diagnostics[0]?.message).toContain('libraries.adapters');
  });
  it('matches restricted imports exactly, never widening package access via an adapter', () => {
    const restricted = {
      externalComponents: 'restricted',
      allowedImports: ['@example/ui/button'],
      adapters: [adapter],
    } as const;
    const result = compile(
      'import {Card} from "@example/ui"; import Button from "@example/ui/button";',
      '<Card /><Button />',
      { libraries: restricted },
    );
    expect(result.diagnostics.map((item) => item.code)).toEqual(['SRIJIKA2006']);
    expect(result.diagnostics[0]?.message).toContain('libraries.allowedImports');
    expect(result.framework.primitives.map((p) => p.localName)).toEqual(['Button']);
  });
});

describe('forwarded library callbacks', () => {
  const signature = '(index: number, name: string) => boolean';
  function view(jsx: string, type = signature) {
    return compileSrijikaTsx(
      'Picker.ui.tsx',
      `import { Picker } from 'widgets';
interface Props { accept: ${type}; }
export function PickerUI(props: Props) { return <div>${jsx}</div>; }`,
    );
  }

  it('keeps typed SDK signatures in the source contract without creating runtime event bindings', () => {
    const result = view('<Picker onSelect={props.accept} /><Picker filter={props.accept} />');
    expect(result.diagnostics).toEqual([]);
    expect(result.componentContract).toMatchObject([{ name: 'accept', typeSource: signature }]);
    expect(result.document?.publicProps).not.toHaveProperty('accept');
    expect(result.document?.symbols).toEqual({});
    expect(validateUiDocument(result.document).valid).toBe(true);
  });

  it.each([
    '<button onClick={props.accept}>Pick</button>',
    '<Picker onSelect={props.accept} /><button onClick={props.accept}>Pick</button>',
    '<Picker onSelect={props.accept} /><span>{props.accept}</span>',
    '<Picker options={{filter: props.accept}} />',
    '<Picker />',
  ])('retains normalized event restrictions outside direct library attributes: %s', (jsx) => {
    expect(view(jsx).diagnostics.map((item) => item.code)).toContain('SRIJIKA1005');
  });

  it('rejects implicit callback parameters and inline handler logic', () => {
    expect(
      view(
        '<Picker onSelect={props.accept} />',
        '(index, name: string) => boolean',
      ).diagnostics.map((item) => item.code),
    ).toContain('SRIJIKA1005');
    expect(
      view('<Picker onSelect={() => props.accept(1, "name")} />').diagnostics.map(
        (item) => item.code,
      ),
    ).toContain('SRIJIKA2007');
  });
});
