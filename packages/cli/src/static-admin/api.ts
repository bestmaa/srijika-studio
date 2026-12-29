export interface Field {
  type: string;
  read: boolean;
  write: boolean;
  nullable: boolean;
  filter: boolean;
  sort: boolean;
}
export interface Operation {
  fields: Record<string, Field>;
}
export function writable(fields?: Record<string, Field>) {
  return fields && Object.values(fields).some((field) => field.write) ? fields : undefined;
}
export interface Resource {
  operations: Record<string, Operation>;
}
export interface Access {
  resources: Record<string, Resource>;
  canManage?: boolean;
  canExplore?: boolean;
}
export interface User {
  username: string;
  owner: boolean;
  active: boolean;
  id: string;
}
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function request<T>(url: string, method = 'GET', data?: object): Promise<T> {
  const response = await fetch(url, {
    method,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(20000),
    ...(data && { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
  });
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    const message =
      error && typeof error === 'object' && 'error' in error && typeof error.error === 'string'
        ? error.error
        : 'Request failed. Please try again.';
    throw new HttpError(response.status, message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
export async function service<T>(action: string, body?: object) {
  return (await request<{ data: T }>('/api/_modules/' + action, body ? 'POST' : 'GET', body)).data;
}
export function capabilities(resource?: string, id?: string) {
  const search = new URLSearchParams();
  if (resource) search.set('resource', resource);
  if (id) search.set('id', id);
  return request<Access>('/api/_admin/capabilities' + (search.size ? '?' + search.toString() : ''));
}
export async function current() {
  try {
    return await service<User>('auth/me');
  } catch (e) {
    if (e instanceof HttpError && [401, 403].includes(e.status)) return null;
    throw e;
  }
}
export async function openAdmin(mount: string) {
  const [config, user] = await Promise.all([
    request<{ brand: string; mount: string }>(mount + '/admin.json'),
    current(),
  ]);
  if (config.mount !== mount) throw new Error('Check admin configuration.');
  return { brand: config.brand, user };
}
export function unavailable() {
  return new HttpError(403, 'You do not have permission to open this page.');
}
