import { isBuiltin } from 'node:module';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from '../project-filesystem.js';
import {
  productProfiles,
  productLineLimit,
  type ProductRules,
  type ProductProfile,
} from './profiles.js';

export const policyFile = 'srijika.rules.json';
const closed = { additionalProperties: false };
const limit = Type.Integer({ minimum: 1, maximum: 262144 });
const root = Type.String({ minLength: 1, maxLength: 240 });
const packages = Type.Array(Type.String({ minLength: 1, maxLength: 214 }), {
  maxItems: 64,
  uniqueItems: true,
});
const legacy = Type.Object({ version: Type.Literal(1), maxMeaningfulLines: limit }, closed);
export const productRuleSchema = Type.Object(
  {
    version: Type.Literal(2),
    profile: Type.Union(
      [...Object.keys(productProfiles), 'custom'].map((name) => Type.Literal(name)),
    ),
    enabled: Type.Optional(Type.Boolean()),
    ownersRoot: Type.Optional(root),
    sharedRoot: Type.Optional(root),
    maxMeaningfulLines: Type.Optional(limit),
    tests: Type.Optional(Type.Union([Type.Literal(false), Type.Object({ root }, closed)])),
    libraries: Type.Optional(
      Type.Object({ allow: Type.Optional(packages), deny: Type.Optional(packages) }, closed),
    ),
    backend: Type.Optional(Type.Object({ maxMeaningfulLines: limit }, closed)),
  },
  closed,
);

function invalid(message: string): never {
  throw new Error(policyFile + ' · ' + message);
}

function decode(source: string) {
  if (Buffer.byteLength(source) > 4096) invalid('Policy exceeds 4096 bytes.');
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    invalid('Expected valid JSON.');
  }
  // Compare decoded property names before accepting JSON.parse's last value.
  const keys: Set<string>[] = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/gu)) {
    if (token === '{') keys.push(new Set());
    else if (token === '}') keys.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const current = keys.at(-1)!;
      if (current.has(key)) invalid('Duplicate property. Set each field only once.');
      current.add(key);
    }
  }
  return value;
}

function roots(policy: ProductRules) {
  const entries = [policy.ownersRoot, policy.sharedRoot];
  if (policy.tests) entries.push(policy.tests.root);
  const seen: string[] = [];
  for (const path of entries) {
    const key = path.toLowerCase();
    if (
      key
        .split('/')
        .some(
          (segment) =>
            !/^[a-z0-9_][a-z0-9_.-]*$/u.test(segment) ||
            segment.endsWith('.') ||
            /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/u.test(segment) ||
            SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(segment),
        )
    )
      invalid('Use portable relative directories for ownersRoot, sharedRoot and tests.root.');
    if (
      seen.some(
        (other) => key === other || key.startsWith(other + '/') || other.startsWith(key + '/'),
      )
    )
      invalid('ownersRoot, sharedRoot and tests.root must not overlap.');
    seen.push(key);
  }
}

function libraries({ allow, deny }: ProductRules['libraries']) {
  for (const name of [...allow, ...deny])
    if (
      !/^(?:@[a-z0-9_][a-z0-9._-]*\/)?[a-z0-9_][a-z0-9._-]*$/iu.test(name) ||
      name.split('/').includes('node_modules') ||
      isBuiltin(name)
    )
      invalid('Use exact external package names in libraries.allow and libraries.deny.');
  if (allow.some((name) => deny.includes(name)))
    invalid('A library cannot be both allowed and denied.');
}

function parseRulesFile(source: string) {
  const value = decode(source);
  if (value && typeof value === 'object' && 'version' in value && value.version === 1) {
    if (Value.Check(legacy, value)) return value;
    invalid('Expected only version 1 and an integer maxMeaningfulLines from 1 to 262144.');
  }
  if (!Value.Check(productRuleSchema, value)) {
    const problem = Value.Errors(productRuleSchema, value).First();
    const path = problem?.path;
    const field =
      path && /^\/[a-zA-Z0-9_/.-]{1,96}$/u.test(path)
        ? path.slice(1).replaceAll('/', '.')
        : 'version or fields';
    invalid('Invalid ' + field + '. Use a version 1 backend limit or a version 2 product profile.');
  }
  const profile = value.profile as ProductProfile;
  const preset = profile === 'custom' ? undefined : productProfiles[profile];
  const ownersRoot = value.ownersRoot ?? preset?.ownersRoot;
  if (!ownersRoot) invalid('The custom profile requires ownersRoot.');
  const policy: ProductRules = {
    version: 2,
    profile,
    enabled: value.enabled ?? true,
    ownersRoot,
    sharedRoot: value.sharedRoot ?? 'src/shared',
    maxMeaningfulLines: value.maxMeaningfulLines ?? productLineLimit,
    tests: value.tests ?? { root: 'tests' },
    libraries: { allow: value.libraries?.allow ?? [], deny: value.libraries?.deny ?? [] },
    ...(value.backend && { backend: value.backend }),
  };
  roots(policy);
  libraries(policy.libraries);
  return policy;
}

export function parseProductRules(source: string): ProductRules | null {
  const rules = parseRulesFile(source);
  return rules.version === 1 ? null : rules;
}

export async function readRulesFile(
  fs: SrijikaProjectFileSystem,
  observe?: (file: string, source: string) => void,
) {
  if (!(await fs.isRegularFile(policyFile))) return;
  if ((await fs.inspectRegularFile(policyFile)).nlink !== 1)
    invalid('Use a project-local policy without hard links.');
  const { source } = await fs.readText(policyFile, 4096);
  observe?.(policyFile, source);
  return parseRulesFile(source);
}

export async function loadProductRules(root: string): Promise<ProductRules | null> {
  const rules = await readRulesFile(await SrijikaProjectFileSystem.open(root));
  return rules?.version === 2 ? rules : null;
}
