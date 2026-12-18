import { encode, hash, type BackendGenerator } from './generation-model.js';
import { openApi, publicContract } from './public-contract.js';
import { pythonContracts } from './python-contracts.js';
import { pythonModel } from './python-model.js';
import { pythonBindings } from './python-bindings.js';
import { pythonAdapterFiles } from './python-adapter.js';
import { pythonAsgiFiles } from './python-asgi.js';
import { pythonWsgi } from './python-wsgi.js';
import { pythonPostgresFiles } from './python-postgres.js';
import { pythonSqliteFiles } from './python-sqlite.js';
import { gatewayFileFor } from './native-gateway.js';
import { pythonGatewayFiles } from './python-gateway.js';
import { pythonIdentityFiles } from './python-identity.js';
import { pythonRolesFiles } from './python-roles.js';
import { pythonRuntimeFiles } from './python-runtime.js';

const metadata = `[build-system]
requires = ["setuptools>=68", "wheel"]
build-backend = "setuptools.build_meta"

[project]
name = "srijika-service"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = []

[tool.setuptools]
packages = ["srijika_service"]

[tool.setuptools.package-data]
srijika_service = ["py.typed"]
`;

const init = (digest: string, gatewayDigest: string) => `from .model import ROUTES
from .gateway import GatewayClient
from .runtime import (
    Call, Failure, Field, Memory, Reply, Repository, Request, Route, Row, Rows, Service,
)

OPENAPI_SHA256 = ${JSON.stringify(digest)}

__all__ = [
    "Call", "Failure", "Field", "Memory", "Reply", "Repository", "Request", "Route",
    "Row", "Rows", "Service", "ROUTES", "OPENAPI_SHA256", "create_service",
]


def create_service(
    repository: Repository | None = None, *, gateways: GatewayClient | None = None,
) -> Service:
    from .bindings import allowed, apply_action, authenticate

    if (gateways.digest if gateways else "") != ${JSON.stringify(gatewayDigest)}:
        raise ValueError("Supply the reviewed gateway contracts for this release.")
    return Service(ROUTES, authenticate, allowed, apply_action, repository, gateways=gateways)
`;

export const pythonGenerator: BackendGenerator = {
  id: 'python',
  target: 'python',
  version: 1,
  capabilities: ['policies', 'transactions', 'record-locks', 'actions', 'gateways'],
  includeOpenApiDigest: true,
  render(ir, bindings, _source, modes, digest) {
    const gateways = gatewayFileFor(ir, modes);
    const sources = ir.resources.map((r) => r.id);
    const references = ir.resources.flatMap((r) => [
      r.id,
      ...Object.keys(r.fields).map((k) => r.id + '/field/' + k),
      ...Object.keys(r.operations).map((k) => r.id + '/operation/' + k),
    ]);
    const files = {
      ...pythonRuntimeFiles,
      ...pythonGatewayFiles,
      ...pythonAdapterFiles,
      ...pythonAsgiFiles,
      'wsgi.py': pythonWsgi,
      ...pythonPostgresFiles,
      ...pythonSqliteFiles,
      ...pythonIdentityFiles,
      ...pythonRolesFiles,
      '__init__.py': init(
        digest ?? hash(encode(openApi(publicContract(ir)))),
        gateways[0] ? hash(gateways[0].content) : '',
      ),
      'contracts.py': pythonContracts(ir),
      'model.py': pythonModel(ir),
      'bindings.py': pythonBindings(ir, bindings),
      'py.typed': '',
    };
    return [
      ...gateways,
      { path: 'pyproject.toml', content: metadata, sources },
      ...Object.entries(files).map(([name, content]) => ({
        path: 'srijika_service/' + name,
        content,
        sources: ['contracts.py', 'model.py', 'bindings.py'].includes(name) ? references : sources,
      })),
    ];
  },
};
