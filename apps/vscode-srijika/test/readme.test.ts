import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

describe('extension documentation', () => {
  it('uses absolute HTTPS links and a PNG logo on the Marketplace', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    expect(readme).toContain(
      'https://raw.githubusercontent.com/bestmaa/srijika-studio/main/apps/vscode-srijika/media/srijika-icon.png',
    );
    for (const [, href] of readme.matchAll(/\]\(([^)]+)\)/gu)) expect(href).toMatch(/^https:\/\//u);
  });

  it('keeps the packaged README ASCII-safe for every VS Code host', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

    expect([...readme].every((character) => (character.codePointAt(0) ?? 0) <= 0x7f)).toBe(true);
  });
});
