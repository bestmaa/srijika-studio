export const adminContracts = {
  'lib/contracts.ts': String.raw`import type { Resources } from '@workspace/api-client';

export type Cell = string | number | boolean | null;
export type Row = Partial<Resources[keyof Resources]['row']> & Record<string, Cell | undefined>;
export type Query = Record<string, string | string[] | undefined>;
export type Field = {
  type: string; nullable: boolean; read: boolean; write: boolean; filter: boolean; sort: boolean;
};
export type Fields = Record<string, Field>;
export type Operation = { fields: Fields };
export type Operations = Record<string, Operation>;
export type Capabilities = {
  canExplore: boolean;
  canManage?: boolean;
  resources: Record<string, { operations: Operations }>;
};
export type GraphEdge = { from: string; to: string; reason: string };
export type Graph = {
  nodes: { id: string; label: string; kind: string; app?: string }[];
  edges: GraphEdge[];
};
`,
  'lib/team.ts': String.raw`export type MemberAccount = { id: string; username: string; owner: boolean; active: boolean };
export type Session = Pick<MemberAccount, 'id' | 'owner'>;
export type Assignment = { id: string; account: string; department: string; role: string };
export type Named = { id: string; name: string };
export type Directory = {
  departments: Named[];
  roles: Named[];
  grants: { role: string; code: string }[];
  routes: { code: string; method: string; path: string }[];
  memberships: Assignment[];
  permissions: string[];
};
export type ActivityEvent = { correlation: string; actor: string; subject: string; created: string; event: string };
export type ModuleResponses = {
  'auth/status': { setup: boolean };
  'auth/me': Session;
  'auth/list': MemberAccount[];
  'roles/list': Directory;
  'audit/list': ActivityEvent[];
};
export type FormResult = { ok: boolean; message: string };
export type AccountResult = { recovery?: string; message?: string };
export type AccountMode = 'bootstrap' | 'recover' | 'sign-in';
`,
  'lib/resource.ts': String.raw`import type { Client, Page } from '@workspace/api-client';
import type { Row } from './contracts';

export function resourceClient(client: Client, resource: string) {
  if (!Object.hasOwn(client, resource)) throw new TypeError('Unknown resource.');
  const methods: Record<string, unknown> = client[resource as keyof Client];
  async function call(name: string, args: unknown): Promise<unknown> {
    const method = methods[name];
    if (!Object.hasOwn(methods, name) || typeof method !== 'function')
      throw new TypeError('Unknown operation.');
    return method(args);
  }
  // Generated methods validate both arguments and responses against the public schema.
  return {
    read: (id: string) => call('read', { id }) as Promise<{ data: Row }>,
    list: (query: Record<string, string | boolean | number>) => call('list', { query }) as Promise<Page<Row>>,
    call,
  };
}
`,
};
