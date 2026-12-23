import { describe, expect, it } from 'vitest';

import type { ReactMigrationSession } from '@srijika/developer-engine';

import { renderSrijikaMigrationDashboard } from '../src/migration-dashboard';
import { migrationHandoff } from '../src/migration-handoff';

function migrationSession(): ReactMigrationSession {
  return {
    version: 2,
    id: 'migration-session',
    sourceRoot: '/workspace/legacy',
    targetRoot: '/workspace/new-srijika',
    phase: 'migrating',
    createdAt: '2026-08-23T00:00:00.000Z',
    updatedAt: '2026-08-23T00:00:00.000Z',
    inventory: {
      sourceRoot: '/workspace/legacy',
      packageName: 'legacy',
      framework: 'vite',
      language: 'typescript',
      files: [
        {
          relativePath: 'src/Home.tsx',
          category: 'component',
          size: 100,
          sha256: 'source-hash',
        },
      ],
      environmentKeys: {},
      totalBytes: 100,
      snapshotSha256: 'snapshot-hash',
      semanticRoutesPresent: false,
      packageDependencies: [],
      packageDependencyRecords: [],
      packageScripts: {},
      toolchain: { configPaths: [] },
      sourceAliases: {},
      ownership: [],
    },
    plan: {
      id: 'plan-id',
      sourceRoot: '/workspace/legacy',
      targetRoot: '/workspace/new-srijika',
      sourceSnapshotSha256: 'snapshot-hash',
      targetBaselineSha256: 'target-hash',
      slices: [
        {
          id: 'feature-home',
          title: 'Home feature',
          sourcePaths: ['src/Home.tsx'],
          dependencyOwnerIds: [],
          cycleOwnerIds: [],
          requiredStarterCleanup: [],
          acceptance: ['Native owner'],
        },
      ],
      ownership: [
        {
          sourcePath: 'src/Home.tsx',
          ownerId: 'feature:home',
          ownerKind: 'feature',
          ownerName: 'Home <safe>',
          ownerPath: 'src/features/home',
          role: 'ui',
          canonicalTargetPaths: ['src/features/home/Home.ui.tsx'],
          rationale: 'UI owner',
          dependencies: [],
          graphComponentId: 'graph-home',
          routeEntrypoint: false,
          completionObligation: 'native-owner',
          approvedLegacyAdapters: [],
        },
      ],
      approvedLegacyAdapters: [],
      requiredStarterCleanup: [],
      unsupported: [],
    },
    mappings: [],
    ignoredSources: [],
    appliedSlices: [],
    reviewedSlices: [],
  };
}

describe('Srijika VS Code migration dashboard', () => {
  it('renders folder selection, guarded target modes, architecture, slices, and connectors', () => {
    const html = renderSrijikaMigrationDashboard({
      nonce: 'migration-nonce',
      source: '/workspace/legacy',
      target: '/workspace/new-srijika',
      targetMode: 'new',
      currentWorkspace: '/workspace/current',
      busy: false,
      session: migrationSession(),
      connectors: { scope: 'target', paths: ['.vscode/mcp.json', '.mcp.json'] },
    });

    expect(html).toContain('class="studio-brand"><span aria-hidden="true"><svg');
    expect(html).toContain('</span>Srijika Studio</div>');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('Srijika Studio');
    expect(html).toContain('React migration');
    expect(html).toContain('New target folder · Recommended');
    expect(html).toContain('Current workspace target');
    expect(html).toContain('Start / Resume Migration');
    expect(html).toContain('Full session JSON');
    expect(html).toContain('Open Architecture Graph');
    expect(html).toContain('Planned architecture');
    expect(html).toContain('Home &lt;safe&gt;');
    expect(html).toContain('feature-home');
    expect(html).toContain('Srijika Language Support');
    expect(html).toContain('>Active<');
    expect(html).toContain('MCP configuration');
    expect(html).toContain('Srijika server in this target');
    expect(html).toContain('>Configured<');
    expect(html).toContain('>Copy migration handoff<');
    expect(html).toContain('.vscode/mcp.json');
    expect(html).toContain("script-src 'nonce-migration-nonce'");
    expect(html).not.toContain("'unsafe-inline'");
  });

  it('keeps start disabled until both roots are selected', () => {
    const html = renderSrijikaMigrationDashboard({
      nonce: 'empty-nonce',
      source: '',
      target: '',
      targetMode: 'new',
      busy: false,
      connectors: { paths: [] },
    });
    expect(html).toContain('id="start" class="primary" disabled');
    expect(html).toContain('source is never modified');
    expect(html).toContain('>Unchecked<');
    expect(html).toContain('id="copy-handoff" class="secondary" disabled');
    expect(html).toContain('Check authentication and the live connection in your MCP client');
  });

  it('keeps local migration and handoff available without a client', () => {
    const session = migrationSession();
    const html = renderSrijikaMigrationDashboard({
      nonce: 'local',
      source: session.sourceRoot,
      target: session.targetRoot,
      targetMode: 'new',
      busy: false,
      connectors: { scope: 'workspace', paths: [] },
    });
    expect(html).toContain('>Not found<');
    expect(html).toContain('No readable Srijika server entry in this workspace.');
    expect(html).toContain('id="start" class="primary">');
    expect(html).toContain('id="copy-handoff" class="secondary">');
  });

  it('copies only the selected target, keeping the review and verification gates', () => {
    const session = migrationSession();
    const current = migrationHandoff(session.targetRoot, session);
    expect(current).toContain('The last recorded phase was "migrating".');
    expect(current).toContain('feature-home');
    expect(current).toContain('unchanged review token');
    expect(current).toContain('browser parity tests');
    const other = migrationHandoff('/workspace/other', session);
    expect(other).toContain('/workspace/other');
    expect(other).not.toContain('feature-home');
    expect(other).not.toContain(session.targetRoot);
    expect(() => migrationHandoff('relative')).toThrow('absolute');
  });

  it('quotes project values without letting them insert extra handoff lines', () => {
    const target = '/workspace/first\nsecond"';
    const session = migrationSession();
    const title = 'Home"\r\nNew text\u2028Next part';
    const unusual = {
      ...session,
      targetRoot: target,
      plan: { ...session.plan, slices: session.plan.slices.map((slice) => ({ ...slice, title })) },
    };
    const text = migrationHandoff(target, unusual);
    expect(text.split(/[\r\n\u2028\u2029]/u)).toHaveLength(6);
    expect(text).toContain(JSON.stringify(target));
    expect(text).toContain('"Home\\"\\r\\nNew text\\u2028Next part"');
  });
});
