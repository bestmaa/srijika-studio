# Declare a resource in Python

A project can own a resource in Python without importing a web framework, a model library or an ORM. The compiler reads a single raw string containing the same fields, operations and policy names as a [TypeScript declaration](BACKEND_COMPILER.md). It never starts Python, imports your modules or evaluates expressions.

## Define a resource

Save the following in `src/features/orders/orders.resource.py` under the API root.

```python
RESOURCE = r'''{
  "id": "orders",
  "fields": {
    "id": {"type": "uuid", "primary": true},
    "note": {"type": "text", "writable": true, "required": true},
    "amount": {"type": "integer", "writable": true},
    "internal_note": {"type": "text", "private": true}
  },
  "operations": {
    "read": {"policy": "staff"},
    "create": {"policy": "staff"}
  }
}'''
```

With a `staff` policy registered, `POST /api/orders` requires a non-null `note`. The caller may omit `amount`, send `null` or send an integer from −2,147,483,648 through 2,147,483,647. `GET /api/orders/:id` uses the same policy. The public client excludes `internal_note`.

- Match the directory, filename and `id`. Keep the unindented `RESOURCE = r'''` on one line. Use UTF-8 and LF or CRLF. Count both the assignment and the closing delimiter toward the 28 nonblank lines.
- Use strict JSON inside the string. Write `true` and `false` in lowercase. Keep declarations free of imports, comments, extra assignments, interpolation, calls and trailing commas. Duplicate JSON names and the keys `constructor`, `prototype` and `__proto__` are rejected.
- Wire names stay unchanged. A field called `class` remains `"class"` in requests, even though it is a Python keyword. Add `"references": "customers.id"` to a UUID field to reference a matching primary or unique key. The other resource can be declared in a different language.
- Edit the Python file directly. Diagnostics use the original file, one-based lines and columns and half-open UTF-16 offsets. The automated declaration editor handles TypeScript files only.

## Replace an existing declaration

The declaration language and implementation target are separate choices. To verify an existing API, use the same [bindings](BACKEND_BINDINGS.md) before and after conversion. For a Python target, keep `targets.python` in `srijika.bindings.json` and use `--target python`. That selection validates the provider, policy and action references. It does not launch a server.

Try a conversion in a temporary copy of [Rust Orders](../examples/rust-orders/README.md). Its [equivalent Python file](../tests/fixtures/backend/python-resource/src/features/orders/orders.resource.py) includes the original cancellation action and all five built-in operations. The example deliberately keeps the existing Rust implementation. Use Bash in a checkout with the [development dependencies](DEVELOPMENT.md) installed. Node.js runs the CLI during compilation. No database is needed.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/rust-orders/src examples/rust-orders/srijika.bindings.json "$api/"
snapshot() {
  node "$cli" backend ir "$api" --target rust > "$work/$1.ir"
  node "$cli" backend bindings "$api" --target rust --json > "$work/$1.routes"
  node "$cli" backend export "$api" --target rust --react --json > "$work/$1.client"
  node "$cli" backend migrate plan "$api" --target rust --dry-run > "$work/$1.plan"
}
snapshot before
base=src/features/orders/orders.resource
mv "$api/$base.ts" "$work/original.ts"
cp "tests/fixtures/backend/python-resource/$base.py" "$api/$base.py"
snapshot after
for part in ir routes client plan
do
  cmp "$work/before.$part" "$work/after.$part"
done
node "$cli" backend ir "$api" --target rust --locations
node "$cli" backend check "$api" --target python --architecture-only
```

Each comparison should succeed silently. The location report now names `orders.resource.py`. The [Python architecture check](BACKEND_PYTHON_ARCHITECTURE.md) verifies ownership and the line budget separately. The initial migration preview stays identical. Changing only the declaration format requires no database migration.

In your project, keep a backup outside `src` and replace the original file in one change. Expand any imported field groups into literal fields. Keep the original TypeScript declaration if that would exceed the line budget. Keep your existing migration directory. If any comparison changes unexpectedly, move the Python declaration out of `src` and restore the original before investigating. Never keep two active declarations for one resource.
