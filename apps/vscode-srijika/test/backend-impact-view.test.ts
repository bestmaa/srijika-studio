import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rename, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, it, expect, vi, onTestFinished } from 'vitest';
import {
  createConfiguredWorkspace,
  createServiceWorkspace,
  workspaceChoice,
} from '@srijika/developer-engine';
import { openBackendImpact } from '../src/backend-impact-view';

const editor = vi.hoisted(() => ({
  root: '',
  pick: vi.fn(),
  show: vi.fn(),
  info: vi.fn(),
  open: vi.fn((uri: unknown) => uri),
  webview: { html: '' },
}));
vi.mock('vscode', () => ({
  workspace: {
    get workspaceFolders() {
      return [{ uri: { fsPath: editor.root } }];
    },
    openTextDocument: editor.open,
  },
  window: {
    showQuickPick: editor.pick,
    showInformationMessage: editor.info,
    showTextDocument: editor.show,
    createWebviewPanel: () => ({ webview: editor.webview }),
  },
  Position: class {
    constructor(
      public line: number,
      public character: number,
    ) {}
  },
  Range: class {
    constructor(
      public start: unknown,
      public end: unknown,
    ) {}
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  ViewColumn: { Beside: 2 },
}));
beforeEach(() => {
  vi.clearAllMocks();
  editor.pick.mockReset();
});
type Choice = { node?: { id: string }; action?: string; label: string; detail?: string };
it.each(['jsx', 'tsx'])(
  'traces a field to its %s dashboard and refreshes after a rename',
  async (extension) => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-editor-')));
    editor.root = join(temp, 'shop');
    try {
      if (extension === 'jsx') await createServiceWorkspace(editor.root, 'pglite', ['seller']);
      else
        await createConfiguredWorkspace(
          editor.root,
          workspaceChoice({
            target: 'typescript',
            mode: 'managed',
            database: 'pglite',
            apps: ['seller'],
            strict: true,
          }),
          {},
        );
      const page = 'apps/seller/app/page.' + extension;
      editor.pick
        .mockImplementationOnce((c: Choice[]) => c.find((p) => p.node?.id === 'orders/field/note'))
        .mockImplementationOnce((c: Choice[]) =>
          c.find((p) => p.node?.id === 'screen/seller/' + page),
        )
        .mockImplementationOnce((c: Choice[]) => c.find((p) => p.action === 'source'));
      await openBackendImpact();
      expect(editor.open).toHaveBeenCalledWith({
        fsPath: join(editor.root, page),
      });
      const opened = editor.show.mock.calls[0]?.[1] as { selection: { start: { line: number } } };
      const lines = (await readFile(join(editor.root, page), 'utf8')).split('\n');
      expect(lines[opened.selection.start.line]).toContain('client.orders.list(');
      const file = join(editor.root, 'apps/api/src/features/orders/orders.resource.ts');
      editor.pick
        .mockImplementationOnce((c: Choice[]) => c.find((p) => p.node?.id === 'orders/field/note'))
        .mockImplementationOnce(async (c: Choice[]) => {
          await writeFile(file, (await readFile(file, 'utf8')).replace('note:', 'status:'));
          return c.find((p) => p.action === 'refresh');
        })
        .mockImplementationOnce((c: Choice[]) =>
          c.find((p) => p.node?.id === 'orders/field/status'),
        )
        .mockImplementationOnce((c: Choice[]) => c.find((p) => p.action === 'diagram'));
      await openBackendImpact();
      expect(editor.webview.html).toContain('<h1>status</h1>');
      expect(editor.webview.html).toContain('Calls typed client method');
      const { html } = editor.webview;
      const css = /<style>([^<]+)<\/style>/.exec(html)?.[1] ?? '';
      expect(css).toContain('overflow-wrap: anywhere');
      const hash = createHash('sha256').update(css).digest('base64');
      expect(html).toContain(
        'default-src &apos;none&apos;; style-src &apos;sha256-' + hash + '&apos;',
      );
      expect(html).toContain('<ul aria-label="Reachable nodes">');
      expect(html).not.toMatch(/<script|unsafe-inline|<svg/);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  },
);

const select = (id: string) => (choices: Choice[]) => choices.find((p) => p.node?.id === id);
const action = (name: string) => (choices: Choice[]) => choices.find((p) => p.action === name);

async function goProject() {
  const workspaceRoot = await realpath(await mkdtemp(join(tmpdir(), 'source-impact-')));
  onTestFinished(() => rm(workspaceRoot, { recursive: true, force: true }));
  const root = join(workspaceRoot, 'api');
  await mkdir(root);
  await Promise.all([
    writeFile(join(root, 'go.mod'), 'module shop.test/price\n'),
    writeFile(join(root, 'price.go'), 'package price\nfunc Price() int { return 4 }\n'),
    writeFile(
      join(root, 'price_test.go'),
      'package price\nimport "testing"\nfunc TestCost(t *testing.T) { _ = Price() }\n',
    ),
  ]);
  return { root, workspaceRoot, target: 'go' as const, architectureOnly: true };
}

const price = (choices: Choice[]) => choices.find((p) => p.label === 'price.go');

it('opens a named Go test and traces its connection to the exact source', async () => {
  const project = await goProject();
  const pickTest = (c: Choice[]) => c.find((p) => p.label === 'TestCost');
  editor.pick
    .mockImplementationOnce(price)
    .mockImplementationOnce(action('tests'))
    .mockImplementationOnce(pickTest);
  await openBackendImpact(project);
  const file = join(project.root, 'price_test.go');
  expect(editor.open).toHaveBeenCalledWith({ fsPath: file });
  expect(editor.show.mock.lastCall).toMatchObject([
    { fsPath: file },
    { selection: { start: { line: 2, character: 5 } } },
  ]);

  editor.pick
    .mockImplementationOnce(price)
    .mockImplementationOnce(action('path'))
    .mockImplementationOnce(pickTest)
    .mockImplementationOnce((c: Choice[]) => c.find((p) => p.detail === 'price_test.go:1:9'));
  await openBackendImpact(project);
  expect(editor.show).toHaveBeenCalledTimes(2);
  expect(editor.show.mock.lastCall).toMatchObject([
    { fsPath: file },
    { selection: { start: { line: 0, character: 8 } } },
  ]);
});

it('opens a custom operation implementation in the chosen workspace', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'owner-impact-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'shop');
  await createConfiguredWorkspace(
    workspace,
    workspaceChoice({ target: 'typescript', mode: 'hybrid', database: 'pglite' }),
    {},
  );
  const api = join(workspace, 'apps/api');
  const handler = join(api, 'src/features/orders/operations/annotate/annotate.action.ts');
  editor.pick
    .mockImplementationOnce(select('orders/operation/annotate'))
    .mockImplementationOnce(action('owner'));
  await openBackendImpact({ root: api, workspaceRoot: root, target: 'typescript' });
  expect(editor.open).toHaveBeenCalledWith({ fsPath: handler });
});

