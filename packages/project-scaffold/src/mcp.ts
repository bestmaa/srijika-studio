export type ProjectMcpProfile = 'discover' | 'context' | 'full';

export function projectMcpProfile(value: unknown = 'discover'): ProjectMcpProfile {
  if (value === 'discover' || value === 'context' || value === 'full') return value;
  throw new TypeError('Choose --mcp-profile discover, context or full.');
}

export function projectMcpArguments(
  root: string,
  profile?: ProjectMcpProfile,
  groups: 'code' | 'backend,code' = 'code',
): string[] {
  const choice = projectMcpProfile(profile);
  return [
    '-y',
    '@srijika/mcp-server@0.21.0',
    '--project',
    root,
    '--profile',
    choice,
    ...(choice === 'discover' ? ['--groups', groups] : []),
  ];
}
