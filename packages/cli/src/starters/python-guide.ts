import type { WorkspaceChoice } from '../workspace-choice.js';

export function pythonGuide(c: WorkspaceChoice) {
  const basic = [
    '# Python workspace',
    '',
    'Use Python 3.11 or newer. Run these Bash commands at the workspace root.',
    'Keep the same CLI version to repeat the selection in a new directory.',
    '',
    '    srijika backend workspace create ../copy --config srijika.backend.json',
    '    srijika backend check apps/api --architecture-only --target python',
    '',
  ];
  if (c.mode === 'architecture-only') {
    return [
      ...basic,
      '    python3 -B apps/api/src/main.py',
      '',
      'Keep your existing libraries. The ownership check runs without importing Python files.',
      '',
    ].join('\n');
  }
  const pg = c.database === 'postgres';
  const worker = c.adapter === 'none' || c.adapter === 'custom';
  const admin = c.apps.includes('admin');
  const setup = [
    '## Prepare the API',
    '',
    'The initial package is generated locally. After checkout or a schema change review the plan, then apply its ID.',
    '',
    '    srijika backend generate apps/api --generator python --dry-run',
    '    srijika backend generate apps/api --generator python --apply <planId>',
    '    srijika backend export apps/api --target python',
    '',
    'Keep packages/api-client in sync with the export. FastAPI verifies the exact openapi.json bytes before serving.',
    '',
    pg
      ? 'Use a separate migration role in MIGRATION_DATABASE_URL. Supply the runtime role only in DATABASE_URL.'
      : 'SQLite needs no running database. Use one service process and stop it before migrations or transfer.',
    'Review SQL and back up existing data before applying.',
    '',
    '    srijika backend migrate plan apps/api --target python --dry-run',
    '    srijika backend migrate plan apps/api --target python',
    '    srijika backend migrate apply apps/api',
    '',
    '    python3 -m venv .venv',
    '    . .venv/bin/activate',
  ];
  if (pg || (!worker && c.adapter !== 'wsgi'))
    setup.push('    python -m pip install -r apps/api/requirements.txt');
  if (admin)
    setup.push(
      '',
      '## Optional static admin',
      '',
      '    srijika backend admin build . --out admin-dist',
      '    export SRIJIKA_ADMIN_DIST="$PWD/admin-dist"',
      '',
      'Open http://127.0.0.1:3000/admin. First setup requires a POSIX filesystem (Linux, macOS or WSL). Read apps/api/.srijika/owner-setup.txt privately and keep the recovery key safe.',
      'Set SRIJIKA_ADMIN_ENABLED=false and restart to disable setup and the panel.',
    );
  setup.push(
    '',
    '## Run locally',
    '',
    'Supply separate random ORDERS_READ_TOKEN and ORDERS_EDIT_TOKEN values through your secret manager for bearer access. Never send them to a browser.',
    worker
      ? 'The worker uses ORDERS_READ_TOKEN.'
      : 'The example listens on loopback. Set SRIJIKA_PORT to change the port. Use a production server for deployment.',
    '',
    '    export PYTHONPATH="$PWD/apps/api/src:$PWD/apps/api/.srijika/generated/backend/python"',
  );
  if (c.auth === 'builtin' && !worker) setup.push('    export SRIJIKA_LOCAL_HTTP=1');
  setup.push('    python -B -m ' + (worker ? 'worker' : 'server'), '');
  if (c.auth === 'builtin' && !worker)
    setup.push(
      'Use SRIJIKA_LOCAL_HTTP=1 only on loopback. Behind HTTPS unset it and set SRIJIKA_ORIGIN to the public origin.',
      '',
    );
  if (worker && c.auth === 'builtin')
    setup.push(
      'This headless profile can use an already provisioned database. First-owner setup is disabled without the admin.',
      '',
    );
  if (c.apps.some((app) => app !== 'admin'))
    setup.push(
      'Install frontend dependencies with pnpm install. Set API_ORIGIN to the API and provide ORDERS_READ_TOKEN on the frontend server, then run pnpm --filter <app> dev.',
      '',
    );
  if (!pg)
    setup.push(
      '## Switch to PostgreSQL',
      '',
      'Stop writers, back up SQLite, prepare an empty PostgreSQL database and configure the two role URLs. Review the transfer before applying.',
      '',
      '    srijika backend promote apps/api --target python --dry-run',
      '    srijika backend promote apps/api --target python --review <reviewId>',
      '    python -m pip install "psycopg[binary]==3.3.10" psycopg_pool==3.3.4',
      '',
      'Check row counts and sign-in before reopening traffic. The generated entry point reads srijika.database.json on restart.',
      '',
    );
  return [...basic, ...setup].join('\n');
}
