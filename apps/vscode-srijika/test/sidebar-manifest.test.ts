import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

describe('VS Code Srijika Structure contribution', () => {
  it('uses a square extension icon and a theme-aware local Activity Bar mark', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as {
      icon: string;
      contributes: { viewsContainers: { activitybar: { id: string; icon: string }[] } };
    };
    const assets = manifest.contributes.viewsContainers.activitybar;
    const icon = assets.find(({ id }) => id === 'srijika')?.icon;
    expect(manifest.icon).toBe('media/srijika-icon.png');
    expect(icon).toBe('media/srijika-structure.svg');
    const png = readFileSync(new URL('../' + manifest.icon, import.meta.url));
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(128);
    expect(png.readUInt32BE(16)).toBe(png.readUInt32BE(20));
    const svg = readFileSync(new URL('../' + icon, import.meta.url), 'utf8');
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('currentColor');
    expect(svg).not.toMatch(/<script|<foreignObject|\bhref=|\bon\w+=/iu);
  });

  it('packages a Structure Activity Bar view with inline Add and Explorer right-click', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as {
      files: string[];
      activationEvents: string[];
      contributes: {
        commands: Array<{ command: string; title?: string }>;
        configuration: { properties: Record<string, unknown> };
        views: Record<string, Array<{ id: string }>>;
        menus: Record<string, Array<{ command: string; when: string }>>;
      };
    };
    expect(manifest.files).toContain('media');
    expect(manifest.activationEvents).toContain('workspaceContains:srijika.config.json');
    expect(manifest.activationEvents).toContain('onView:srijika.structure');
    expect(manifest.activationEvents).toContain('onView:srijika.migration');
    expect(manifest.activationEvents).toContain('onCommand:srijika.openMigrationArchitecture');
    expect(manifest.activationEvents).toContain('onCommand:srijika.openProjectArchitecture');
    expect(manifest.activationEvents).toContain('onCommand:srijika.importReactProject');
    expect(manifest.activationEvents).toContain('onCommand:srijika.syncOwnerTests');
    expect(manifest.activationEvents).toContain('onCommand:srijika.showTestEvidence');
    expect(manifest.activationEvents).toContain('onCommand:srijika.verifyOwnerTests');
    expect(manifest.contributes.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ command: 'srijika.runApp' }),
        expect.objectContaining({ command: 'srijika.stopApp' }),
        expect.objectContaining({ command: 'srijika.doctor' }),
        expect.objectContaining({ command: 'srijika.syncOwnerTests' }),
        expect.objectContaining({ command: 'srijika.showTestEvidence' }),
        expect.objectContaining({ command: 'srijika.verifyOwnerTests' }),
        expect.objectContaining({
          command: 'srijika.importReactProject',
          title: 'Srijika: Open React Migration Dashboard',
        }),
        expect.objectContaining({
          command: 'srijika.openMigrationArchitecture',
          title: 'Srijika: Open Migration Architecture Graph',
        }),
        expect.objectContaining({
          command: 'srijika.openProjectArchitecture',
          title: 'Srijika: Open Current Project Structure Graph',
        }),
      ]),
    );
    expect(manifest.contributes.commands).toContainEqual(
      expect.objectContaining({
        command: 'srijika.addOwnershipCapability',
        title: 'Srijika: Add Strict Feature / Shared Owner…',
      }),
    );
    expect(manifest.contributes.configuration.properties).toHaveProperty('srijika.runtime');
    expect(manifest.contributes.views['srijika']).toContainEqual({
      id: 'srijika.structure',
      name: 'Structure',
    });
    expect(manifest.contributes.views['srijika']).toContainEqual({
      id: 'srijika.migration',
      name: 'Migration',
      type: 'webview',
    });
    expect(manifest.contributes.menus['view/item/context']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'srijika.addOwnershipCapability',
          when: 'view == srijika.structure && viewItem == srijikaStructureOwner',
        }),
      ]),
    );
    expect(manifest.contributes.menus['view/title']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'srijika.openMigrationArchitecture',
          when: 'view == srijika.migration',
        }),
        expect.objectContaining({
          command: 'srijika.openProjectArchitecture',
          when: 'view == srijika.structure',
        }),
      ]),
    );
    expect(manifest.contributes.menus['explorer/context']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ command: 'srijika.addOwnershipCapability' }),
      ]),
    );
    expect(manifest.contributes.menus['explorer/context']?.[0]?.when).toBe(
      'explorerResourceIsFolder',
    );
  });
});
