import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { expect, it, vi } from 'vitest';
import { registerBackendDiagnostics } from '../src/backend-diagnostics';

const editor = vi.hoisted(() => ({
  root: '',
  markers: [] as vscode.Uri[],
  added: undefined as ((uri: vscode.Uri) => void) | undefined,
  change: new Map<string, () => void>(),
  remove: new Map<string, (uri: vscode.Uri) => void>(),
  patterns: new Map<string, string>(),
  problems: new Map<string, readonly vscode.Diagnostic[]>(),
}));

vi.mock('vscode', async (original) => {
  const api = await original<typeof vscode>();
  return {
    ...api,
    workspace: {
      get workspaceFolders() {
        return [{ uri: { fsPath: editor.root, scheme: 'file' } }];
      },
      getWorkspaceFolder: () => ({ uri: { fsPath: editor.root } }),
      findFiles: () => editor.markers,
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
      createFileSystemWatcher: (pattern: string | { base: string; pattern: string }) => ({
        onDidCreate(listener: (uri: vscode.Uri) => void) {
          if (typeof pattern === 'string') editor.added = listener;
        },
        onDidDelete(listener: (uri: vscode.Uri) => void) {
          editor.remove.set(typeof pattern === 'string' ? 'workspace' : pattern.base, listener);
          if (typeof pattern !== 'string') editor.patterns.set(pattern.base, pattern.pattern);
        },
        dispose() {},
        onDidChange(listener: () => void) {
          if (typeof pattern !== 'string') editor.change.set(pattern.base, listener);
        },
      }),
    },
    languages: {
      createDiagnosticCollection: () => {
        const owned = new Set<string>();
        const clear = () => {
          for (const path of owned) editor.problems.delete(path);
          owned.clear();
        };
        return {
          clear,
          dispose: clear,
          set(uri: vscode.Uri, problems: vscode.Diagnostic[]) {
            owned.add(uri.fsPath);
            editor.problems.set(uri.fsPath, problems);
          },
        };
      },
    },
  };
});

it('publishes saved compiler ranges for nested and standalone APIs and clears resolved problems', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'srijika-backend-problems-')));
  const temp = join(parent, 'build', 'service');
  let controller: vscode.Disposable | undefined;
  try {
    editor.root = temp;
    const roots = [temp, join(temp, 'apps/api')];
    const path = 'src/features/orders/parts/cost.ts';
    const config = 'srijika.database.json';
    for (const root of roots) {
      await mkdir(join(root, 'src/features/orders/parts'), { recursive: true });
      await writeFile(join(root, config), '{"driver":"pglite"}');
      await writeFile(
        join(root, path),
        Array.from({ length: 29 }, (_, i) => 'export const v' + i + ' = 0;').join('\r\n'),
      );
    }
    editor.markers = [vscode.Uri.file(join(temp, config))];
    controller = registerBackendDiagnostics({
      appendLine: vi.fn(),
    } as unknown as vscode.OutputChannel);
    for (const root of roots) {
      if (root !== temp) {
        const added = vscode.Uri.file(join(root, config));
        editor.markers.push(added);
        editor.added!(added);
      }
      const file = join(root, path);
      await vi.waitFor(() =>
        expect(editor.problems.get(file)?.[0]).toMatchObject({
          code: 'backend/line-limit',
          range: { start: { line: 28, character: 0 } },
        }),
      );
      await writeFile(file, 'export const cost = 1;\n');
      editor.change.get(root)!();
      await vi.waitFor(() => expect(editor.problems.has(file)).toBe(false));
    }
    const nested = roots[1]!;
    const nestedFile = join(nested, path);
    const tooLong = Array.from({ length: 29 }, (_, i) => 'export const v' + i + ' = 0;').join('\n');
    await writeFile(nestedFile, tooLong);
    editor.change.get(nested)!();
    await vi.waitFor(() => expect(editor.problems.has(nestedFile)).toBe(true));
    const feature = join(nested, 'src/features/orders');
    expect(editor.patterns.get(nested)).toContain('src/**,');
    await rm(feature, { recursive: true });
    editor.remove.get(nested)!(vscode.Uri.file(feature));
    await vi.waitFor(() => expect(editor.problems.has(nestedFile)).toBe(false));
    await mkdir(join(nested, 'src/features/orders/parts'), { recursive: true });
    await writeFile(nestedFile, tooLong);
    editor.change.get(nested)!();
    await vi.waitFor(() => expect(editor.problems.has(nestedFile)).toBe(true));
    await rm(join(temp, 'apps'), { recursive: true });
    editor.markers = [vscode.Uri.file(join(temp, config))];
    editor.remove.get('workspace')!(vscode.Uri.file(join(temp, 'apps')));
    await vi.waitFor(() => expect(editor.problems.has(nestedFile)).toBe(false));
  } finally {
    controller?.dispose();
    await rm(parent, { recursive: true, force: true });
  }
});

it('refreshes product owner guidance after source, policy and folder changes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-product-')));
  const folder = join(root, 'src/features/orders');
  const marker = join(root, 'srijika.rules.json');
  const file = join(folder, 'index.ts');
  let controller: vscode.Disposable | undefined;
  try {
    editor.root = root;
    editor.markers = [vscode.Uri.file(marker)];
    await mkdir(folder, { recursive: true });
    await writeFile(file, 'export const x = 1;\nexport const y = 2;');
    await writeFile(
      marker,
      JSON.stringify({
        version: 2,
        profile: 'custom',
        ownersRoot: 'src/features',
        maxMeaningfulLines: 1,
        tests: false,
      }),
    );
    controller = registerBackendDiagnostics(
      { appendLine: vi.fn() } as unknown as vscode.OutputChannel,
      'srijika.rules.json',
    );
    await vi.waitFor(() =>
      expect(editor.problems.get(file)?.[0]).toMatchObject({
        code: 'product/line-limit',
        range: { start: { line: 1, character: 0 } },
        message: 'File exceeds 1 meaningful line. Extract a smaller module inside this owner.',
      }),
    );
    await writeFile(file, 'export const x = 1;');
    editor.change.get(root)!();
    await vi.waitFor(() => expect(editor.problems.has(file)).toBe(false));
    await rm(folder, { recursive: true });
    editor.remove.get(root)!(vscode.Uri.file(folder));
    await vi.waitFor(() =>
      expect(editor.problems.get(marker)?.[0]?.code).toBe('product/owner-layout'),
    );
    await writeFile(marker, '{}');
    editor.change.get(root)!();
    await vi.waitFor(() => expect(editor.problems.get(marker)?.[0]?.code).toBe('product/config'));
    await rm(marker);
    editor.markers = [];
    editor.remove.get('workspace')!(vscode.Uri.file(marker));
    await vi.waitFor(() => expect(editor.problems.has(marker)).toBe(false));
  } finally {
    controller?.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
