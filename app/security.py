"""Local-only request checks and hardening headers.

The app binds to 127.0.0.1, but a browser can still send requests to it from a
different origin (simple multipart POSTs need no preflight) or after a DNS
rebinding. Reject cross-site writes and let TrustedHostMiddleware reject
unknown Host values; read responses never expose the Fish Audio key.
"""

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

ALLOWED_HOSTS = ("127.0.0.1", "localhost", "::1")
UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
REJECTED_ORIGIN = "只接受来自本机页面的请求，请直接打开 http://127.0.0.1:8000。"
SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (
        b"content-security-policy",
        b"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; "
        b"media-src 'self' blob:; connect-src 'self'; base-uri 'none'; "
        b"form-action 'self'; frame-ancestors 'none'",
    ),
)


def origin_allowed(scope: Scope) -> bool:
    origins = [value for name, value in scope.get("headers", []) if name.lower() == b"origin"]
    if not origins:
        # Command-line clients (curl) do not send Origin; browsers do on writes.
        return True
    if len(origins) != 1:
        return False
    hosts = [value for name, value in scope.get("headers", []) if name.lower() == b"host"]
    if len(hosts) != 1:
        return False
    try:
        origin = origins[0].decode("latin-1").strip()
        host = hosts[0].decode("latin-1").strip()
    except UnicodeDecodeError:
        return False
    if not origin or origin == "null":
        return False
    scheme = str(scope.get("scheme", "http")).lower()
    # Exact same-origin match also rejects pages served from another local port.
    return origin.lower().rstrip("/") == f"{scheme}://{host}".lower()


class LocalOriginMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if scope.get("method") in UNSAFE_METHODS and not origin_allowed(scope):
            await JSONResponse(status_code=403, content={"detail": REJECTED_ORIGIN})(
                scope, receive, send
            )
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {name.lower() for name, _ in headers}
                for name, value in SECURITY_HEADERS:
                    if name not in present:
                        headers.append((name, value))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)
