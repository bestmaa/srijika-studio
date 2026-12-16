import type { BackendModel } from './model.js';
import type { RuntimeBindings } from './runtime-bindings.js';

function resolveNames<T>(
  group: string,
  names: Record<string, { symbol: string }>,
  callbacks?: Record<string, T>,
) {
  const resolved = Object.create(null) as Record<string, T>;
  for (const [id, entry] of Object.entries(names)) {
    if (
      !callbacks ||
      !Object.hasOwn(callbacks, entry.symbol) ||
      typeof callbacks[entry.symbol] !== 'function'
    )
      throw new Error('Missing ' + group + ' implementation: ' + entry.symbol);
    resolved[id] = callbacks[entry.symbol]!;
  }
  return resolved;
}

export function resolveRuntimeBindings(
  model: BackendModel,
  bindings: RuntimeBindings,
): RuntimeBindings {
  const plan = model.bindings;
  if (!plan?.registration) return bindings;
  if (plan.target !== 'typescript') throw new Error('Native bindings require a matching runtime.');
  const { actions, policies, providers } = plan.registration;
  const available = { ...bindings.providers, authenticate: bindings.authenticate };
  const identity = resolveNames('provider', providers, available);
  if (!identity['authenticate']) throw new Error('Missing authentication provider.');
  return {
    ...bindings,
    authenticate: identity['authenticate'],
    policies: resolveNames('policy', policies, bindings.policies),
    actions: resolveNames('action', actions, bindings.actions),
  };
}
