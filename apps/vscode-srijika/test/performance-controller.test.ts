import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as vscode from 'vscode';
import { expect, it, onTestFinished, vi } from 'vitest';
import { registerPerformance } from '../src/performance-controller';
import * as cli from '../src/performance-cli';
import type { PerformanceReport } from '../src/performance-report';
import { editorState, Uri } from './vscode-mock';
import manifest from '../package.json';

const state = vi.hoisted(() => ({
  trusted: true,
  cli: '',
  scheme: 'file',
  dirty: '',
  roots: [] as string[],
  events: new Map<string, (event: unknown) => void>(),
  lines: [] as string[],
  show: vi.fn(),
  command: vi.fn(),
  name: '',
  watched: '',
}));

vi.mock('vscode', async (original) => {
  const api = await original<typeof vscode>();
  const listen = (key: string) => (handler: (event: unknown) => void) => {
    state.events.set(key, handler);
    return { dispose: () => state.events.delete(key) };
  };
  const folders = () =>
    state.roots.map((fsPath) => ({ name: 'Shop', uri: { scheme: state.scheme, fsPath } }));
  return {
    ...api,
    commands: {
      registerCommand: (name: string, execute: () => Promise<void>) => {
        state.name = name;
        state.command.mockImplementation(execute);
        return { dispose: () => state.command.mockReset() };
      },
    },
    window: {
      ...api.window,
      showWorkspaceFolderPick: () => folders()[1],
      createOutputChannel: () => ({
        clear: () => {
          state.lines.length = 0;
        },
        appendLine: (line: string) => state.lines.push(line),
        show: state.show,
        dispose() {},
      }),
    },
    workspace: {
      get workspaceFolders() {
        return folders();
      },
      get isTrusted() {
        return state.trusted;
      },
      get textDocuments() {
        return [{ uri: { fsPath: state.dirty }, isDirty: true }];
      },
      getConfiguration: () => ({
        inspect: () => ({ globalValue: state.cli, workspaceValue: '/not-allowed.mjs' }),
      }),
      createFileSystemWatcher: (pattern: vscode.RelativePattern) => {
        state.watched = pattern.pattern;
        return {
          onDidChange: listen('change'),
          onDidCreate: listen('create'),
          onDidDelete: listen('delete'),
          dispose() {},
        };
      },
      onDidChangeTextDocument: listen('edit'),
      onDidSaveTextDocument: listen('save'),
      onDidChangeWorkspaceFolders: listen('folders'),
      onDidChangeConfiguration: listen('config'),
    },
  };
});

const result: PerformanceReport = {
  version: 1,
  target: 'typescript',
  passed: false,
  groups: [{ operation: 'cart', phase: 'warm', count: 2, medianMs: 23, p95Ms: null, failed: 0 }],
  findings: [
    {
      code: 'slow-query',
      operation: 'cart',
      phase: 'warm',
      message: 'Check the plan.',
      count: 2,
      file: 'src/cart.ts',
      line: 2,
    },
    { code: 'median-budget', operation: 'cart', phase: 'warm', message: 'Over budget.', count: 1 },
  ],
};

async function setup() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'performance-editor-')));
  const root = join(parent, 'store');
  await mkdir(join(root, 'src'), { recursive: true });
  const trace = join(root, cli.traceFile);
  const source = join(root, 'src/cart.ts');
  await writeFile(source, 'export function cart() {\n  return [];\n}\n');
  await writeFile(trace, '{}');
  Object.assign(state, {
    trusted: true,
    cli: join(parent, 'cli.mjs'),
    roots: [parent, root],
    scheme: 'file',
    dirty: '',
  });
  state.show.mockReset();
  state.lines.length = 0;
  const controller = registerPerformance();
  const entries = editorState.collections.get('srijika-performance')!;
  onTestFinished(async () => {
    controller.dispose();
    vi.restoreAllMocks();
    await rm(parent, { recursive: true, force: true });
  });
  return { root, trace, source, entries, execute: () => state.command() as Promise<void> };
}

it('publishes selected-folder findings as navigable warnings only after explicit inspection', async () => {
  const inspect = vi.spyOn(cli, 'inspectPerformance').mockResolvedValue(result);
  const { root, source, trace, entries, execute } = await setup();
  expect(state.name).toBe('srijika.inspectPerformance');
  expect(manifest.activationEvents).toContain('onCommand:' + state.name);
  expect(manifest.contributes.configuration.properties['srijika.performanceCli'].scope).toBe(
    'machine',
  );
  expect(inspect).not.toHaveBeenCalled();
  await execute();
  expect(inspect).toHaveBeenCalledWith(root, state.cli, expect.any(AbortSignal));
  expect(entries.get(Uri.file(source).toString())?.[0]).toMatchObject({
    source: 'Srijika Performance',
    code: 'slow-query',
    severity: 1,
    range: { start: { line: 1, character: 0 } },
  });
  expect(entries.get(Uri.file(source).toString())?.[0]?.message).toContain('cart [warm]');
  expect(entries.get(Uri.file(trace).toString())?.[0]?.code).toBe('median-budget');
  expect(state.lines[0]).toContain('Shop');
  expect(state.show).toHaveBeenCalledWith(true);
  expect(state.watched).toBe('{srijika.trace.json,srijika.performance.json,src/cart.ts}');
  state.events.get('edit')!({ document: { uri: Uri.file(source) }, contentChanges: [{}] });
  expect(entries.size).toBe(0);
  expect(inspect).toHaveBeenCalledOnce();
  expect(state.lines.join(' ')).not.toContain('cart');
});

