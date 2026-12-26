import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import {
  inspectInstalledModules,
  inspectPortableModuleReceipts,
  listModuleRecoveries,
  moduleSupport,
  serviceWorkspaceAt,
  SrijikaProjectFileSystem,
  workspaceMarkerKind,
} from '@srijika/developer-engine';
import { selectFolder } from './check-profile';
import { escape, layout } from './context-webview';
import { modulePreview, type ModulePreview, type ModuleRequest } from './module-plans';

const heading: Record<ModuleRequest['action'], string> = {
  install: 'Install',
  archive: 'Install archive',
  archiveUpgrade: 'Upgrade from archive',
  upgrade: 'Upgrade',
  recover: 'Recover module source',
  inspect: 'Inspect',
  enable: 'Enable',
  disable: 'Disable',
  remove: 'Remove',
  eject: 'Transfer ownership',
  extract: 'Extract',
};

type Entry =
  | { kind: 'folder'; folder: vscode.WorkspaceFolder }
  | {
      kind: 'message' | 'available' | 'active' | 'disabled' | 'installed' | 'protected' | 'owned';
      name: string;
      detail?: string;
      folder: vscode.WorkspaceFolder;
    }
  | {
      kind: 'portable';
      folder: vscode.WorkspaceFolder;
      receipt: Awaited<ReturnType<typeof inspectPortableModuleReceipts>>[number];
    };
type Action = { kind: 'apply' } | { kind: 'open'; path: string; line?: number };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to complete the module operation.';
}
function report(error: unknown) {
  void vscode.window.showErrorMessage('Srijika · ' + errorMessage(error));
}

function inside(root: string, path: string) {
  const local = relative(root, path);
  return local && local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local)
    ? local.split(sep).join('/')
    : undefined;
}

async function selectedFile(fs: SrijikaProjectFileSystem, kind: 'archive' | 'feature') {
  const [uri] =
    (await vscode.window.showOpenDialog({
      defaultUri: vscode.Uri.file(fs.root),
      canSelectFiles: kind === 'archive',
      canSelectFolders: kind === 'feature',
      canSelectMany: false,
      ...(kind === 'archive' && { filters: { 'Srijika modules': ['sjm'] } }),
      openLabel: kind === 'archive' ? 'Review archive' : 'Review feature extraction',
    })) ?? [];
  if (!uri) return;
  const path = uri.scheme === 'file' && inside(fs.root, uri.fsPath);
  if (!path || (kind === 'archive' && !path.endsWith('.sjm')))
    throw new Error('Choose a ' + kind + ' inside the selected project.');
  return path;
}

async function moduleTarget(fs: SrijikaProjectFileSystem) {
  const marker = await workspaceMarkerKind(fs);
  if (marker !== 'workspace' && marker !== 'api') return;
  const service = await serviceWorkspaceAt(fs.root);
  if ((service && service.root !== fs.root) || (marker === 'workspace' && !service)) return;
  const app = service?.workspace.apps.find((item) => item.kind === 'api')?.id;
  return { options: app === undefined ? {} : { app }, service };
}

async function openProject(folder: vscode.WorkspaceFolder) {
  if (
    folder.uri.scheme !== 'file' ||
    !vscode.workspace.workspaceFolders?.some(({ uri }) => uri.fsPath === folder.uri.fsPath)
  )
    throw new Error('Select a local folder still open in this workspace.');
  const fs = await SrijikaProjectFileSystem.open(folder.uri.fsPath);
  if (!(await workspaceMarkerKind(fs))) throw new Error('Choose a marked Srijika project.');
  return fs;
}

export class ModuleTreeItem extends vscode.TreeItem {
  constructor(readonly entry: Entry) {
    const name =
      entry.kind === 'folder'
        ? entry.folder.name
        : entry.kind === 'portable'
          ? entry.receipt.manifest.name
          : entry.name;
    super(
      name,
      entry.kind === 'folder'
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None,
    );
    this.id = [
      entry.folder.uri.toString(),
      entry.kind,
      entry.kind === 'portable' ? entry.receipt.path : name,
    ].join('::');
    this.contextValue = 'srijikaModule.' + entry.kind;
    if (entry.kind === 'portable')
      this.description = entry.receipt.manifest.version + ' · portable';
    else if ('detail' in entry && entry.detail) this.description = entry.detail;
    this.iconPath = new vscode.ThemeIcon(
      entry.kind === 'folder' ? 'folder-library' : entry.kind === 'message' ? 'info' : 'package',
    );
    if (entry.kind === 'available') {
      this.command = {
        title: 'Review module installation',
        command: 'srijika.installModule',
        arguments: [this],
      };
    } else if (entry.kind !== 'folder' && entry.kind !== 'message') {
      this.command = {
        title: 'Inspect module',
        command: 'srijika.inspectModule',
        arguments: [this],
      };
    }
  }
}