it('refreshes the source picker after a file rename instead of opening the stale location', async () => {
  const project = await goProject();
  const changed = join(project.root, 'new_price.go');
  editor.pick
    .mockImplementationOnce(price)
    .mockImplementationOnce(async (c: Choice[]) => {
      await rename(join(project.root, 'price.go'), changed);
      return action('source')(c);
    })
    .mockImplementationOnce((c: Choice[]) => c.find((p) => p.label === 'new_price.go'))
    .mockImplementationOnce(action('source'));
  await openBackendImpact(project);
  expect(editor.info).toHaveBeenCalledWith(expect.stringContaining('refreshed'));
  expect(editor.open).toHaveBeenCalledTimes(1);
  expect(editor.open).toHaveBeenCalledWith({ fsPath: changed });
});

it('blocks stale editor navigation until a saved project is explicitly refreshed', async () => {
  const project = await goProject();
  let saved = true;
  const isCurrent = () => saved;
  editor.pick.mockImplementationOnce(price).mockImplementationOnce((c: Choice[]) => {
    saved = false;
    return action('source')(c);
  });
  await expect(openBackendImpact({ ...project, isCurrent })).rejects.toThrow(/sources changed/);
  expect(editor.open).not.toHaveBeenCalled();
  saved = true;
  const refresh = vi.fn(() => {
    saved = true;
    return true;
  });
  editor.pick
    .mockImplementationOnce(price)
    .mockImplementationOnce((c: Choice[]) => {
      saved = false;
      return action('refresh')(c);
    })
    .mockImplementationOnce(action('source'));
  await openBackendImpact({ ...project, isCurrent, refresh });
  expect(refresh).toHaveBeenCalledOnce();
  expect(editor.open).toHaveBeenCalledTimes(1);
});

it('never shows a source range over a dirty editor buffer', async () => {
  const project = await goProject();
  editor.pick.mockImplementationOnce(price).mockImplementationOnce(action('source'));
  editor.open.mockReturnValueOnce({ isDirty: true });
  await expect(openBackendImpact(project)).rejects.toThrow(/Save price.go/);
  expect(editor.show).not.toHaveBeenCalled();
});
