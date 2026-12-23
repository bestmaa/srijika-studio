import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { srijikaMark, srijikaMarkUri } from '@srijika/project-scaffold/brand';
import { terminalMark } from '../../packages/terminal-mark';

const asset = (path: string) => readFileSync(new URL('../../' + path, import.meta.url));
const icons = 'apps/studio/src-tauri/icons/';

it('keeps generated project and editor marks aligned with the installer source', () => {
  expect(srijikaMark).toBe(
    asset(icons + 'icon.svg')
      .toString()
      .replace(/>\s+</g, '><')
      .trim(),
  );
  expect(srijikaMarkUri).toBe('data:image/svg+xml,' + encodeURIComponent(srijikaMark));
  expect(
    asset('apps/vscode-srijika/media/srijika-icon.png').equals(asset(icons + '128x128@2x.png')),
  ).toBe(true);
  expect(
    asset('packages/native/templates/srijika.png').equals(asset(icons + 'ios/AppIcon-512@2x.png')),
  ).toBe(true);
  expect(asset(icons + 'icon.ico').readUInt16LE(2)).toBe(1);
  expect(asset(icons + 'icon.icns').toString('ascii', 0, 4)).toBe('icns');
});

it('uses installer images with the exact welcome and header dimensions', () => {
  const config = JSON.parse(asset('apps/studio/src-tauri/tauri.conf.json').toString()) as {
    bundle: { windows: { nsis: Record<string, string>; wix: Record<string, string> } };
  };
  const { nsis, wix } = config.bundle.windows;
  expect(nsis['installerIcon']).toBe('icons/icon.ico');
  expect(nsis['uninstallerIcon']).toBe('icons/icon.ico');
  for (const [path, width, height] of [
    [nsis['headerImage'], 150, 57],
    [nsis['sidebarImage'], 164, 314],
    [wix['bannerPath'], 493, 58],
    [wix['dialogImagePath'], 493, 312],
  ] as const) {
    const data = asset('apps/studio/src-tauri/' + path);
    expect(data.toString('ascii', 0, 2)).toBe('BM');
    expect(data.readUInt32LE(18)).toBe(width);
    expect(data.readUInt32LE(22)).toBe(height);
    expect(data.readUInt16LE(28)).toBe(24);
    expect(data.length).toBe(54 + ((width * 3 + 3) & ~3) * height);
  }
});

it('limits the install mark to interactive terminals and respects color preferences', () => {
  expect(terminalMark(false, {}, 80)).toBe('');
  expect(terminalMark(true, { CI: 'true' }, 80)).toBe('');
  expect(terminalMark(true, { TERM: 'dumb' }, 80)).toBe('');
  expect(terminalMark(true, {}, 20)).toBe('');
  expect(terminalMark(true, {}, 80)).toContain('Srijika Studio');
  expect(terminalMark(true, { NO_COLOR: '1' }, 80)).not.toContain('\x1b');
});

it('keys cached portal images by their actual bytes', () => {
  const urls = JSON.parse(asset('apps/portal/src/brand.json').toString()) as Record<string, string>;
  for (const [key, url, file] of [
    ['icon', '/favicon.png', icons + 'icon.png'],
    ['touch', '/apple-touch-icon.png', 'apps/portal/public/apple-touch-icon.png'],
    ['social', 'https://srijika.com/srijika-social.png', 'apps/portal/public/srijika-social.png'],
  ] as const) {
    const revision = createHash('sha256').update(asset(file)).digest('hex').slice(0, 16);
    expect(urls[key]).toBe(url + '?v=' + revision);
  }
});
