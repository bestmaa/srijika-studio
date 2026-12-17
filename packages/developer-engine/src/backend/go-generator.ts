import { goBindings } from './go-bindings.js';
import { goContract, goHost } from './go-host.js';
import { goInvoke } from './go-invoke.js';
import { goModels } from './go-models.js';
import { goModule } from './go-module.js';
import { goRequest } from './go-request.js';
import { goRuntimeFiles } from './go-runtime.js';
import type { BackendGenerator } from './generation-model.js';

export const goGenerator: BackendGenerator = {
  id: 'go',
  target: 'go',
  version: 1,
  source: 'go-module',
  capabilities: ['policies', 'transactions', 'record-locks', 'actions'],
  render(ir, bindings, source) {
    if (!source) throw new Error('Inspect the Go module with planBackendGeneration first.');
    const sources = ir.resources.map((r) => r.id);
    const fields = ir.resources.flatMap((r) =>
      Object.keys(r.fields).map((key) => r.id + '/field/' + key),
    );
    const operations = ir.resources.flatMap((r) =>
      Object.keys(r.operations).map((key) => r.id + '/operation/' + key),
    );
    const content = goBindings(source.path, ir, bindings);
    return [
      { path: 'go.mod', content: goModule(source), sources },
      { path: 'model/contract.go', content: goContract, sources },
      { path: 'model/request.go', content: goRequest, sources },
      { path: 'model/models.go', content: goModels(ir), sources: [...fields, ...operations] },
      { path: 'bindings.go', content, sources: [...sources, ...operations, ...fields] },
      { path: 'invoke.go', content: goInvoke, sources: operations },
      { path: 'cmd/srijika-service/main.go', content: goHost, sources },
      ...Object.entries(goRuntimeFiles).map(([path, content]) => ({ path, content, sources })),
    ];
  },
};
