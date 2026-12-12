export const vendorFiles = {
  vanilla: [],
  phaser: ['phaser/dist/phaser.min.js', 'phaser/LICENSE.md'],
  three: [
    'three/build/three.module.min.js',
    'three/build/three.core.min.js',
    'three/examples/jsm/controls/OrbitControls.js',
    'three/LICENSE',
  ],
};

export type Template = keyof typeof vendorFiles;

export function templateName(value: unknown): Template {
  if (value === 'vanilla' || value === 'three' || value === 'phaser') return value;
  throw new Error('Expected a vanilla, three or phaser browser template.');
}

const pinned: Record<string, string> = {
  'phaser.min.js': 'e92ddef111ba42e92d316979c732311757093688ea1810591cb7aa2858eba7a7',
  'OrbitControls.js': 'b97879c748170baadeb3fb84cea1ffdf4674e283dc06042f34e2acb95a76042c',
  'three.core.min.js': '61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de',
  'three.module.min.js': 'e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6',
};
export function starterProfile(kind: Template) {
  const vendor = Object.fromEntries(
    vendorFiles[kind]
      .filter((file) => file.endsWith('.js'))
      .map((file) => {
        const name = file.split('/').at(-1) ?? '';
        return ['public/vendor/' + name, pinned[name]];
      }),
  );
  return {
    version: 1,
    ...(kind === 'phaser' ? { levels: 'grid-v1' } : {}),
    ...(Object.keys(vendor).length ? { vendor } : {}),
  };
}
