import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { pythonRuntimeFiles } from '../src/backend/python-runtime.js';

const executable = process.env['SRIJIKA_TEST_PYTHON'];
const fixtures = fileURLToPath(
  new URL('../../../examples/go-prototype/fixtures/', import.meta.url),
);

it('ships only package-relative Python runtime files', () => {
  expect(Object.keys(pythonRuntimeFiles).sort()).toEqual([
    '_memory.py',
    '_query.py',
    '_scope.py',
    '_types.py',
    '_validation.py',
    'runtime.py',
  ]);
  for (const text of Object.values(pythonRuntimeFiles)) {
    expect(text).toMatch(/\n$/u);
    expect(text).not.toMatch(/\bAny\b|#\s*(?:type|pyright):/u);
  }
});

it.runIf(!!executable)(
  'runs direct Python calls with shared Orders fixtures, policy, queries and rollback',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'python-runtime-')));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const directory = join(root, 'srijika_service');
    await mkdir(directory);
    await Promise.all(
      Object.entries({ ...pythonRuntimeFiles, '__init__.py': '' }).map(([name, text]) =>
        writeFile(join(directory, name), text),
      ),
    );
    const { stdout } = await promisify(execFile)(
      executable === '1' ? 'python3' : executable!,
      ['-I', '-S', '-B', '-c', testService, root, fixtures],
      { cwd: root, timeout: 15000 },
    );
    expect(stdout.trim()).toBe('ok');
  },
  20000,
);

