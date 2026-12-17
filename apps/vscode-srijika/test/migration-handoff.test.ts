import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { inspectMcpConfiguration } from '../src/migration-handoff';

async function workspace(): Promise<string> {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'migration-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, '.vscode'));
  return folder;
}

describe('migration configuration', () => {
  const server = { command: 'npx', args: ['-y', '@srijika/mcp-server@0.11.0'] };

  it('returns only local paths and updates the result on refresh', async () => {
    const root = await workspace();
    const editor = join(root, '.vscode/mcp.json');
    const project = join(root, '.mcp.json');
    expect(await inspectMcpConfiguration('', 'workspace')).toEqual({ paths: [] });
    expect(await inspectMcpConfiguration('relative', 'target')).toEqual({ paths: [] });
    expect(await inspectMcpConfiguration(root, 'workspace')).toEqual({
      scope: 'workspace',
      paths: [],
    });
    await writeFile(editor, JSON.stringify({ servers: { project: server } }));
    await writeFile(
      project,
      JSON.stringify({
        mcpServers: { 'srijika-project': { command: 'local', env: { PRIVATE: 'example' } } },
      }),
    );
    expect(await inspectMcpConfiguration(root, 'target')).toEqual({
      scope: 'target',
      paths: ['.vscode/mcp.json', '.mcp.json'],
    });
    await writeFile(project, '{');
    expect((await inspectMcpConfiguration(root, 'target')).paths).toEqual(['.vscode/mcp.json']);
    await writeFile(
      editor,
      JSON.stringify({ servers: { project: { ...server, disabled: true } } }),
    );
    expect((await inspectMcpConfiguration(root, 'target')).paths).toEqual([]);
  });

  it('ignores incidental mentions, missing executable settings and oversized files', async () => {
    const root = await workspace();
    await writeFile(
      join(root, '.vscode/mcp.json'),
      JSON.stringify({ servers: { srijika: {}, unrelated: { command: 'local', cwd: 'srijika' } } }),
    );
    await writeFile(
      join(root, '.mcp.json'),
      ' '.repeat(256 * 1024) + JSON.stringify({ mcpServers: { project: server } }),
    );
    expect((await inspectMcpConfiguration(root, 'target')).paths).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'does not follow a symlink to another project',
    async () => {
      const root = await workspace();
      const other = await workspace();
      await writeFile(
        join(other, '.mcp.json'),
        JSON.stringify({ mcpServers: { project: server } }),
      );
      await symlink(join(other, '.mcp.json'), join(root, '.mcp.json'));
      expect((await inspectMcpConfiguration(root, 'target')).paths).toEqual([]);
    },
  );
});
