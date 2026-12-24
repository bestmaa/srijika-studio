import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseArgs } from 'node:util';
import * as z from 'zod/v4';

const defaults = ['backend', 'code', 'migration', 'studio'] as const;
const groups = [...defaults, 'queries', 'providers'] as const;
const profiles = ['full', 'context', 'discover', ...groups] as const;
type Group = (typeof groups)[number];
export interface ProfileOptions {
  profile?: (typeof profiles)[number];
  groups?: readonly Group[];
}

function selection(profile: unknown, allowed: unknown) {
  const choice = z.enum(profiles).default('full').safeParse(profile);
  if (!choice.success) throw new Error('Choose --profile ' + profiles.join(', ') + '.');
  if (choice.data !== 'discover') {
    if (allowed !== undefined) throw new Error('--groups requires --profile discover.');
    return { profile: choice.data, groups: [] as Group[] };
  }

  const list = z.array(z.enum(groups)).min(1).max(groups.length).safeParse(allowed);
  if (!list.success || new Set(list.data).size !== list.data.length)
    throw new Error('Choose one or more distinct groups with --groups ' + groups.join(',') + '.');
  return { profile: choice.data, groups: list.data };
}

export function serverArguments(args: string[]) {
  const argument = { type: 'string', multiple: true } as const;
  const { values } = parseArgs({
    args,
    options: {
      'provider-approval': argument,
      'provider-work': { type: 'boolean' },
      'query-decisions': { type: 'boolean' },
      'query-goals': { type: 'boolean' },
      'query-usage': { type: 'boolean' },
      project: argument,
      profile: argument,
      groups: argument,
      stdio: { type: 'boolean' },
    },
  });
  for (const key of ['project', 'profile', 'groups'] as const) {
    const valuesForKey = values[key];
    if (valuesForKey && (valuesForKey.length !== 1 || !valuesForKey[0]?.trim()))
      throw new Error('Supply --' + key + ' once with a nonempty value.');
  }
  const projectRoot = values.project?.[0] ?? process.env['SRIJIKA_PROJECT_ROOT'];
  const { profile, groups } = selection(values.profile?.[0], values.groups?.[0]?.split(','));
  if (
    (values['query-goals'] || values['query-decisions'] || values['query-usage']) &&
    profile !== 'queries' &&
    !groups.includes('queries')
  )
    throw new Error('Enable the queries profile or discovery group before permitting local state.');
  const approvals = values['provider-approval'];
  if (approvals || values['provider-work']) {
    if (
      (profile !== 'providers' && !groups.includes('providers')) ||
      approvals?.length !== 1 ||
      !/^[a-f0-9]{64}$/.test(approvals[0]!)
    )
      throw new Error('Enable providers and approve one exact local plan.');
  }
  return {
    ...(approvals?.[0] && { providerApproval: approvals[0] }),
    ...(values['provider-work'] && { providerWork: true }),
    ...(values['query-decisions'] && { queryDecisions: true }),
    ...(values['query-goals'] && { queryGoals: true }),
    ...(values['query-usage'] && { queryUsage: true }),
    ...(projectRoot ? { projectRoot } : {}),
    profile,
    ...(profile === 'discover' ? { groups } : {}),
  };
}

export function registerProfile(
  server: McpServer,
  options: ProfileOptions,
  register: Record<Group, () => boolean | void>,
) {
  const choice = selection(options.profile, options.groups);
  if (choice.profile === 'full') {
    for (const group of defaults) register[group]();
    return;
  }
  if (choice.profile === 'context') return;
  if (choice.profile !== 'discover') {
    register[choice.profile]();
    return;
  }

  const loaded = new Set<Group>();
  server.registerTool(
    'srijika_load_tools',
    {
      description:
        'Enable one permitted tool group for this session. Refresh tools/list after loading.',
      inputSchema: z.strictObject({ group: z.enum(choice.groups) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ group }) => {
      if (!loaded.has(group) && register[group]() === false) {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'Group unavailable. Check the project marker and reconnect.' },
          ],
        };
      }
      loaded.add(group);
      return { content: [{ type: 'text', text: group + ' enabled. Refresh tools/list.' }] };
    },
  );
}