const testService = String.raw`import json
import sys
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from uuid import UUID

sys.path.insert(0, sys.argv[1])
from srijika_service.runtime import Call, Failure, Field, Memory, Reply, Request, Route, Row, Rows, Service

fixtures = Path(sys.argv[2])
examples = json.loads((fixtures / "success.json").read_text("utf-8"))
errors = json.loads((fixtures / "errors.json").read_text("utf-8"))
orders = "/api/orders"
item = orders + "/:id"
fields = {
    "id": Field("uuid", primary=True, filter=True, sort=True),
    "note": Field("text", required=True, writable=True, filter=True, sort=True),
    "paid": Field("boolean", writable=True, filter=True),
    "placed": Field("timestamp", writable=True),
    "amount": Field("integer", writable=True, filter=True, sort=True),
    "internal_note": Field("text", private=True, writable=True, filter=True, sort=True),
}
routes = [
    Route("GET", orders, "orders", "list", "reader", 200, fields),
    Route("GET", item, "orders", "read", "reader", 200, fields),
    Route("POST", orders, "orders", "create", "editor", 201, fields),
    Route("PATCH", item, "orders", "update", "editor", 200, fields),
    Route("DELETE", item, "orders", "delete", "editor", 204, fields),
    Route("POST", item + "/cancel", "orders", "cancel", "editor", 200, fields, "cancel",
          {"reason": Field("text", required=True), "refund": Field("integer")}),
    Route("POST", item + "/mark", "orders", "mark", "editor", 200, fields, "mark"),
]
held: list[Row] = []


def login(request: Request) -> str:
    return request.headers.get("authorization", "")


def allowed(policy: str, call: Call) -> bool:
    assert policy == call.policy
    call.input.clear()
    return call.principal == "editor" or policy == call.principal


def act(call: Call, row: Row) -> Row:
    assert "internal_note" in row
    assert call.resource == "orders" and call.id == row["id"] and call.method == "POST"
    if call.operation == "mark":
        assert call.input in ({}, {"nested": [True, 3, None]})
        return row
    assert call.path == item + "/cancel"
    reason = call.input["reason"]
    row["internal_note"] = "private"
    row["note"] = reason
    if reason == "conflict":
        raise Failure(409)
    if reason == "fault":
        raise RuntimeError("secret")
    if reason == "bad":
        row["paid"] = 1
    if reason == "missing":
        del row["internal_note"]
    if reason == "extra":
        row["secret"] = "hidden"
    if reason == "moved":
        row["id"] = "00000000-0000-0000-0000-000000000000"
    if "refund" in call.input:
        assert type(call.input["refund"]) is int
        row["amount"] = call.input["refund"]
    held.append(row)
    return row


storage = Memory()
service = Service(routes, login, allowed, act, storage)
headers = {"Authorization": "editor"}


def request(method: str, path: str = orders, body: object = None) -> Reply:
    return service.dispatch(Request(method, path, headers, body))


def failure(reply: Reply, kind: str) -> None:
    assert reply == Reply(**errors[kind]), reply


failure(service.dispatch(Request("GET", orders)), "forbidden")
failure(service.dispatch(Request("POST", orders, {"Authorization": "reader"}, {"note": "test"})), "forbidden")
failure(service.dispatch(Request("GET", orders, {"Authorization": "reader", "authorization": "editor"})), "invalid")
assert request("GET", "/absent") == Reply(404, {"error": "Unknown operation."})
for bad in errors["invalidWrites"]:
    assert request("POST", body=bad["input"]) == Reply(400, {"error": bad["honoError"]})
for bad in ([], "bad", {"note": "\ud800"}):
    failure(request("POST", body=bad), "invalid")
for field, bad in (("amount", True), ("placed", "2025-02-29T00:00:00Z"), ("placed", "2026-01-01")):
    assert request("POST", body={"note": "x", field: bad}) == Reply(400, {"error": f"Invalid value for {field}."})

keys = []
for example in examples:
    result = request("POST", body=example["input"])
    assert result.status == 201
    key = result.body["data"]["id"]
    assert UUID(key).version == 4
    keys.append(key)
    example["body"]["data"]["id"] = key
    assert result.body == example["body"]
    assert request("GET", orders + "/" + key.upper()) == Reply(200, result.body)

assert headers == {"Authorization": "editor"}
page = request("GET", orders + "?limit=2&offset=1&sort=amount")
assert page.body["page"] == {"limit": 2, "offset": 1, "hasMore": True}
assert page.body["data"][0]["amount"] == 2147483647
assert request("GET", orders + "?sort=-amount").body["data"][0]["amount"] is None
assert request("GET", orders + "?filter.paid=false&filter.amount=-2147483648").body["data"] == [examples[0]["body"]["data"]]
for suffix, error in (
    ("limit=101", "Invalid pagination."), ("offset=9007199254740992", "Invalid pagination."),
    ("sort=internal_note", "Unknown query field."), ("filter.internal_note=x", "Unknown query field."),
    ("limit=2&%6cimit=3", "Invalid query parameters."), ("filter.note=%xy", "Invalid query parameters."),
    ("filter.amount=1.5", "Invalid value for amount."), ("filter.paid=0", "Invalid value for paid."),
):
    assert request("GET", orders + "?" + suffix) == Reply(400, {"error": error})

path = orders + "/" + keys[0]
assert request("GET", orders + "/bad") == Reply(400, {"error": "Invalid value for id."})
failure(request("GET", path, {}), "invalid")
assert request("PATCH", path, {}) == Reply(400, {"error": "Provide at least one writable field."})
assert request("PATCH", path, {"note": None}) == Reply(400, {"error": "Invalid value for note."})
assert request("POST", path + "/cancel", {}) == Reply(400, {"error": "Required field: reason"})
assert request("POST", path + "/cancel", {"reason": "ok", "unknown": True}) == Reply(400, {"error": "Unknown field."})
assert request("POST", path + "/mark").status == 200
assert request("POST", path + "/mark", {"nested": [True, 3, None]}).status == 200
failure(request("POST", path + "/mark", {"x": float("inf")}), "invalid")

for reason in ("fault", "missing", "bad", "extra", "moved", "conflict"):
    before = request("GET", path)
    reply = request("POST", path + "/cancel", {"reason": reason})
    assert reply == (Reply(409, {"error": "Conflict."}) if reason == "conflict" else Reply(500, {"error": "Internal error."}))
    assert request("GET", path) == before

ok = request("POST", path + "/cancel", {"reason": "closed", "refund": 2.0})
assert ok.body["data"]["amount"] == 2 and "internal_note" not in ok.body["data"]
held[-1]["note"] = "escaped"
assert request("GET", path).body["data"]["note"] == "closed"
with storage.transaction("orders") as rows:
    assert rows[keys[0]]["internal_note"] == "private"
rows[keys[0]]["note"] = "escaped"
assert request("GET", path).body["data"]["note"] == "closed"
patch = request("PATCH", path, {"paid": None, "placed": "2026-01-01T00:15:30.1234567+05:30"})
assert patch.body["data"]["placed"] == "2025-12-31T18:45:30.123Z"
assert patch.body["data"]["paid"] is None
assert request("DELETE", path) == Reply(204, None)
failure(request("GET", path), "missing")


class Broken:
    @contextmanager
    def transaction(self, resource: str) -> Generator[Rows, None, None]:
        yield {keys[1]: {"id": keys[1], "note": "private"}}


broken = Service(routes, login, allowed, act, Broken())
assert broken.dispatch(Request("GET", orders, headers)) == Reply(500, {"error": "Internal error."})
class RejectCommit:
    @contextmanager
    def transaction(self, resource: str) -> Generator[Rows, None, None]:
        with storage.transaction(resource) as pending:
            yield pending
            raise RuntimeError("provider secret")


pending = Service(routes, login, allowed, act, RejectCommit())
before = request("GET")
assert pending.dispatch(Request("POST", orders, headers, {"note": "discarded"})) == Reply(500, {"error": "Internal error."})
assert request("GET") == before

for invalid in ("0000-01-01T00:00:00+00:30", "9999-12-31T23:20:00-01:00"):
    assert request("POST", body={"note": "date", "placed": invalid}) == Reply(400, {"error": "Invalid value for placed."})
year_zero = request("POST", body={"note": "date", "placed": "0000-02-29T03:40:00.99999Z"})
assert year_zero.body["data"]["placed"] == "0000-02-29T03:40:00.999Z"
print("ok")
`;
