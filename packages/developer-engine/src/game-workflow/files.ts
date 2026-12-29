import { digest } from '../backend/modules/files.js';
import type { GameLevel } from '../game-rules/index.js';

const trail = 'public/src/features/trail/';
export const registryFile = trail + 'behaviors.js';
const quote = (path: string) => "'" + path + "'";

export function registry(levels: GameLevel[]) {
  const paths = levels.flatMap((l) => (l.behavior ? [l.behavior] : []));
  const pages = new Map<string, string>();
  const imports: string[] = [];
  for (let i = 0; i < paths.length; i += 12) {
    const batch = paths.slice(i, i + 12);
    const name = 'behaviors-' + (i / 12 + 1);
    const lines = batch.map((path, k) => {
      if (!/^src\/features\/trail\/slots\/[a-z][a-z0-9-]*\/behavior\.m?js$/u.test(path))
        throw new Error(
          'Custom behavior owner. Use --layout-only and register custom files in your renderer.',
        );
      return (
        'import { customize as b' +
        k +
        ' } from ' +
        quote(path.replace('src/features/trail/', './')) +
        ';'
      );
    });
    const pairs = batch.map((path, k) => '  [' + quote(path) + ', b' + k + '],');
    pages.set(
      trail + name + '.js',
      [...lines, 'export const entries = [', ...pairs, '];', ''].join('\n'),
    );
    imports.push('import { entries as p' + i / 12 + ' } from ' + quote('./' + name + '.js') + ';');
  }
  const lists = imports.map((_, index) => '...p' + index);
  pages.set(
    registryFile,
    [...imports, 'export const behaviors = new Map([' + lists.join(', ') + ']);', ''].join('\n'),
  );
  return pages;
}

export const firstRegistry =
  "import { customize } from './slots/harbor/behavior.js';\nexport const behaviors = new Map([['src/features/trail/slots/harbor/behavior.js', customize]]);\n";

export function ownedSources(id: string) {
  const behavior = 'src/features/trail/slots/' + id + '/behavior.js';
  const asset = 'assets/' + id + '.json';
  const color = digest(id).slice(0, 6);
  const files = new Map([
    ['public/' + asset, JSON.stringify({ light: '#' + color }, null, 2) + '\n'],
    [
      'public/' + behavior,
      [
        'export function customize([palette]) {',
        "  if (!/^#[0-9a-f]{6}$/i.test(palette?.light)) throw new Error('Invalid light color.');",
        '  return { light: parseInt(palette.light.slice(1), 16) };',
        '}',
        '',
      ].join('\n'),
    ],
    [
      'tests/' + id + '.test.mjs',
      [
        'import { customize } from ' + quote('../public/' + behavior) + ';',
        "const { light } = customize([{ light: '#" + color + "' }]);",
        'if (light !== 0x' + color + ") throw new Error('Unexpected level light.');",
        '',
      ].join('\n'),
    ],
  ]);
  return { files, asset, behavior };
}