it('rejects untrusted and non-file roots, dirty inputs, missing traces and workspace-only CLI settings', async () => {
  const { root, trace, execute } = await setup();
  const inspect = vi.spyOn(cli, 'inspectPerformance');
  state.trusted = false;
  await execute();
  expect(state.lines[0]).toMatch(/trusted workspace/);
  state.trusted = true;
  state.scheme = 'https';
  await execute();
  expect(state.lines[0]).toMatch(/local/);
  state.scheme = 'file';
  state.dirty = trace;
  await execute();
  expect(state.lines[0]).toMatch(/Save/);
  state.dirty = '';
  await rm(trace);
  await execute();
  expect(state.lines[0]).toMatch(/srijika.trace.json/);
  expect(inspect).not.toHaveBeenCalled();
  await writeFile(trace, '{}');
  state.cli = '';
  await execute();
  expect(inspect).toHaveBeenCalledWith(root, '', expect.any(AbortSignal));
  expect(state.lines[0]).toMatch(/User Settings/);
});

it('anchors unavailable or linked sources to the trace and clears results on changes and failures', async () => {
  const inspect = vi.spyOn(cli, 'inspectPerformance').mockResolvedValue(result);
  const { source, trace, entries, execute } = await setup();
  await rm(source);
  await execute();
  expect(entries.get(Uri.file(trace).toString())).toHaveLength(2);
  await symlink(trace, source);
  await execute();
  expect(entries.get(Uri.file(trace).toString())?.[0]?.message).toContain('Source unavailable');
  state.events.get('delete')!(Uri.file(trace));
  expect(entries.size).toBe(0);
  await execute();
  expect(entries.size).toBe(1);
  inspect.mockRejectedValueOnce(new Error('Unsupported report.'));
  await execute();
  expect(entries.size).toBe(0);
  expect(state.lines).toEqual(['Unsupported report.']);
});

it('discards a late run after a newer clean report or workspace removal', async () => {
  const { entries, execute } = await setup();
  let finish!: (value: PerformanceReport) => void;
  const stale = new Promise<PerformanceReport>((resolve) => {
    finish = resolve;
  });
  const inspect = vi
    .spyOn(cli, 'inspectPerformance')
    .mockReturnValueOnce(stale)
    .mockResolvedValue({ ...result, findings: [], passed: true });
  const first = execute();
  await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
  await execute();
  expect(inspect.mock.calls[0]?.[2].aborted).toBe(true);
  finish(result);
  await first;
  expect(entries.size).toBe(0);
  expect(state.lines[0]).toContain('No findings.');
  state.events.get('folders')!({});
  expect(state.lines).toEqual([]);
});

it('discards a report when a referenced source is edited and saved before inspection completes', async () => {
  const { source, entries, execute } = await setup();
  let finish!: (value: PerformanceReport) => void;
  const pending = new Promise<PerformanceReport>((resolve) => {
    finish = resolve;
  });
  const inspect = vi
    .spyOn(cli, 'inspectPerformance')
    .mockReturnValueOnce(pending)
    .mockResolvedValue(result);
  const running = execute();
  await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
  const document = { uri: Uri.file(source) };
  state.dirty = source;
  state.events.get('edit')!({ document, contentChanges: [{}] });
  await writeFile(source, 'export const cart = [];\n');
  state.dirty = '';
  state.events.get('save')!(document);
  finish(result);
  await running;
  expect(entries.size).toBe(0);
  expect(state.lines).toEqual(['Measurements or source changed. Run Inspect Performance again.']);
  expect(state.show).not.toHaveBeenCalled();
  await execute();
  expect(entries.get(document.uri.toString())?.[0]?.code).toBe('slow-query');
});

it('ignores unrelated edits but catches a save of a previously dirty source during inspection', async () => {
  const { root, source, entries, execute } = await setup();
  const other = { uri: Uri.file(join(root, 'src/other.ts')) };
  vi.spyOn(cli, 'inspectPerformance')
    .mockImplementationOnce(() => {
      state.events.get('edit')!({ document: other, contentChanges: [{}] });
      state.events.get('save')!(other);
      return Promise.resolve(result);
    })
    .mockImplementationOnce(() => {
      state.dirty = '';
      state.events.get('save')!({ uri: Uri.file(source) });
      return Promise.resolve(result);
    });
  await execute();
  expect(entries.get(Uri.file(source).toString())?.[0]?.code).toBe('slow-query');
  state.dirty = source;
  await execute();
  expect(entries.size).toBe(0);
  expect(state.lines[0]).toContain('source changed');
});
