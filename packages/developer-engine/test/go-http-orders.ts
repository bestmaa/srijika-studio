import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { goGenerator } from '../src/backend/go-generator.js';

const example = fileURLToPath(new URL('../../../examples/go-orders/', import.meta.url));
const access = 'src/shared/access';
const action = 'src/features/orders/operations/cancel';
const permission = `package access

import "srijika.local/service/model"

func permitted(call model.Call) bool {
    keys := map[string]string{
        "list": "GET /api/orders",
        "create": "POST /api/orders",
        "read": "GET /api/orders/:id",
        "update": "PATCH /api/orders/:id",
        "delete": "DELETE /api/orders/:id",
        "cancel": "POST /api/orders/:id/cancel",
    }
    key := call.Method + " " + call.Path
    record := call.Operation != "list" && call.Operation != "create"
    return call.Resource == "orders" && call.Policy == "staff" &&
        record == (call.ID != "") && keys[call.Operation] == key &&
        (call.Principal == "staff" || call.Principal == key)
}
`;
const credentials = `    if req.Headers["authorization"] == "Bearer read" {
        return "GET /api/orders/:id", nil
    }
    if req.Headers["authorization"] == "Bearer probe" && req.Headers["cookie"] == "theme=dark; probe=demo" {
        return "staff", nil
    }
`;
// Return a mutated row after cancellation to prove the transaction itself rejects it.
const pause = `package cancel

import (
    "context"
    "errors"
    "os"
    "time"
)

func pause(ctx context.Context, reason string) error {
    if reason != "timeout" && reason != "disconnect" {
        return nil
    }
    if err := os.WriteFile(reason+".started", nil, 0600); err != nil {
        return err
    }
    select {
    case <-ctx.Done():
        return os.WriteFile(reason+".observed", []byte(ctx.Err().Error()), 0600)
    case <-time.After(6 * time.Second):
        return errors.New("no cancellation")
    }
}
`;

export interface Data {
  data: { id: string; note: string; paid: boolean; amount: number | null; placed: string | null };
}
interface Orders {
  create(args: { input: { note: string; paid: boolean } }): Promise<Data>;
  read(args: { id: string }): Promise<Data>;
  list(args: { query: { 'filter.note'?: string } }): Promise<unknown>;
  update(args: { id: string; input: { paid: boolean } }): Promise<Data>;
  delete(args: { id: string }): Promise<void>;
  cancel(args: { id: string; input: { reason: string }; signal?: AbortSignal }): Promise<Data>;
}
interface Client {
  createClient(options: { baseUrl: string; headers: () => HeadersInit; fetch: typeof fetch }): {
    orders: Orders;
  };
}

export async function ordersProject(work: string) {
  const root = join(work, 'go-orders');
  await mkdir(root);
  await Promise.all([
    cp(join(example, 'src'), join(root, 'src'), { recursive: true }),
    ...['go.mod', 'srijika.bindings.json'].map((name) =>
      copyFile(join(example, name), join(root, name)),
    ),
  ]);
  const accessFile = join(root, access, 'access.go');
  const cancelFile = join(root, action, 'cancel.go');
  const [identify, cancel] = await Promise.all([
    readFile(accessFile, 'utf8'),
    readFile(cancelFile, 'utf8'),
  ]);
  const demo = 'if req.Headers["authorization"] == "Bearer demo"';
  const callback = 'return row, nil';
  expect(identify).toContain(demo);
  expect(cancel).toContain(callback);
  const hooks = new Map([
    [
      accessFile,
      identify
        .replace(demo, credentials + demo)
        .replace('call.Principal == "staff"', 'permitted(call)'),
    ],
    [
      cancelFile,
      cancel
        .replace('_ model.Call', 'call model.Call')
        .replace(
          callback,
          'if call.ID != row.F_id { return row, model.ErrInvalid }\n\treturn row, pause(ctx, input.F_reason)',
        ),
    ],
    [join(root, access, 'permission.go'), permission],
    [join(root, action, 'pause.go'), pause],
  ]);
  await Promise.all([...hooks].map(([file, text]) => writeFile(file, text)));
  const plan = await planBackendGeneration(root, goGenerator, 'go');
  await applyBackendGeneration(root, plan.planId, goGenerator, 'go');
  const { directory } = await exportBackend(root, undefined, { target: 'go' });
  const sdk = (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
  let origin = '',
    headers: HeadersInit = {};
  const baseUrl = 'https://orders.example';
  const { orders } = sdk.createClient({
    baseUrl,
    headers: () => headers,
    fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== baseUrl || !origin) throw new Error('Unexpected generated client URL.');
      return fetch(new Request(origin + url.pathname + url.search, request), {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
        redirect: 'error',
      });
    },
  });
  return {
    orders,
    connect(url: string) {
      origin = url;
      headers = {};
    },
    authorize(this: void, value: HeadersInit) {
      headers = value;
    },
    async unchanged() {
      await Promise.all(
        [...hooks].map(async ([file, text]) => expect(await readFile(file, 'utf8')).toBe(text)),
      );
      const result = await planBackendGeneration(root, goGenerator, 'go');
      expect(result.changes.every((item) => item.kind === 'unchanged')).toBe(true);
    },
  };
}

export type Project = Awaited<ReturnType<typeof ordersProject>>;
