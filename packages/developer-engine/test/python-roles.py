"""Run the same managed operations directly and through a synchronous web host."""

from dataclasses import replace
from io import BytesIO
import json
from pathlib import Path
import secrets
import sys

sys.path[:0] = sys.argv[1:3]

from srijika_service import Request, ROUTES, Service
from srijika_service.identity import with_identity
from srijika_service.roles import Roles
from srijika_service.runtime import Scope
from srijika_service.sqlite import open_local
from srijika_service.wsgi import wsgi

origin = "http://127.0.0.1:4400"
auth = "/api/_modules/auth/"
roles = "/api/_modules/roles/"
admin = "/api/_admin/"
password = secrets.token_urlsafe(24)
root = Path.cwd()
orders = "/api/orders"


def policy(_, call):
    if call.principal == "owner":
        return True
    if call.principal == "reader":
        return Scope(where={"note": "public"}, readable=("id", "note"))
    return False


def send(host, path, body=None, who="", expected=200):
    method = "GET" if body is None else "POST"
    headers = {"content-type": "application/json", "origin": origin, "cookie": who}
    if isinstance(host, Service):
        result = host.dispatch(Request(method, path, headers, body))
        status, data, cookie = result.status, result.body, getattr(result, "cookie", "")
    else:
        payload = json.dumps(body).encode() if body is not None else b""
        page, _, query = path.partition("?")
        env = {
            "PATH_INFO": page, "SCRIPT_NAME": "", "QUERY_STRING": query, "REQUEST_METHOD": method,
            "CONTENT_TYPE": "application/json", "HTTP_ORIGIN": origin, "HTTP_COOKIE": who,
            "CONTENT_LENGTH": str(len(payload)), "wsgi.input": BytesIO(payload),
        }
        response = []
        raw = b"".join(host(env, lambda s, h: response.append((s, dict(h)))))
        status = int(response[0][0][:3])
        data = json.loads(raw)
        cookie = next((v for k, v in response[0][1].items() if k.lower() == "set-cookie"), "")
    assert status == expected, (method, path, expected, status)
    return cookie.partition(";")[0] if path == auth + "sign-in" else data


def check(direct, web):
    def create(path, body, expected=200):
        return send(web, path, body, owner, expected)

    send(web, auth + "status")
    proof = (root / ".srijika/owner-setup.txt").read_text().strip()
    login = {"username": "owner", "password": password}
    send(direct, auth + "bootstrap", {**login, "setup": proof})
    owner = send(web, auth + "sign-in", login)
    for flag in ("owner", "active"):
        create(auth + flag, {"username": "owner", flag: False}, 409)
    new = {"username": "reader", "password": password}
    create(auth + "create", new)
    create(auth + "create", new, 409)
    member = send(direct, auth + "sign-in", new)
    assert owner and member and owner != member
    assert len(send(web, auth + "list", who=owner)["data"]) == 2
    send(web, auth + "list", who=member, expected=403)
    first = create(orders, {"note": "public", "amount": 100}, 201)["data"]
    other = create(orders, {"note": "private"}, 201)["data"]
    item = orders + "/" + first["id"]
    secret = orders + "/" + other["id"]
    send(direct, orders, who=member, expected=403)
    name = "Order readers"
    grants = ["GET /api/orders"]

    def save(codes):
        create(roles + "role", {"name": name, "permissions": codes})

    save(grants)
    create(roles + "role", {"name": name, "permissions": ["owner"]}, 400)
    create(roles + "department", {"name": "dining"})
    assignment = {"username": "reader", "department": "dining", "roles": [name]}
    create(roles + "assign", assignment)
    send(web, orders, who=member, expected=403)
    assignment["department"] = "global"
    create(roles + "assign", assignment)
    create(roles + "assign", {**assignment, "roles": ["missing"]}, 400)
    for host in (web, direct):
        assert send(host, orders, who=member)["data"] == [{"id": first["id"], "note": "public"}]
        send(host, item, who=member, expected=403)
        send(host, admin + "capabilities", who=member, expected=403)
        send(host, admin + "graph", who=member, expected=403)
        send(host, item + "/cancel", {"reason": "late"}, member, 403)
        send(host, roles + "role", {"name": name, "permissions": []}, member, 403)
    grants += ["GET /api/orders/:id", "admin.access"]
    save(grants)
    send(web, secret, who=member, expected=404)
    assert "amount" not in send(web, item, who=member)["data"]
    view = send(web, admin + "capabilities", who=member)
    assert not view["canManage"] and not view["canExplore"]
    assert set(view["resources"]["orders"]["operations"]) == {"list", "read"}
    assert "amount" not in json.dumps(view)
    describe = admin + "capabilities?resource=orders&id="
    assert "read" not in send(direct, describe + other["id"], who=member)["resources"]["orders"]["operations"]
    assert "read" in send(web, describe + first["id"], who=member)["resources"]["orders"]["operations"]
    send(web, admin + "graph", who=member, expected=403)
    save(grants + ["admin.graph", "POST /api/orders/:id/cancel"])
    for host in (web, direct):
        graph = send(host, admin + "graph", who=member)
        nodes = {node["id"] for node in graph["nodes"]}
        assert "orders/client/read" in nodes and "orders/operation/create" not in nodes
        assert "orders/field/internal_note" not in nodes and "orders/field/amount" not in nodes
        assert "screen/admin/orders" in nodes and "screen/private/orders" not in nodes
        send(host, item + "/cancel", {"reason": "late"}, member)
    special = "/api/desk/" + first["id"] + "/void"
    canonical = "POST /api/orders/:id/cancel"
    alias_code = "POST /api/desk/:id/void"
    for codes, requested, original in (
        ([canonical], 403, 200), ([alias_code], 403, 403),
        ([canonical, alias_code], 200, 200), ([alias_code], 403, 403),
    ):
        save(codes)
        for host in (direct, web):
            send(host, special, {"reason": "late"}, member, requested)
            send(host, item + "/cancel", {"reason": "late"}, member, original)
    assert send(direct, roles + "matrix", who=member)["data"]
    save([])
    send(web, orders, who=member, expected=403)
    send(direct, admin + "graph", who=member, expected=403)
    save(grants)
    create(auth + "active", {"username": "reader", "active": False})
    send(web, orders, who=member, expected=403)
    send(direct, auth + "me", who=member, expected=401)
    audit = send(web, "/api/_modules/audit/list?event=roles.assign", who=owner)["data"]
    assert len(audit) == 2 and password not in json.dumps(audit)
    return owner


with open_local(root, ROUTES) as repository:
    def action(call, row):
        row["internal_note"] = call.input["reason"]
        return row

    alias = replace(next(route for route in ROUTES if route.operation == "cancel"), path="/api/desk/:id/void")
    for invalid in (replace(alias, method="GET"), replace(alias, path="/api/desk/void")):
        try:
            Roles(Service((*ROUTES, invalid), lambda _: "", policy, action, repository))
        except ValueError as error:
            assert "alias" in str(error)
        else:
            raise AssertionError("Invalid alias accepted")
    base = Service((alias, *ROUTES), lambda _: "", policy, action, repository)
    screens = {"admin": ("orders/client/read",), "private": ("orders/client/create",)}
    access = Roles(base, graph=screens)
    service = with_identity(base, root, origin=origin, local_http=True, access=access)
    with wsgi(service) as app:
        owner = check(service, app)
    disabled = with_identity(base, root, origin=origin, local_http=True, admin=False, access=access)
    send(disabled, admin + "capabilities", who=owner, expected=404)
    print("ok")
