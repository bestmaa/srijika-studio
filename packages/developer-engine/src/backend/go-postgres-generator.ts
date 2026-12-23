import type { BindingPlan } from './binding-plan.js';
import type { BackendGenerator } from './generation-model.js';
import { importsFor } from './go-bindings.js';
import { goContract } from './go-host.js';
import { actionType, goModels } from './go-models.js';
import { goModule } from './go-module.js';
import { gatewayFileFor, permitsGateway } from './native-gateway.js';
import { goGateway } from './go-gateway.js';
import { postgresService } from './go-postgres-service.js';
import { goRequest } from './go-request.js';
import type { BackendIR } from './ir.js';

const quote = (s: string) => JSON.stringify(s);

function renderHooks(module: string, ir: BackendIR, bindings: BindingPlan) {
  const { packages, hook } = importsFor(module, bindings, true);
  const auth = hook('providers', 'authenticate');
  const policies = ir.requirements.policies.map(
    (policy) => '\th.Policies[' + quote(policy) + '] = ' + hook('policies', policy),
  );
  const actions: string[] = [];
  const imports = new Map<string, string>([
    ['github.com/bestmaa/srijika-studio/packages/go-operations', 'operations'],
  ]);
  const usesGateways = ir.requirements.gateways.length > 0;
  if (usesGateways) imports.set('github.com/bestmaa/srijika-studio/packages/go-gateways', '');
  for (const r of ir.resources) {
    for (const [name, op] of Object.entries(r.operations)) {
      if (!op.action) continue;
      imports.set('srijika.local/service/model', '');
      if (!op.input) imports.set('encoding/json', '');
      const input = op.input ? 'model.' + actionType(r.id, name) : 'json.RawMessage';
      const bound = permitsGateway(ir, op.action);
      actions.push(
        '\th.Actions[' +
          quote(op.action) +
          (bound ? '] = bindGateway[model.Row_' : '] = operations.Bind[model.Row_') +
          r.id +
          ', ' +
          input +
          '](' +
          (bound ? 'client, ' + quote(op.action) + ', ' : '') +
          hook('actions', op.action) +
          ')',
      );
    }
  }
  const lines = [...packages, ...imports].sort(([a], [b]) => (a < b ? -1 : 1));
  return [
    'package service',
    '',
    'import (',
    ...lines.map(([path, alias]) => '\t' + (alias ? alias + ' ' : '') + quote(path)),
    ')',
    '',
    usesGateways
      ? 'func bindings(client *gateways.Client) operations.Hooks {'
      : 'func Bindings() operations.Hooks {',
    '\th := operations.Hooks{Authenticate: ' + auth + '}',
    '\th.Policies = make(map[string]operations.Policy)',
    ...policies,
    '\th.Actions = make(map[string]operations.Action)',
    ...actions,
    '\treturn h',
    '}',
    '',
  ].join('\n');
}

function routes(ir: BackendIR, bindings: BindingPlan) {
  const list = ir.resources.flatMap(({ id, fields, operations }) =>
    Object.entries(operations).flatMap(([operation, op]) => {
      const aliases = bindings.routes.flatMap((r) =>
        r.access === 'managed' && !r.canonical && r.operation === id + '.' + operation
          ? [r.path]
          : [],
      );
      return [op.path, ...aliases].map((path) => ({
        resource: id,
        operation,
        fields,
        ...op,
        canonical: op.path,
        path,
        ...(path.endsWith('/') && { preserveTrailingSlash: true }),
      }));
    }),
  );
  if (!list.length) throw new Error('Enable at least one Go service operation.');
  return JSON.stringify(list, null, 2) + '\n';
}

export const goPostgresGenerator: BackendGenerator = {
  id: 'go-postgres',
  target: 'go',
  version: 1,
  source: 'go-module',
  capabilities: ['policies', 'actions', 'transactions', 'record-locks', 'gateways'],
  render(ir, bindings, source, modes) {
    if (!source) throw new Error('Inspect the Go module with planBackendGeneration first.');
    const ids = ir.resources.map((r) => r.id);
    const declarations = ir.resources.flatMap((r) =>
      Object.keys(r.fields).map((k) => r.id + '/field/' + k),
    );
    const operations = ir.resources.flatMap((r) =>
      Object.keys(r.operations).map((k) => r.id + '/operation/' + k),
    );
    const sources = [...ids, ...declarations, ...operations];
    const contracts = gatewayFileFor(ir, modes);
    const gatewaySources = contracts.flatMap((c) => c.sources);
    return [
      { path: 'go.mod', content: goModule(source), sources: ids },
      { path: 'model/contract.go', content: goContract, sources: ids },
      { path: 'model/request.go', content: goRequest, sources: ids },
      { path: 'model/models.go', content: goModels(ir), sources },
      { path: 'routes.json', content: routes(ir, bindings), sources },
      {
        path: 'bindings.go',
        content: renderHooks(source.path, ir, bindings),
        sources: [...operations, ...gatewaySources],
      },
      { path: 'service.go', content: postgresService(contracts.length > 0), sources: ids },
      ...contracts,
      ...(contracts.length
        ? [{ path: 'gateways.go', content: goGateway, sources: gatewaySources }]
        : []),
    ];
  },
};
