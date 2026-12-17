import type { BackendIR } from './ir.js';
import type { GatewayModes, GeneratedBackendFile } from './generation-model.js';

export function permitsGateway(ir: BackendIR, action: string) {
  return Object.values(ir.gateways).some((g) => g.operations.includes(action));
}

// The portable contract excludes deployment details. Only the selected transport enters the host.
export function gatewayFileFor(ir: BackendIR, modes?: GatewayModes): GeneratedBackendFile[] {
  if (!ir.requirements.gateways.length) return [];
  const gateways = Object.fromEntries(
    ir.requirements.gateways.map((id) => {
      const mode = modes?.[id];
      if (mode !== 'native' && mode !== 'http')
        throw new Error('Missing transport for gateway ' + id + '.');
      return [id, { mode, ...ir.gateways[id] }];
    }),
  );
  return [
    {
      path: 'gateways.json',
      content: JSON.stringify({ version: 1, gateways }) + '\n',
      sources: ir.requirements.gateways.map((id) => 'gateway/' + id),
    },
  ];
}

export const rustGatewayHooks = [
  '#[derive(Clone)]',
  'pub struct Hooks(srijika_gateways::Client);',
  'impl Hooks {',
  '    pub fn open(root: &std::path::Path, bindings: std::collections::BTreeMap<String, srijika_gateways::Binding>) -> std::result::Result<Self, srijika_gateways::Error> {',
  '        srijika_gateways::Client::new(root, include_str!("gateways.json"), bindings).map(Self)',
  '    }',
  '    pub async fn close(&self) { self.0.close().await; }',
  '}',
];
