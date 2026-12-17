// Follow only dependency edges for the selected features in the bundled Cargo v4 lock.
// Keep each original registry record and checksum. Scaffolding never invokes Cargo.
export function rustLock(source: string, http: boolean, builtin: boolean) {
  if (builtin) return source;
  const packages = source.replaceAll('\r\n', '\n').split('\n[[package]]\n');
  const prelude = packages.shift();
  const ids = new Map<string, string>();
  const blocks = packages.map((raw) => {
    const [, name, version] = /^name = "([^"]+)"\nversion = "([^"]+)"/u.exec(raw) ?? [];
    if (!name || !version) throw new Error('Invalid bundled Rust lock entry.');
    let block = raw;
    if (name === 'srijika-orders') {
      block = block.replace(' "srijika-identity",\n', '');
      if (!http) block = block.replace(' "axum",\n', '');
    }
    if (!http && name === 'tokio') block = block.replace(' "signal-hook-registry",\n', '');
    ids.set(name, block);
    ids.set(name + ' ' + version, block);
    return block;
  });
  const retained = new Set<string>();
  function keep(name: string) {
    const block = ids.get(name);
    if (!block) throw new Error('Missing locked Rust dependency ' + name + '.');
    if (retained.has(block)) return;
    retained.add(block);
    for (const item of block.matchAll(/^ "([^"]+)",$/gmu)) keep(item[1]!);
  }
  keep('srijika-orders');
  return [prelude, ...blocks.filter((block) => retained.has(block))].join('\n[[package]]\n');
}

export function rustManifest(source: string, http: boolean, builtin: boolean) {
  if (builtin) return source;
  const manifest = source.replace(/^srijika-identity = .*\r?\n/mu, '');
  if (http) return manifest;
  return manifest
    .replace(/^axum = .*\r?\n/mu, '')
    .replace('"net", "time", "signal", "sync"', '"time"');
}
