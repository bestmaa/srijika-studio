import { isAbsolute, resolve } from 'node:path';

import { SrijikaProjectFileSystem, type ReactMigrationSession } from '@srijika/developer-engine';

export interface SrijikaMigrationConnectorStatus {
  scope?: 'target' | 'workspace';
  paths: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSrijikaServer([name, server]: [string, unknown]): boolean {
  if (!isRecord(server)) return false;
  const { command, url, args = [], disabled, enabled } = server;
  if (disabled === true || enabled === false) return false;
  const named = /^srijika(?:[-_.]|$)/iu.test(name);
  if (typeof url === 'string') {
    return named && URL.canParse(url) && /^https?:\/\//iu.test(url);
  }
  if (typeof command !== 'string' || !command.trim()) return false;
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) return false;
  return (
    named ||
    /(?:^|[\\/])srijika-mcp(?:\.cmd|\.exe)?$/iu.test(command) ||
    args.some((arg: string) => /^@srijika\/mcp-server(?:@.+)?$/u.test(arg))
  );
}

export async function inspectMcpConfiguration(
  root: string,
  scope: 'target' | 'workspace',
): Promise<SrijikaMigrationConnectorStatus> {
  if (!isAbsolute(root)) return { paths: [] };
  const files = await SrijikaProjectFileSystem.open(root).catch(() => undefined);
  const paths: string[] = [];
  if (!files) return { scope, paths };
  for (const [path, key] of [
    ['.vscode/mcp.json', 'servers'],
    ['.mcp.json', 'mcpServers'],
  ] as const) {
    try {
      const { source } = await files.readText(path, 256 * 1024);
      const config: unknown = JSON.parse(source);
      const servers = isRecord(config) && config[key];
      if (isRecord(servers) && Object.entries(servers).some(isSrijikaServer)) paths.push(path);
    } catch {
      // A missing, malformed or unsafe file cannot establish local configuration.
    }
  }
  return { scope, paths };
}

function quoted(value: string): string {
  return JSON.stringify(value).replace(
    /[\u0085\u2028\u2029]/gu,
    (separator) => '\\u' + separator.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

export function migrationHandoff(target: string, current?: ReactMigrationSession): string {
  if (!isAbsolute(target)) throw new Error('Select an absolute Srijika target.');
  const session = current && resolve(current.targetRoot) === resolve(target) ? current : undefined;
  const nextSlice = session?.plan.slices.find(
    ({ id }) => !session.appliedSlices.some((applied) => applied.id === id && applied.verified),
  );
  return [
    `Continue the Srijika Studio React migration at ${quoted(target)}.`,
    session
      ? `The last recorded phase was ${quoted(session.phase)}.`
      : 'Check the target for a saved session before starting.',
    nextSlice
      ? `The next unverified slice is ${quoted(nextSlice.id)} (${quoted(nextSlice.title)}).`
      : 'Read the saved status to find the next required check.',
    'Keep the source unchanged. Follow the saved plan with the Srijika CLI or migration tools in your MCP client.',
    'Review one slice at a time. Apply its unchanged review token and verify the result before continuing.',
    'Use only the planned target paths. Do not copy the old runtime or bypass blockers. Confirm completion only after Srijika checks and browser parity tests pass.',
  ].join('\n');
}
