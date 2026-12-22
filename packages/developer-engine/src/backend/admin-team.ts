export const adminTeam = {
  'app/team-access/page.tsx': String.raw`import type { Query } from '../../lib/contracts';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import Workspace from '../../components/Workspace';
import Members from '../../components/team/Members';
import Roles from '../../components/team/Roles';
import Departments from '../../components/team/Departments';
import Activity from '../../components/team/Activity';
import { moduleData, session } from '../../lib/session';
import './team.css';

export const dynamic = 'force-dynamic';
const tabs = {
  members: 'Members',
  roles: 'Roles & API access',
  departments: 'Departments',
  activity: 'Security history',
};

export default async function TeamAccess({ searchParams }: { searchParams: Promise<Query> }) {
  const { capabilities, canExploreGraph, canManage } = await session();
  const resources = await capabilities();
  if (!resources) redirect('/');
  if (!canManage()) notFound();
  const me = await moduleData('auth/me');
  if (!me?.owner) notFound();
  const { tab = 'members' } = await searchParams;
  if (typeof tab !== 'string' || !Object.hasOwn(tabs, tab)) notFound();
  const [accounts, data, events] = await Promise.all([
    moduleData('auth/list'),
    tab !== 'activity' ? moduleData('roles/list') : null,
    tab === 'activity' ? moduleData('audit/list') : null,
  ]);
  if (!accounts || (tab === 'activity' ? !events : !data)) notFound();
  return (
    <Workspace
      names={Object.keys(resources).sort()}
      connections={canExploreGraph()}
      management
      team
    >
      <div className="team">
        <h1>Team access</h1>
        <p className="hint">Manage who can sign in and what they can do.</p>
        <nav className="tabs" aria-label="Team access">
          {Object.entries(tabs).map(([id, label]) => (
            <Link
              key={id}
              href={'/team-access?tab=' + id}
              aria-current={tab === id ? 'page' : undefined}
              prefetch={false}
            >
              {label}
            </Link>
          ))}
        </nav>
        {tab === 'members' && data && <Members accounts={accounts} me={me} data={data} />}
        {tab === 'roles' && data && <Roles data={data} />}
        {tab === 'departments' && data && <Departments accounts={accounts} data={data} />}
        {tab === 'activity' && events && <Activity events={events} accounts={accounts} />}
      </div>
    </Workspace>
  );
}
`,
  'components/team/Controls.tsx': String.raw`'use client';
import type { FormResult } from '../../lib/team';
import { useState } from 'react';
import { manage } from '../../lib/actions';
import Symbol from '../Symbol';

export function Search({ label, query, change, placeholder = label }: {
  label: string; query: string; change: (next: string) => void; placeholder?: string;
}) {
  return (
    <label className="search">
      <Symbol name="search" />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={query}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

export function Change<T extends object>({ path, values, label, confirm, done, children, className }: {
  path: string; values: (form: FormData) => T | string; label: string;
  confirm?: string | undefined; done?: (body: T) => void; children?: React.ReactNode; className?: string;
}) {
  const [result, setResult] = useState<FormResult | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const body = values(new FormData(form));
    if (typeof body === 'string') {
      setResult({ ok: false, message: body });
      return;
    }
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setResult(null);
    try {
      const response = await manage(path, body);
      setResult(response);
      if (response.ok) {
        if (path === 'roles/department' || form.querySelector('input[type=password]')) form.reset();
        done?.(body);
      }
    } catch {
      setResult({
        ok: false,
        message: 'Could not confirm this change. Refresh the page to check.',
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={className} onSubmit={save}>
      <fieldset disabled={busy}>
        {children}
        <button disabled={busy}>{busy ? 'Saving…' : label}</button>
      </fieldset>
      <p role="status" className={result?.ok ? 'saved' : 'failed'}>
        {result?.message}
      </p>
    </form>
  );
}

export function Password() {
  return (
    <label>
      New password
      <input
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={12}
        maxLength={256}
        placeholder="At least 12 characters"
      />
    </label>
  );
}

export function Check({ name, value, checked, children }: {
  name: string; value: string; checked: boolean; children: React.ReactNode;
}) {
  return (
    <label className="choice">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} />
      <span>{children}</span>
    </label>
  );
}
`,
  'components/team/Members.tsx': String.raw`'use client';
import type { MemberAccount, Assignment, Session, Directory } from '../../lib/team';
import Link from 'next/link';
import { useState } from 'react';
import Symbol from '../Symbol';
import { Change, Search, Password, Check } from './Controls';

type Assigned = { account: MemberAccount; data: Directory; assignments: Assignment[] };
function Assignments({ account, data, assignments }: Assigned) {
  const { departments, roles } = data;
  const [name, setName] = useState('global');
  const department = departments.find((d) => d.name === name) ?? departments[0];
  if (!department)
    return (
      <p>
        <Link href="/team-access?tab=departments">Create the global department</Link> to assign
        roles.
      </p>
    );
  if (!roles.length)
    return (
      <p>
        <Link href="/team-access?tab=roles">Create a role</Link> to give members access.
      </p>
    );
  const assigned = new Set(
    assignments.filter((m) => m.department === department.id).map((m) => m.role),
  );
  return (
    <>
      <label>
        Department
        <select value={department.name} onChange={(e) => setName(e.target.value)}>
          {departments.map((d) => (
            <option key={d.id} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        {department.name === 'global'
          ? 'Admin and API access require roles assigned here. Clear every role to remove this assignment.'
          : 'This assignment only affects department permissions. Use global for admin and API access.'}
      </p>
      <Change
        key={department.id}
        path="roles/assign"
        label="Save roles"
        values={(form) => ({
          username: account.username,
          department: department.name,
          roles: form.getAll('roles'),
        })}
      >
        <div className="choices">
          {roles.map((role) => (
            <Check key={role.id} name="roles" value={role.name} checked={assigned.has(role.id)}>
              {role.name}
            </Check>
          ))}
        </div>
      </Change>
    </>
  );
}

function Member({ account, data, assignments, protectedOwner }: Assigned & { protectedOwner: boolean }) {
  const { username, active, owner } = account;
  return (
    <>
      <section>
        <h2>Roles</h2>
        {owner && (
          <p className="hint">
            Owners already have full access. Assignments still apply if ownership is removed.
          </p>
        )}
        {active ? (
          <Assignments account={account} data={data} assignments={assignments} />
        ) : (
          <p>Reactivate this account before assigning roles.</p>
        )}
      </section>
      <section>
        <h2>Account security</h2>
        <p className="hint">
          Password and account changes end all sessions for this member.
          {owner && ' Resetting the password invalidates their recovery key.'}
        </p>
        <Change
          path="auth/reset"
          className="inline"
          label="Reset password"
          values={(form) => ({ username, password: form.get('password') })}
          confirm={'Reset the password for ' + username + '?'}
        >
          <Password />
        </Change>
        {protectedOwner ? (
          <p className="hint">
            Keep at least one active owner. Promote another member before changing this account.
          </p>
        ) : (
          <div className="row">
            {active && (
              <Change
                path="auth/owner"
                className="secondary"
                label={owner ? 'Remove ownership' : 'Make owner'}
                confirm={
                  owner
                    ? 'Remove ownership from ' + username + '?'
                    : 'Give ' + username + ' full access to all data and team settings?'
                }
                values={() => ({ username, owner: !owner })}
              />
            )}
            <Change
              path="auth/active"
              className={active ? 'danger' : 'secondary'}
              label={active ? 'Suspend account' : 'Reactivate account'}
              confirm={(active ? 'Suspend ' : 'Restore previous access for ') + username + '?'}
              values={() => ({ username, active: !active })}
            />
          </div>
        )}
      </section>
    </>
  );
}

export default function Members({ accounts, me, data }: { accounts: MemberAccount[]; me: Session; data: Directory }) {
  const [query, setQuery] = useState('');
  const [selected, select] = useState('');
  const [adding, setAdding] = useState(false);
  const current = accounts.find((a) => a.username === selected);
  const activeOwners = accounts.filter((a) => a.active && a.owner);
  const roles = new Map(data.roles.map((r) => [r.id, r.name]));
  const departments = new Map(data.departments.map((d) => [d.id, d.name]));
  const groups = new Map<string, Assignment[]>(accounts.map((a) => [a.id, []]));
  for (const m of data.memberships) groups.get(m.account)?.push(m);
  function describe(a: MemberAccount) {
    return (groups.get(a.id) ?? []).map((m) => roles.get(m.role) + ' · ' + departments.get(m.department));
  }
  const shown = accounts.filter((a) =>
    [a.username, a.owner ? 'Owner' : 'Member', ...describe(a)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  if (adding || current !== undefined)
    return (
      <>
        <div className="heading">
          <h2>{!current || adding ? 'Add member' : current.username}</h2>
          <button
            className="quiet"
            onClick={() => {
              select('');
              setAdding(false);
            }}
          >
            Back to members
          </button>
        </div>
        {!current || adding ? (
          <section>
            <p>New accounts start without access. Assign roles after creating the account.</p>
            <Change
              path="auth/create"
              className="inline"
              label="Create account"
              values={(form) => ({ username: String(form.get('username') ?? ''), password: String(form.get('password') ?? '') })}
              done={(body) => {
                select(body.username.toLowerCase());
                setAdding(false);
                setQuery('');
              }}
            >
              <label>
                Username
                <input
                  name="username"
                  required
                  maxLength={64}
                  pattern={'[a-zA-Z][a-zA-Z0-9._\\-]*'}
                  autoComplete="off"
                  placeholder="e.g. sam.lee"
                />
              </label>
              <Password />
            </Change>
          </section>
        ) : (
          <Member
            key={current.id}
            account={current}
            data={data}
            assignments={groups.get(current.id) ?? []}
            protectedOwner={activeOwners.length === 1 && activeOwners[0]?.id === current.id}
          />
        )}
      </>
    );
  return (
    <>
      <div className="tools">
        <Search
          label="Search usernames, roles or departments"
          placeholder="Search members or roles"
          query={query}
          change={setQuery}
        />
        <button onClick={() => setAdding(true)}>
          <Symbol name="plus" />
          Add member
        </button>
      </div>
      <section className="records">
        <div className="results">
          <h2>
            Members <span className="badge">{shown.length}</span>
          </h2>
          <span className="hint">
            {activeOwners.length} active {activeOwners.length === 1 ? 'owner' : 'owners'}
          </span>
        </div>
        <div className="table-wrap">
          <table aria-label="Members">
            <thead>
              <tr>
                <th>Username</th>
                <th>Role and department</th>
                <th>Status</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const roles = describe(a);
                return (
                  <tr key={a.id}>
                    <td data-label="Username">
                      <strong>{a.username}</strong>
                      {a.id === me.id && ' (you)'}
                    </td>
                    <td data-label="Role and department">
                      {a.owner && <strong>Owner</strong>}
                      {roles.map((role, i) => (
                        <div key={groups.get(a.id)?.[i]?.id ?? i}>{role}</div>
                      ))}
                      {!a.owner && !roles.length && 'No roles yet'}
                    </td>
                    <td data-label="Status">
                      <span className={a.active ? 'badge edit' : 'badge'}>
                        {a.active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td data-label="Access">
                      <button
                        className="quiet"
                        aria-label={'Manage ' + a.username}
                        onClick={() => select(a.username)}
                      >
                        Manage <Symbol name="next" size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!shown.length && <p className="empty">No matching members.</p>}
      </section>
    </>
  );
}
`,
  'components/team/Roles.tsx': String.raw`'use client';
import type { Directory, Named } from '../../lib/team';
import { useState } from 'react';
import { Change, Check, Search } from './Controls';

function Editor({ data, role, setName }: { data: Directory; role: Named | undefined; setName: (name: string) => void }) {
  const [query, setQuery] = useState('');
  const allowed = new Set(data.grants.filter((g) => g.role === role?.id).map((g) => g.code));
  const routes = new Set(data.routes.map((r) => r.code));
  const extra = data.permissions.filter(
    (code) =>
      !routes.has(code) &&
      !code.startsWith('audit.') &&
      !['admin.access', 'admin.graph'].includes(code),
  );
  const visible = new Set(
    data.routes.filter((r) =>
      (r.method + ' ' + r.path).toLowerCase().includes(query.toLowerCase().trim()),
    ),
  );
  function values(form: FormData) {
    const name = role?.name ?? String(form.get('name') ?? '').trim();
    if (!name) return 'Enter a role name.';
    if (!role && data.roles.some((r) => r.name === name))
      return 'Choose the existing role to edit its permissions.';
    const permissions = form.getAll('permissions');
    if (permissions.includes('admin.graph') && !permissions.includes('admin.access'))
      return 'Allow admin access before enabling Connections.';
    return { name, permissions };
  }
  function option(code: string, content: React.ReactNode) {
    return (
      <Check key={code} name="permissions" value={code} checked={allowed.has(code)}>
        {content}
      </Check>
    );
  }
  return (
    <Change
      path="roles/role"
      label={role ? 'Save permissions' : 'Create role'}
      values={values}
      done={(body) => setName(body.name)}
      confirm={role ? 'Update permissions for everyone assigned to ' + role.name + '?' : undefined}
    >
      {!role && (
        <label>
          Role name
          <input name="name" placeholder="e.g. Supervisor" required maxLength={128} />
        </label>
      )}
      <h2>Admin panel</h2>
      <p className="hint">
        Assign this role in the global department for panel and API access. Only owners can manage
        the team.
      </p>
      <div className="choices">
        {option('admin.access', 'Open admin panel')}
        {option('admin.graph', 'View Connections')}
      </div>
      <div className="heading">
        <h2>API permissions</h2>
        <Search label="Filter by method or URL" query={query} change={setQuery} />
      </div>
      <p className="hint">
        Choose one or more routes. API access works independently of panel access. Application
        policies can still limit data.
      </p>
      <div className="routes">
        {data.routes.map((route) => (
          <div key={route.code} hidden={!visible.has(route)}>
            {option(
              route.code,
              <>
                <b className={'verb ' + route.method}>{route.method}</b>
                <code>{route.path}</code>
              </>,
            )}
          </div>
        ))}
        {!visible.size && (
          <p>{data.routes.length ? 'No matching routes.' : 'No API routes available.'}</p>
        )}
      </div>
      {!!extra.length && (
        <details>
          <summary>Module permissions</summary>
          <div className="choices">{extra.map((code) => option(code, code))}</div>
        </details>
      )}
    </Change>
  );
}

export default function Roles({ data }: { data: Directory }) {
  const [name, setName] = useState(data.roles[0]?.name ?? '');
  const role = data.roles.find((r) => r.name === name);
  return (
    <>
      <div className="row">
        <label>
          Role
          <select value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">Create new role</option>
            {data.roles.map((r) => (
              <option key={r.id} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        {role && <button onClick={() => setName('')}>Add role</button>}
      </div>
      <section>
        <Editor key={role?.id ?? 'new'} role={role} data={data} setName={setName} />
      </section>
    </>
  );
}
`,
  'components/team/Departments.tsx': String.raw`'use client';
import type { MemberAccount, Directory } from '../../lib/team';
import { Change } from './Controls';

export default function Departments({ accounts, data }: { accounts: MemberAccount[]; data: Directory }) {
  const users = new Map(accounts.map((a) => [a.id, a.username]));
  const members = new Map(data.departments.map((d) => [d.id, new Set<string>()]));
  for (const m of data.memberships) members.get(m.department)?.add(users.get(m.account) ?? m.account);
  return (
    <>
      <section>
        <h2>Departments</h2>
        <p className="hint">
          Use global for admin and API access. Assign roles to people in Members.
        </p>
        <Change
          path="roles/department"
          className="inline"
          label="Create department"
          values={(form) => ({ name: String(form.get('name') ?? '').trim() })}
        >
          <label>
            Department name
            <input name="name" placeholder="e.g. Sales" required maxLength={128} />
          </label>
        </Change>
        <dl>
          {data.departments.map((d) => (
            <div key={d.id}>
              <dt>{d.name}</dt>
              <dd>{[...(members.get(d.id) ?? [])].join(', ') || 'No members assigned'}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
`,
  'components/team/Activity.tsx': String.raw`'use client';
import type { MemberAccount, ActivityEvent } from '../../lib/team';
import { useState } from 'react';
import { Search } from './Controls';

export default function Activity({ accounts, events }: { accounts: MemberAccount[]; events: ActivityEvent[] }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const names = new Map(accounts.map((a) => [a.id, a.username]));
  const who = (id: string) => names.get(id) ?? id;
  const filtered = events.filter((e) =>
    [e.event, e.actor, who(e.actor), e.subject, who(e.subject), e.created]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const size = 25;
  const start = Math.min(page * size, Math.max(0, Math.floor((filtered.length - 1) / size) * size));
  return (
    <section className="records">
      <div className="results">
        <h2>Security history</h2>
        <Search
          label="Search users and events"
          query={query}
          change={(value) => {
            setQuery(value);
            setPage(0);
          }}
        />
      </div>
      <div className="table-wrap">
        <table aria-label="Security history">
          <thead>
            <tr>
              <th>Time (UTC)</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(start, start + size).map((e) => (
              <tr key={e.correlation}>
                <td data-label="Time (UTC)">
                  <time dateTime={e.created}>{e.created.slice(0, 19).replace('T', ' ')}</time>
                </td>
                <td data-label="Event">
                  <strong>{e.event}</strong>
                </td>
                <td data-label="Actor">{who(e.actor)}</td>
                <td data-label="Target">{who(e.subject)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length ? (
        <div className="pager">
          <span>
            {start + 1}–{Math.min(filtered.length, start + size)} of {filtered.length} recent events
          </span>
          {start > 0 && (
            <button className="quiet" onClick={() => setPage(start / size - 1)}>
              Previous
            </button>
          )}
          {start + size < filtered.length && (
            <button className="quiet" onClick={() => setPage(start / size + 1)}>
              Next
            </button>
          )}
        </div>
      ) : (
        <p className="empty">No matching events.</p>
      )}
    </section>
  );
}
`,
  'app/team-access/team.css': String.raw`.team .hint {
  font-size: 14px;
  color: var(--soft);
}
.team h1 + p,
.team h2 + p {
  margin-top: 5px;
}
.team .tabs,
.team .row,
.team .inline fieldset {
  display: flex;
  align-items: end;
  gap: 14px;
  flex-wrap: wrap;
}
.team .tabs {
  gap: 0 24px;
  margin: 18px 0 24px;
  border-bottom: 1px solid var(--line);
}
.team .tabs a {
  color: var(--soft);
  font-weight: 600;
  padding: 10px 0;
  border-bottom: 3px solid transparent;
}
.team .tabs a[aria-current],
.team .tabs a:hover {
  border-color: var(--mint);
  color: var(--mint);
}
.team .secondary button,
.team .quiet {
  color: var(--mint);
  background: var(--paper);
  border: 1px solid var(--line);
  padding: 0 12px;
  min-height: 37px;
}
.team .secondary button:hover,
.team .quiet:hover {
  background: var(--pale);
}
.team section > label,
.team .row,
.team .inline,
.team section > p + form,
.team form + p {
  margin-top: 18px;
}
.team fieldset {
  display: grid;
  gap: 15px;
  border: none;
  padding: 0;
  margin: 0;
  min-width: 0;
}
.team fieldset button {
  justify-self: start;
}
.team label,
.team .inline label {
  min-width: 0;
  max-width: 430px;
}
.team .row > label,
.team .inline label {
  flex: 1 1 230px;
}
.team .heading .search {
  margin-left: auto;
  margin-right: 0;
  flex: 0 1 320px;
}
.team .choices {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(min(245px, 100%), 1fr));
}
.team label.choice {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 13px;
  border: 1px solid var(--line);
  border-radius: 9px;
  cursor: pointer;
  max-width: none;
}
.team .choice:hover {
  border-color: var(--mint);
}
.team .choice:has(:checked) {
  background: var(--pale);
}
.team input[type='checkbox'] {
  width: 17px;
  height: 17px;
  flex: none;
  margin: 0;
  accent-color: #08796e;
}
.team .routes,
.team details .choices {
  display: grid;
  gap: 8px;
}
.team details .choices {
  margin-top: 14px;
}
.team .routes .choice span {
  display: grid;
  align-items: center;
  grid-template-columns: 65px 1fr;
  gap: 12px;
  min-width: 0;
}
.team .verb {
  text-align: center;
  padding: 3px;
  border-radius: 6px;
  font-size: 11px;
  background: var(--bg);
  color: var(--soft);
}
.team .verb.GET {
  color: #204dab;
  background: #e8effe;
}
.team .verb.POST {
  color: #09624e;
  background: #c5f4e7;
}
.team .verb.DELETE {
  color: #9f1730;
  background: #ffe7e8;
}
.team .verb.PATCH,
.team .verb.PUT {
  color: #804400;
  background: #ffedc7;
}
.team [role='status']:not(:empty) {
  margin-top: 12px;
}
.team .saved {
  color: var(--mint);
}
.team .failed {
  color: var(--red);
}
@media (max-width: 540px) {
  .team .tabs {
    gap: 0 15px;
    font-size: 13px;
  }
  .team .heading .search {
    flex-basis: 100%;
  }
  .team .inline label {
    flex-basis: 100%;
  }
  .team .routes .choice {
    gap: 7px;
    padding: 10px;
  }
  .team .routes .choice span {
    grid-template-columns: 53px 1fr;
    gap: 7px;
  }
  .team .routes code {
    font-size: 12px;
  }
}
`,
};
