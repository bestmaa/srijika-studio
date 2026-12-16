"""Read the portable model, or map a sample wire row to Python identifiers."""

import json
import keyword
import re
import sys
from datetime import datetime


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def valid_scalar(kind, value):
    if kind == "integer":
        # Python treats bool as a subclass of int.
        return type(value) is int and -(2**31) <= value < 2**31
    if kind == "boolean":
        return type(value) is bool
    if not isinstance(value, str):
        return False
    if kind == "uuid":
        return bool(re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", value, re.I))
    if kind == "timestamp":
        try:
            parsed = datetime.strptime(value, "%Y-%m-%dT%H:%M:%S.%fZ")
        except ValueError:
            return False
        return parsed.isoformat(timespec="milliseconds") + "Z" == value
    return kind == "text"


def read_row(ir, resource, row):
    matches = [r for r in ir["resources"] if r["id"] == resource]
    if len(matches) != 1 or not isinstance(row, dict):
        raise ValueError(f"{resource}: expected one resource and an object row")
    fields = matches[0]["fields"]
    for name in row:
        if name not in fields:
            raise ValueError(f"{resource}.{name}: unknown field")
    result = {}
    for name, field in fields.items():
        path = f"{resource}.{name}"
        symbol = name + "_" if keyword.iskeyword(name) else name
        if not symbol.isidentifier() or (symbol != name and symbol in fields):
            raise ValueError(f"{path}: invalid or conflicting Python identifier")
        required = field.get("primary") or field.get("required")
        if name not in row:
            if required:
                raise ValueError(f"{path}: missing field")
            continue
        value = row[name]
        if value is None:
            if required:
                raise ValueError(f"{path}: unexpected null")
        elif not valid_scalar(field["type"], value):
            raise ValueError(f"{path}: invalid {field['type']}")
        result[symbol] = value
    return result


def main(args):
    if args and (len(args) != 2 or args[0] != "--row"):
        raise ValueError("usage: ir-reader.py [--row RESOURCE]")
    document = json.load(sys.stdin.buffer, object_pairs_hook=unique_keys)
    ir = document["ir"] if args else document
    if ir["kind"] != "srijika.backend" or type(ir["version"]) is not int or ir["version"] != 1:
        raise ValueError("unsupported backend IR kind or version")
    output = read_row(ir, args[1], document["row"]) if args else ir
    encoded = json.dumps(
        output, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    )
    sys.stdout.buffer.write(encoded.encode("utf-8"))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (KeyError, TypeError, ValueError) as error:
        sys.exit(str(error))