export class ModuleTree implements vscode.TreeDataProvider<ModuleTreeItem>, vscode.Disposable {
  readonly #changes = new vscode.EventEmitter<ModuleTreeItem | undefined>();
  readonly onDidChangeTreeData = this.#changes.event;
  readonly #previews = new Set<vscode.WebviewPanel>();
  readonly #pending = new Set<string>();

  refresh() {
    this.#changes.fire(undefined);
  }

  getTreeItem(item: ModuleTreeItem) {
    return item;
  }

  async getChildren(item?: ModuleTreeItem) {
    if (!item)
      return (vscode.workspace.workspaceFolders ?? [])
        .filter(({ uri }) => uri.scheme === 'file')
        .map((folder) => new ModuleTreeItem({ folder, kind: 'folder' }));
    if (item.entry.kind !== 'folder') return [];
    const { folder } = item.entry;
    const rows: ModuleTreeItem[] = [];
    const add = (entry: Entry) => rows.push(new ModuleTreeItem(entry));
    const message = (name: string) => add({ folder, kind: 'message', name });
    try {
      const fs = await openProject(folder);
      const target = await moduleTarget(fs);
      if (target) {
        try {
          const installed = await inspectInstalledModules(fs.root, target.options);
          for (const { name, targets, version } of moduleSupport()) {
            const entry = installed.modules.find((module) => module.name === name);
            const capability = targets[installed.target];
            if (!entry && capability.kind === 'unsupported') continue;
            const protectedModule = ['auth', 'roles', 'audit'].includes(name);
            const kind = !entry
              ? 'available'
              : entry.ejected
                ? 'owned'
                : protectedModule
                  ? 'protected'
                  : installed.lifecycle
                    ? 'installed'
                    : entry.enabled
                      ? 'active'
                      : 'disabled';
            add({
              folder,
              name,
              kind,
              detail: !entry
                ? 'available · ' + version
                : entry.version +
                  ' · ' +
                  (entry.ejected ? 'project owned' : entry.enabled ? 'enabled' : 'disabled'),
            });
          }
        } catch (error) {
          message(errorMessage(error));
        }
      }
      for (const receipt of await inspectPortableModuleReceipts(fs.root))
        add({ folder, kind: 'portable', receipt });
      if (!rows.length) message('No installed modules. Extract a feature or install an archive.');
    } catch (error) {
      message(errorMessage(error));
    }
    return rows;
  }

