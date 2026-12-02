"""Bound multipart uploads before Starlette spools the complete request.

Only the clone endpoint is affected. The 51 MiB request allowance includes
multipart overhead; the endpoint separately checks the 50 MiB audio-file cap.
Content-Length permits early rejection, but every received chunk is counted
because clients can omit or understate that header. No body buffering is used.

Starlette's multipart parser closes partially created upload files when it
encounters MultiPartException. Raising that exception *inside receive* keeps
this cleanup path intact. Its usual 400 response is replaced with a safe 413
after a size violation. Disconnect events follow the same parser cleanup path
with a safe interrupted-upload message. As with FastAPI's upload dependencies,
the wrapped clone endpoint must finish reading its form before sending headers.
"""

from starlette.formparsers import MultiPartException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MAX_UPLOAD_REQUEST_BYTES = 51 * 1024 * 1024
SIZE_ERROR = "上传请求过大，请选择不超过 50 MiB 的音频后重试。"
DISCONNECT_ERROR = "上传已中断，请重新选择音频后重试。"


class UploadSizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_body_size: int = MAX_UPLOAD_REQUEST_BYTES) -> None:
        if max_body_size <= 0:
            raise ValueError("max_body_size must be positive")
        self.app = app
        self.max_body_size = max_body_size

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope.get("method") != "POST"
            or scope.get("path") != "/api/voices"
        ):
            await self.app(scope, receive, send)
            return

        async def reject() -> None:
            await JSONResponse(status_code=413, content={"detail": SIZE_ERROR})(
                scope, receive, send
            )

        for name, value in scope.get("headers", []):
            if name.lower() == b"content-length":
                # Invalid/negative lengths are not trusted; count actual bytes.
                value = value.strip()
                if value.isdigit():
                    # Compare normalized decimal bytes rather than parsing an
                    # untrusted, potentially enormous integer string.
                    value = value.lstrip(b"0") or b"0"
                    limit = str(self.max_body_size).encode("ascii")
                    if len(value) > len(limit) or (len(value) == len(limit) and value > limit):
                        await reject()
                        return

        received_bytes = 0
        exceeded = False
        replaced = False
        response_started = False

        async def limited_receive() -> Message:
            nonlocal received_bytes, exceeded
            if exceeded:
                raise MultiPartException(SIZE_ERROR)
            message = await receive()
            if message["type"] == "http.disconnect":
                raise MultiPartException(DISCONNECT_ERROR)
            if message["type"] == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > self.max_body_size:
                    exceeded = True
                    raise MultiPartException(SIZE_ERROR)
            return message

        async def limited_send(message: Message) -> None:
            nonlocal replaced, response_started
            if replaced:
                return
            if message["type"] == "http.response.start":
                if exceeded:
                    await reject()
                    replaced = True
                    response_started = True
                    return
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, limited_send)
        except MultiPartException:
            # Non-Starlette consumers may leave our receive exception unhandled.
            # Do not swallow unrelated parser errors or rewrite started replies.
            if not exceeded or response_started:
                raise
            await reject()
            replaced = True
        if exceeded and not replaced and not response_started:
            await reject()
