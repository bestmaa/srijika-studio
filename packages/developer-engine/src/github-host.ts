import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { WorkOperation, WorkPermissions, WorkScope } from './work-permissions.js';

export interface GitHubRepository {
  owner: string;
  name: string;
}

export interface GitHubRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  body?: unknown;
}

export interface GitHubResponse {
  status: number;
  body: unknown;
  retryAfterSeconds?: number;
}

export interface GitHubHost {
  boundary: WorkPermissions;
  scope: WorkScope;
  credential?: string;
  transport: (request: GitHubRequest, credential?: string) => Promise<GitHubResponse>;
}

export function githubFingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function githubRepository(repository: GitHubRepository) {
  const { owner, name } = repository;
  if (
    typeof owner !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,38}$/iu.test(owner) ||
    typeof name !== 'string' ||
    !/^[a-z0-9_.-]{1,100}$/iu.test(name) ||
    name === '.' ||
    name === '..'
  )
    throw new Error('Choose one GitHub owner and repository.');
  return owner.toLowerCase() + '/' + name.toLowerCase();
}

export function githubDestination(repository: GitHubRepository) {
  const key = githubRepository(repository);
  return 'github:' + (key.length > 121 ? 'repo-' + githubFingerprint(key) : key);
}

export function githubOperation(
  host: GitHubHost,
  repository: GitHubRepository,
  action: string,
  mode: 'read' | 'write',
  approval?: string,
  planFingerprint?: string,
): WorkOperation {
  if (
    !/^github\.[a-z0-9.-]{1,42}$/u.test(action) ||
    (planFingerprint !== undefined && !/^[a-f0-9]{64}$/u.test(planFingerprint)) ||
    (mode === 'write' && !planFingerprint)
  )
    throw new Error('Review the repository operation first.');
  return {
    scope: host.scope,
    capability: mode === 'read' ? 'network' : 'release',
    action: planFingerprint ? action + ':' + planFingerprint : action,
    destination: githubDestination(repository),
    ...(host.credential && { credential: host.credential }),
    ...(approval && { approval }),
  };
}

const maximumResponse = 2 * 1024 * 1024;

/** An explicit opt-in transport for GitHub.com. Hosts can inject one for offline review. */
export async function githubHttpsTransport(request: GitHubRequest, credential?: string) {
  const { method, path, body } = request;
  if (
    !/^\/repos\/[a-z0-9-]+\/[a-z0-9_.-]+\/[a-z0-9][a-z0-9./_-]*(?:\?[a-z0-9%&=_.+-]*)?$/iu.test(
      path,
    ) ||
    path
      .split('?')[0]!
      .split('/')
      .some((segment) => segment === '.' || segment === '..')
  )
    throw new Error('Use a repository-scoped GitHub API path.');
  const response = await fetch('https://api.github.com' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
      ...(credential && { authorization: 'Bearer ' + credential }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const retry = response.headers.get('retry-after');
  const retryAfterSeconds = retry !== null && /^\d+$/u.test(retry) ? Number(retry) : undefined;
  let data: unknown;
  if (response.ok && response.body) {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.byteLength;
      if (bytes > maximumResponse) throw new Error('GitHub response exceeds the intake limit.');
      chunks.push(chunk);
    }
    if (bytes) data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } else {
    await response.body?.cancel();
  }
  return { status: response.status, body: data, retryAfterSeconds };
}

export class GitHubRequestError extends Error {
  constructor(readonly status: number) {
    super(
      status === 401 || status === 403 || status === 404
        ? 'GitHub repository or issue is unavailable. Check the selected repository and grant.'
        : status === 429 || status >= 500
          ? 'GitHub is busy or unavailable. Review a fresh request before retrying.'
          : 'GitHub could not confirm the requested operation.',
    );
    this.name = 'GitHubRequestError';
  }
}

export async function requestGitHub(host: GitHubHost, request: GitHubRequest, credential?: string) {
  for (let attempt = 0; ; attempt++) {
    let response: GitHubResponse;
    try {
      response = await host.transport(request, credential);
    } catch {
      throw new GitHubRequestError(503);
    }
    if (response.status >= 200 && response.status < 300) return response.body;
    const delay = response.retryAfterSeconds ?? 0.05 * (attempt + 1);
    const retryable =
      [429, 502, 503, 504].includes(response.status) ||
      (response.status === 403 && response.retryAfterSeconds !== undefined);
    if (request.method !== 'GET' || !retryable || attempt >= 2 || !(delay >= 0 && delay <= 2))
      throw new GitHubRequestError(response.status);
    await setTimeout(delay * 1000);
  }
}