  dispose() {
    for (const panel of this.#previews) panel.dispose();
    this.#previews.clear();
    this.#changes.dispose();
  }

  async run(action: ModuleRequest['action'], argument?: unknown) {
    const item = argument instanceof ModuleTreeItem ? argument.entry : undefined;
    const resource = argument instanceof vscode.Uri ? argument : undefined;
    const folder =
      item?.folder ??
      (resource ? vscode.workspace.getWorkspaceFolder(resource) : await selectFolder());
    if (!folder) return;
    const fs = await openProject(folder);
    const title = heading[action] + ' · ' + folder.name;
    if (action === 'recover') {
      const snapshots = (await listModuleRecoveries(fs.root)).filter(({ restored }) => !restored);
      if (!snapshots.length) throw new Error('No recoverable module upgrades in this project.');
      const choice = await vscode.window.showQuickPick(
        snapshots.map(({ recoveryId, completed }) => ({
          label: recoveryId,
          description: completed ? 'completed upgrade' : 'interrupted upgrade',
        })),
        { title },
      );
      if (choice) await this.#preview(fs, folder, { action, name: choice.label });
      return;
    }
    if (action === 'extract' || action === 'archive' || action === 'archiveUpgrade') {
      const name = resource
        ? inside(fs.root, resource.fsPath)
        : await selectedFile(fs, action === 'extract' ? 'feature' : 'archive');
      if (!name) return;
      if (action === 'extract') {
        await this.#preview(fs, folder, { action, name });
      } else {
        const sha256 = await vscode.window.showInputBox({
          title: 'Trusted archive SHA-256 (optional)',
          prompt:
            'Paste a digest from a trusted source or press Enter to inspect the local archive.',
          validateInput: (value) =>
            !value || /^[a-fA-F0-9]{64}$/u.test(value) ? undefined : 'Enter 64 hexadecimal digits.',
        });
        if (sha256 === undefined) return;
        const bindings = await vscode.window.showQuickPick(
          ['files', 'delivery', 'cache', 'queue', 'builtin'],
          {
            title: 'Select configured archive bindings',
            placeHolder: 'Choose any configured bindings, then press Enter.',
            canPickMany: true,
          },
        );
        if (!bindings) return;
        await this.#preview(fs, folder, {
          action,
          name,
          sha256: sha256.toLowerCase(),
          bindings: [...bindings],
          ...(item?.kind === 'portable' && { expectedModule: item.receipt.manifest.name }),
        });
      }
      return;
    }
    if (item?.kind === 'portable') {
      const { path, manifest, feature } = item.receipt;
      // Read the current receipt when opening the tree item.
      const receipt = (await inspectPortableModuleReceipts(fs.root)).find(
        (entry) => entry.path === path,
      );
      if (!receipt || receipt.integrity !== item.receipt.integrity)
        throw new Error('The receipt changed. Refresh Modules.');
      await this.#show(fs, folder, 'Inspect · ' + manifest.name, {
        files: [
          { path, status: 'portable receipt' },
          ...manifest.files.map(({ path }) => ({ path, status: 'portable feature source' })),
        ],
        blockers: [],
        notes: [
          manifest.version + ' · ' + feature,
          'Targets: ' + manifest.targets.map(({ target }) => target).join(', '),
          'Prerequisites: ' +
            (manifest.dependencies.map(({ name, version }) => name + '@' + version).join(', ') ||
              'none'),
        ],
      });
      return;
    }
    const target = await moduleTarget(fs);
    if (!target) throw new Error('Open a service workspace or standalone managed API folder.');
    const installed = await inspectInstalledModules(fs.root, target.options);
    const choices =
      action === 'install'
        ? moduleSupport()
            .filter(
              ({ name, targets }) =>
                !installed.modules.some((entry) => entry.name === name) &&
                targets[installed.target].kind !== 'unsupported',
            )
            .map(({ name }) => name)
        : installed.modules.map(({ name }) => name);
    const name =
      item && 'name' in item
        ? item.name
        : await vscode.window.showQuickPick(choices, { title, placeHolder: 'Choose a module' });
    if (!name) return;
    if (!choices.includes(name))
      throw new Error('The module is unavailable for this action. Refresh Modules.');
    const dashboards = target.service?.workspace.apps.filter((app) => app.kind !== 'api') ?? [];
    if (action === 'install' && installed.target === 'typescript' && dashboards.length) {
      const ui = await vscode.window.showQuickPick(
        [
          { label: 'API only', id: '' },
          ...dashboards.map(({ id }) => ({ label: 'API and ' + id, id })),
        ],
        { title: 'Choose a local install target' },
      );
      if (!ui) return;
      await this.#preview(fs, folder, {
        action,
        name,
        ...target.options,
        ...(ui.id && { ui: ui.id }),
      });
      return;
    }
    await this.#preview(fs, folder, { action, name, ...target.options });
  }

  async #preview(
    fs: SrijikaProjectFileSystem,
    folder: vscode.WorkspaceFolder,
    request: ModuleRequest,
  ) {
    let preview: ModulePreview;
    try {
      preview = await modulePreview(fs.root, request);
    } catch (error) {
      preview = { blockers: [errorMessage(error)], files: [], notes: [] };
    }
    await this.#show(fs, folder, heading[request.action] + ' · ' + request.name, preview);
  }

  async #show(
    fs: SrijikaProjectFileSystem,
    folder: vscode.WorkspaceFolder,
    title: string,
    preview: ModulePreview,
  ) {
    const command = 'srijika.moduleReview.' + randomUUID();
    const actions = new Map<string, Action>();
    let open = true;
    let state = '';
    const actionLink = (label: string, action: Action) => {
      const key = randomUUID();
      actions.set(key, action);
      return (
        '<a href="command:' +
        command +
        '?' +
        encodeURIComponent(JSON.stringify([key])) +
        '">' +
        escape(label) +
        '</a>'
      );
    };
    const fileLink = async (path: string, line?: number) => {
      try {
        if (await fs.isRegularFile(path))
          return actionLink(path, { kind: 'open', path, ...(line && { line }) });
      } catch {
        // An unavailable or unsafe file is displayed as plain text.
      }
      return escape(path);
    };
    const rows = await Promise.all(
      preview.files.map(
        async ({ path, status, line }) =>
          '<article><b>' +
          escape(status) +
          '</b><span>' +
          (await fileLink(path, line)) +
          '</span></article>',
      ),
    );
    const blockers = await Promise.all(
      preview.blockers.map(async (message) => {
        const path = message.match(
          /(?:^| )([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+(?:\.[a-zA-Z0-9_-]+))(?:[ :.]|$)/u,
        )?.[1];
        return '<li>' + escape(message) + (path ? ' · ' + (await fileLink(path)) : '') + '</li>';
      }),
    );
    const notes = preview.notes.map((note) => '<li>' + escape(note) + '</li>').join('');
    const apply = preview.approve;
    const allowed = !!apply && !blockers.length && vscode.workspace.isTrusted;
    let applyKey: string | undefined;
    const applyLink = allowed ? actionLink('Approve reviewed plan', { kind: 'apply' }) : '';
    if (allowed) applyKey = [...actions.keys()].at(-1);
    const panel = vscode.window.createWebviewPanel(
      'srijika.moduleReview',
      title,
      vscode.ViewColumn.Beside,
      {
        enableScripts: false,
        localResourceRoots: [],
        enableCommandUris: [command],
      },
    );
    this.#previews.add(panel);
    const draw = () => {
      panel.webview.html = layout(
        'Module review',
        title,
        folder.name,
        (state
          ? '<aside role="status">' + escape(state) + '</aside>'
          : applyLink
            ? '<nav>' + applyLink + '</nav>'
            : apply && !vscode.workspace.isTrusted
              ? '<aside>Trust this workspace and open the plan again to approve it.</aside>'
              : '') +
          (blockers.length ? '<h2>Blockers</h2><ul>' + blockers.join('') + '</ul>' : '') +
          (notes ? '<h2>Impact</h2><ul>' + notes + '</ul>' : '') +
          (preview.sql?.length
            ? '<details><summary>Database migration preview</summary><pre>' +
              escape(preview.sql.join('\n')) +
              '</pre></details>'
            : '') +
          '<h2>Affected files</h2>' +
          (rows.length ? rows.join('') : '<p>No file changes in this preview.</p>'),
      );
    };
    const registration = vscode.commands.registerCommand(command, async (key: string) => {
      const action = actions.get(key);
      if (!action || !open) return;
      try {
        const selected = await openProject(folder);
        if (selected.root !== fs.root)
          throw new Error('The selected project changed. Open a new preview.');
        if (action.kind === 'open') {
          await fs.inspectRegularFile(action.path);
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(fs.resolve(action.path)),
          );
          const line = Math.max(0, (action.line ?? 1) - 1);
          await vscode.window.showTextDocument(doc, {
            selection: new vscode.Range(line, 0, line, 0),
          });
          return;
        }
        if (!apply || key !== applyKey || !actions.delete(key)) return;
        if (this.#pending.has(fs.root))
          throw new Error('Another approval is pending for this project.');
        this.#pending.add(fs.root);
        try {
          const check = () => {
            if (!vscode.workspace.isTrusted)
              throw new Error('Trust this project before approving a module plan.');
            if (
              vscode.workspace.textDocuments.some(
                (doc) =>
                  doc.uri.scheme === 'file' && doc.isDirty && inside(fs.root, doc.uri.fsPath),
              )
            )
              throw new Error('Save pending project edits and open a fresh plan.');
          };
          check();
          const answer = await vscode.window.showWarningMessage(
            'Approve ' + title + '?',
            {
              modal: true,
              detail:
                'Project: ' + fs.root + '\nReview the affected files and data before confirming.',
            },
            'Approve',
          );
          if (answer !== 'Approve' || !open) {
            state = 'Approval declined. Open a fresh plan to continue.';
            return;
          }
          const current = await openProject(folder);
          if (current.root !== fs.root)
            throw new Error('The selected project changed. Open a new preview.');
          check();
          const result = await apply();
          const recoveryId =
            result &&
            typeof result === 'object' &&
            'recoveryId' in result &&
            typeof result.recoveryId === 'string'
              ? result.recoveryId
              : undefined;
          state =
            'Reviewed plan completed.' + (recoveryId ? ' Recovery ID ' + recoveryId + '.' : '');
          this.refresh();
        } finally {
          this.#pending.delete(fs.root);
        }
      } catch (error) {
        if (action.kind === 'apply')
          state = errorMessage(error) + ' Open a fresh plan to continue.';
        report(error);
      } finally {
        if (open && action.kind === 'apply') draw();
      }
    });
    panel.onDidDispose(() => {
      open = false;
      actions.clear();
      registration.dispose();
      this.#previews.delete(panel);
    });
    draw();
  }
}

export function registerModules() {
  const tree = new ModuleTree();
  return vscode.Disposable.from(
    tree,
    vscode.window.registerTreeDataProvider('srijika.modules', tree),
    vscode.workspace.onDidChangeWorkspaceFolders(() => tree.refresh()),
    vscode.commands.registerCommand('srijika.refreshModules', () => tree.refresh()),
    ...(
      [
        ['inspectModule', 'inspect'],
        ['installModule', 'install'],
        ['installModuleArchive', 'archive'],
        ['upgradeModuleArchive', 'archiveUpgrade'],
        ['upgradeModule', 'upgrade'],
        ['recoverModule', 'recover'],
        ['enableModule', 'enable'],
        ['disableModule', 'disable'],
        ['removeModule', 'remove'],
        ['ejectModule', 'eject'],
        ['extractModule', 'extract'],
      ] as const
    ).map(([command, action]) =>
      vscode.commands.registerCommand('srijika.' + command, (item?: unknown) =>
        tree.run(action, item).catch(report),
      ),
    ),
  );
}
