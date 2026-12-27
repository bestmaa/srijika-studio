import type { WorkspaceChoice } from '../workspace-choice.js';
export { pythonGuide } from './python-guide.js';

const prefix = 'apps/api/';
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

function orders(hybrid: boolean) {
  const resource = {
    id: 'orders',
    fields: {
      id: { type: 'uuid', primary: true },
      note: { type: 'text', writable: true, filter: true, sort: true },
      internal_note: { type: 'text', private: true },
      ...(hybrid && { status: { type: 'text' } }),
    },
    operations: {
      list: { policy: 'reader' },
      read: { policy: 'reader' },
      create: { policy: 'editor' },
      update: { policy: 'editor' },
      delete: { policy: 'editor' },
      ...(hybrid && {
        cancel: { policy: 'editor', input: { reason: { type: 'text', required: true } } },
      }),
    },
  };
  const entries = (values: Record<string, unknown>) =>
    Object.entries(values)
      .map(([name, entry]) => '    ' + JSON.stringify(name) + ': ' + JSON.stringify(entry))
      .join(',\n');
  return (
    "RESOURCE = r'''{\n" +
    '  "id": "orders",\n  "fields": {\n' +
    entries(resource.fields) +
    '\n  },\n  "operations": {\n' +
    entries(resource.operations) +
    "\n  }\n}'''\n"
  );
}

function bindings(hybrid: boolean) {
  const access = (symbol: string) => ({ file: 'src/shared/access/access.py', symbol });
  const actions = hybrid
    ? {
        'orders.cancel': {
          file: 'src/features/orders/operations/cancel/cancel.py',
          symbol: 'cancel',
        },
      }
    : {};
  return json({
    version: 1,
    targets: {
      python: {
        actions,
        policies: { reader: access('reader'), editor: access('editor') },
        providers: { authenticate: access('authenticate') },
      },
    },
  });
}

function requirements(choice: WorkspaceChoice) {
  const deps: string[] = [];
  if (choice.database === 'postgres') deps.push('psycopg[binary]==3.3.10', 'psycopg_pool==3.3.4');
  if (choice.adapter === 'fastapi') deps.push('fastapi==0.168.1');
  if (['starter', 'asgi', 'fastapi'].includes(choice.adapter)) deps.push('uvicorn==0.58.0');
  return deps.join('\n');
}

export function pythonStarter(c: WorkspaceChoice, assets: Readonly<Record<string, string>>) {
  const result: Record<string, string> = {};
  const save = (name: string, value: string) => {
    result[prefix + name] = value;
  };
  const asset = (file: string) => {
    const content = assets['packages/cli/starters/python/' + file];
    if (!content) throw new Error('Missing Python starter input ' + file + '.');
    return content;
  };
  if (c.mode === 'architecture-only') {
    save(
      'src/features/orders/__init__.py',
      'from collections.abc import Iterable\n\n\ndef total(amounts: Iterable[int]) -> int:\n    return sum(amounts)\n',
    );
    save(
      'src/main.py',
      'from features.orders import total\n\n\nif __name__ == "__main__":\n    print(total([500, 900]))\n',
    );
    return result;
  }
  const hybrid = c.mode === 'hybrid',
    builtin = c.auth === 'builtin',
    admin = c.apps.includes('admin');
  const dependencies = requirements(c);
  if (dependencies) save('requirements.txt', dependencies + '\n');
  save('src/features/orders/orders.resource.py', orders(hybrid));
  if (hybrid) save('src/features/orders/operations/cancel/cancel.py', asset('cancel.py'));
  save('src/shared/access/access.py', asset('access.py'));
  save('srijika.bindings.json', bindings(hybrid));
  let main = asset(builtin ? 'identity.py' : 'main.py');
  if (builtin && admin) {
    const operations = [
      'list',
      'read',
      'create',
      'update',
      'delete',
      ...(hybrid ? ['cancel'] : []),
    ];
    const screens = c.apps
      .map((name) => {
        const clients = (name === 'admin' ? operations : ['list']).map((op) =>
          JSON.stringify('orders/client/' + op),
        );
        return JSON.stringify(name) + ': (' + clients.join(', ') + ',)';
      })
      .join(', ');
    main = main
      .replace(
        '        roles = Roles(',
        '        enabled = os.getenv("SRIJIKA_ADMIN_ENABLED") != "false"\n        roles = Roles(',
      )
      .replace('graph={}', 'graph={' + screens + '} if enabled else None')
      .replace('admin=False', 'admin=enabled');
  } else if (builtin) main = main.replace('graph={}', 'graph=None');
  save('src/main.py', main);

  if (c.adapter === 'none' || c.adapter === 'custom') {
    save('src/worker.py', asset(c.adapter === 'none' ? 'worker.py' : 'custom.py'));
    return result;
  }

  const sync = c.adapter === 'wsgi',
    fast = c.adapter === 'fastapi';
  if (admin) {
    save('src/assets.py', asset('assets.py'));
    save('src/panel.py', asset('panel.py'));
    save('src/panel_files.py', asset('panel_files.py'));
    save('src/admin_host.py', asset(sync ? 'admin_wsgi.py' : 'admin_asgi.py'));
  }
  if (sync) {
    const host = asset('wsgi.py');
    save(
      'src/server.py',
      admin
        ? 'from admin_host import Admin\n' +
            host.replace('server.set_app(host)', 'server.set_app(Admin(host))')
        : host,
    );
  } else {
    save('src/server.py', asset('server.py'));
    save('typings/uvicorn.pyi', asset('uvicorn.pyi'));
    if (fast) save('typings/fastapi.pyi', asset('fastapi.pyi'));
    const app = asset(fast ? 'fastapi.py' : 'application.py');
    save(
      'src/application.py',
      admin
        ? 'from admin_host import Admin\n' +
            app
              .replace('return Asgi(service)', 'return Admin(Asgi(service))')
              .replace('app.mount("/", host)', 'app.mount("/", Admin(host))')
        : app,
    );
  }
  return result;
}
