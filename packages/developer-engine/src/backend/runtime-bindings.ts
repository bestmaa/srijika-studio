// Self-contained declarations shipped as @srijika/cli/backend.
export type GatewayBinding =
  { url: string; headers?: Record<string, string> } | { executables: Record<string, string> };
export type GatewayCall = (name: string, input: Row) => Promise<Row>;
export interface ActionDatabase {
  readonly dialect?: 'sqlite';
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
}
export type Row = Record<string, unknown>;
export interface Scope {
  where?: Row;
  readable?: readonly string[];
  writable?: readonly string[];
}
export interface Call {
  resource: string;
  operation: string;
  actor: unknown;
  id?: string;
  input?: unknown;
  query?: URLSearchParams;
  signal?: AbortSignal;
}
export interface ActionContext {
  gateway: GatewayCall;
  actor: unknown;
  input: Row;
  row: Row;
  db: ActionDatabase;
}
export interface ModuleEffects {
  afterCommit(task: () => Promise<void>): void;
  afterRollback(task: () => Promise<void>): void;
}
export interface RuntimeBindings {
  modules?: (request: Request, db: ActionDatabase, effects: ModuleEffects) => Promise<Response>;
  gateways?: Record<string, GatewayBinding>;
  admin?: {
    graphApps?: (actor: unknown) => readonly string[] | false | Promise<readonly string[] | false>;
    allow: (actor: unknown) => boolean | Promise<boolean>;
  };
  authenticate: (request: Request) => unknown;
  policies: Record<string, (call: Readonly<Call>) => Promise<Scope | false> | Scope | false>;
  actions?: Record<string, (context: ActionContext) => Promise<Row>>;
}
