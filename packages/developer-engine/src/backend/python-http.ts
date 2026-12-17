export const pythonHttp = String.raw`"""Transport boundary shared by optional Python HTTP adapters."""

from collections.abc import Iterable, Sequence
import json
import re
from typing import Never, cast

from ._identity_sessions import SessionReply
from .runtime import Reply, Request, Route

LIMIT = 1024 * 1024
_ERRORS = {
    400: "Invalid input.",
    401: "Sign in first.",
    403: "Operation forbidden.",
    404: "Unknown operation.",
    405: "Method not allowed.",
    409: "Conflict.",
    413: "Request too large.",
    415: "Expected application/json.",
    429: "Try again in five minutes.",
    500: "Internal error.",
    502: "Gateway worker stopped.",
    503: "Service busy.",
    504: "Request cancelled.",
}
_OTHER = {
    400: (
        "Invalid request.", "Invalid setup", "Invalid username", "Invalid recovery",
        "Invalid password", "Use 12 to 256 characters.",
        "Invalid request.", "Unknown role.", "Invalid pagination.", "Invalid query parameters.", "Unknown query field.",
        "Unsupported query field.", "Provide at least one writable field.", "Unknown field.",
    ),
    401: ("Invalid login.",),
    403: ("Record outside policy scope.", "Owner required.", "Invalid recovery details.",
          "Check the installation code.", "Access denied.", "Administration access required."),
    404: ("Record not found.", "Unknown account.", "Unknown record or resource."),
    409: ("Owner already configured.", "Invalid request.", "Name already taken.", "Keep an active owner.",
          "The operation conflicts with existing data."),
}
_SINGLE = {
    "authorization", "proxy-authorization", "x-api-key", "x-auth-token", "origin", "host",
    "content-type", "content-length", "transfer-encoding",
}


class HttpError(Exception):
    def __init__(self, status: int) -> None:
        super().__init__()
        self.status = status


def validate_mount(prefix: str) -> str:
    if len(prefix) > 1024 or not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)*", prefix):
        raise ValueError("Expected an empty prefix or a path such as /shop.")
    return prefix


def strip_mount(path: str, prefix: str) -> str:
    if not path.startswith(prefix + "/"):
        raise HttpError(404)
    return path[len(prefix):]


def _paths(path: str, method: str, routes: Sequence[Route]) -> None:
    parts = path.split("/")
    if not path.startswith("/") or any(
        item in ("", ".", "..") or not re.fullmatch(r"[A-Za-z0-9._~-]+", item)
        for item in parts[1:]
    ):
        raise HttpError(404)
    known = False
    for route in routes:
        pattern = route.path.split("/")
        if len(pattern) == len(parts) and all(
            key in (":id", value) for key, value in zip(pattern, parts)
        ):
            if route.method == method:
                return
            known = True
    raise HttpError(405 if known else 404)


def _headers(pairs: Iterable[tuple[bytes, bytes]]) -> dict[str, str]:
    values: dict[str, str] = {}
    for key, raw in pairs:
        if not re.fullmatch(rb"[!#$%&'*+.^_|~0-9a-zA-Z-]+", key) or re.search(rb"[\0\r\n]", raw):
            raise HttpError(400)
        name, value = key.decode("ascii").lower(), raw.decode("latin1").strip(" \t")
        if name in _SINGLE and (name in values or "," in value):
            raise HttpError(400)
        if name in values:
            value = values[name] + ("; " if name == "cookie" else ", ") + value
        values[name] = value
    return values


def _object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for name, value in pairs:
        if name in result:
            raise HttpError(400)
        result[name] = value
    return result


def _reject(_: str) -> Never:
    raise HttpError(400)


def _body(body: bytes, headers: dict[str, str], method: str) -> object:
    if len(body) > LIMIT:
        raise HttpError(413)
    declared = headers.get("content-length")
    if declared is not None:
        if not re.fullmatch("[0-9]+", declared) or "transfer-encoding" in headers:
            raise HttpError(400)
        digits = declared.lstrip("0") or "0"
        if len(digits) > 7 or int(digits) > LIMIT:
            raise HttpError(413)
        if int(digits) != len(body):
            raise HttpError(400)
    if method not in ("POST", "PATCH"):
        if body:
            raise HttpError(400)
        return None
    media = headers.get("content-type", "").partition(";")[0].strip().lower()
    if not re.fullmatch(r"application/(?:[a-z0-9._-]+\+)?json", media):
        raise HttpError(415)
    try:
        if not body.lstrip().startswith(b"{"):
            raise HttpError(400)
        return cast(
            object, json.loads(body.decode("utf-8"), object_pairs_hook=_object, parse_constant=_reject)
        )
    except (ValueError, RecursionError):
        raise HttpError(400) from None


def request(
    method: str, path: str, query: bytes, headers: Iterable[tuple[bytes, bytes]],
    body: bytes, routes: Sequence[Route],
) -> Request:
    _paths(path, method, routes)
    if not query.isascii():
        raise HttpError(400)
    normalized = _headers(headers)
    payload = _body(body, normalized, method)
    address = path + ("?" + query.decode("ascii") if query else "")
    return Request(method, address, normalized, payload)


def failure(status: int) -> Reply:
    if status not in _ERRORS:
        status = 500
    return Reply(status, {"error": _ERRORS[status]})


def _safe(reply: Reply) -> Reply:
    if reply.status in (200, 201, 204):
        return reply
    body = reply.body
    if type(body) is dict:
        error = cast(dict[object, object], body).get("error")
        if type(error) is str:
            if error in _OTHER.get(reply.status, ()):
                return Reply(reply.status, {"error": error})
            if reply.status == 400 and re.fullmatch(
                r"(?:Invalid value for [a-z][a-z0-9_]*\.|(?:Required field|Field cannot be written): [a-z][a-z0-9_]*)",
                error,
            ):
                return Reply(400, {"error": error})
    return failure(reply.status)


def response(reply: Reply) -> tuple[int, list[tuple[bytes, bytes]], bytes]:
    headers = [
        (b"content-type", b"application/json"),
        (b"cache-control", b"private, no-store"),
        (b"x-content-type-options", b"nosniff"),
    ]
    try:
        safe = _safe(reply)
        if safe.status == 204:
            return 204, headers[1:], b""
        data = json.dumps(safe.body, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        body = data.encode("utf-8")
        if isinstance(safe, SessionReply):
            if safe.status != 200 or not re.fullmatch(
                r"sj_session=(?:[a-f0-9]{64}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800"
                r"|; HttpOnly; SameSite=Strict; Path=/; Max-Age=0)(?:; Secure)?", safe.cookie,
            ):
                raise ValueError()
            headers.append((b"set-cookie", safe.cookie.encode("ascii")))
        return safe.status, headers, body
    except (TypeError, ValueError, RecursionError):
        return 500, headers, b'{"error":"Internal error."}'
`;
