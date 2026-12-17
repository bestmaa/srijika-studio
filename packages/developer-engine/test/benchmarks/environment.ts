import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { Client } from 'pg';

export async function command(cmd: string, ...args: string[]) {
  return (await promisify(execFile)(cmd, args, { timeout: 10000 })).stdout.trim();
}

export async function affinity() {
  const status = await readFile('/proc/self/status', 'utf8');
  const allowed = /^Cpus_allowed_list:\s+([\d,-]+)$/mu.exec(status)?.[1];
  const ids = allowed?.split(',').flatMap((pair) => {
    const [first = 0, last = first] = pair.split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => i + first);
  });
  if (!ids || ids.length < 2) throw new Error('Two Linux CPUs are required.');
  return ids.slice(-2).join(',');
}

export async function postgresSettings(client: Client) {
  const { rows: settings } = await client.query<{
    name: string;
    setting: string;
    unit: string | null;
  }>(
    "SELECT name,setting,unit FROM pg_settings WHERE name IN ('server_version','fsync','synchronous_commit','full_page_writes','max_connections','shared_buffers','work_mem','wal_level','track_activities') ORDER BY name",
  );
  return settings;
}
