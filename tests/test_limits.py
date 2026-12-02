"""Exercise actual multipart parser cleanup with fragmented ASGI requests."""

import asyncio
import json
import tempfile

import pytest
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.testclient import TestClient
from starlette.formparsers import MultiPartException

from app.limits import DISCONNECT_ERROR, SIZE_ERROR, UploadSizeLimitMiddleware


def upload_app(max_body_size=4096):
    application = FastAPI()
    application.add_middleware(UploadSizeLimitMiddleware, max_body_size=max_body_size)
    application.state.handler_calls = 0

    @application.post("/api/voices")
    async def create(audio: UploadFile = File(...)):
        application.state.handler_calls += 1
        return {"size": len(await audio.read())}

    @application.post("/api/tts")
    async def tts(request: Request):
        return {"size": len(await request.body())}

    return application


def invoke(application, frames, headers=None):
    sent = []
    pending = iter(frames)
    receives = 0

    async def receive():
        nonlocal receives
        receives += 1
        if receives > len(frames) + 1:
            raise AssertionError("Application repeatedly awaited a disconnected request")
        return next(pending, {"type": "http.disconnect"})

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/voices",
        "raw_path": b"/api/voices",
        "query_string": b"",
        "root_path": "",
        "headers": headers or [],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
    }
    asyncio.run(application(scope, receive, send))
    starts = [item for item in sent if item["type"] == "http.response.start"]
    assert len(starts) == 1
    body = b"".join(item.get("body", b"") for item in sent if item["type"] == "http.response.body")
    return starts[0]["status"], json.loads(body), receives


def multipart_chunks():
    first = (
        b"--boundary\r\n"
        b'Content-Disposition: form-data; name="audio"; filename="sample.mp3"\r\n'
        b"Content-Type: audio/mpeg\r\n\r\n"
        b"ID3partial-audio"
    )
    second = b"x" * 64 + b"\r\n--boundary--\r\n"
    headers = [(b"content-type", b"multipart/form-data; boundary=boundary")]
    return first, second, headers


def track_upload_files(monkeypatch):
    handles = []

    def tracked(*args, **kwargs):
        handle = tempfile.SpooledTemporaryFile(*args, **kwargs)
        handles.append(handle)
        return handle

    monkeypatch.setattr("starlette.formparsers.SpooledTemporaryFile", tracked)
    return handles


@pytest.mark.parametrize("declared_length", [b"101", b"9" * 5000])
def test_declared_length_rejected_before_body_or_parser(monkeypatch, declared_length):
    application = upload_app(100)
    handles = track_upload_files(monkeypatch)
    status, body, receives = invoke(application, [], [(b"content-length", declared_length)])
    assert status == 413
    assert body == {"detail": SIZE_ERROR}
    assert receives == 0
    assert handles == []
    assert application.state.handler_calls == 0


def test_valid_multipart_passes():
    application = upload_app()
    with TestClient(application) as client:
        response = client.post(
            "/api/voices", files={"audio": ("sample.mp3", b"ID3audio", "audio/mpeg")}
        )
    assert response.status_code == 200
    assert response.json() == {"size": 8}
    assert application.state.handler_calls == 1


@pytest.mark.parametrize("declared_length", [None, b"1", b"invalid", b"-1"])
def test_chunked_overflow_closes_partial_files_without_handler(monkeypatch, declared_length):
    first, second, headers = multipart_chunks()
    application = upload_app(len(first) + 10)
    handles = track_upload_files(monkeypatch)
    if declared_length is not None:
        headers.append((b"content-length", declared_length))
    status, body, receives = invoke(
        application,
        [
            {"type": "http.request", "body": first, "more_body": True},
            {"type": "http.request", "body": second, "more_body": False},
        ],
        headers,
    )
    assert status == 413
    assert body == {"detail": SIZE_ERROR}
    assert receives == 2
    assert application.state.handler_calls == 0
    assert handles and all(handle.closed for handle in handles)


def test_fragmented_upload_at_exact_limit_passes_and_cleans_files(monkeypatch):
    first, second, headers = multipart_chunks()
    application = upload_app(len(first) + len(second))
    handles = track_upload_files(monkeypatch)
    status, body, _ = invoke(
        application,
        [
            {"type": "http.request", "body": first, "more_body": True},
            {"type": "http.request", "body": second, "more_body": False},
        ],
        headers,
    )
    assert status == 200
    assert body == {"size": len(b"ID3partial-audio") + 64}
    assert application.state.handler_calls == 1
    assert handles and all(handle.closed for handle in handles)


def test_disconnect_cleans_partial_files_without_waiting_again(monkeypatch):
    first, _, headers = multipart_chunks()
    application = upload_app()
    handles = track_upload_files(monkeypatch)
    status, body, receives = invoke(
        application,
        [
            {"type": "http.request", "body": first, "more_body": True},
            {"type": "http.disconnect"},
        ],
        headers,
    )
    assert status == 400
    assert body == {"detail": DISCONNECT_ERROR}
    assert receives == 2
    assert application.state.handler_calls == 0
    assert handles and all(handle.closed for handle in handles)


def test_limit_does_not_apply_to_tts():
    application = upload_app(4)
    with TestClient(application) as client:
        response = client.post("/api/tts", content=b"x" * 100)
    assert response.status_code == 200
    assert response.json() == {"size": 100}


def test_unhandled_own_limit_exception_becomes_413():
    async def bare_consumer(scope, receive, send):
        await receive()

    middleware = UploadSizeLimitMiddleware(bare_consumer, max_body_size=1)
    status, body, _ = invoke(
        middleware, [{"type": "http.request", "body": b"too big", "more_body": False}]
    )
    assert status == 413
    assert body == {"detail": SIZE_ERROR}


def test_unrelated_parser_exception_is_not_swallowed():
    async def broken_consumer(scope, receive, send):
        raise MultiPartException("independent parser error")

    with pytest.raises(MultiPartException, match="independent parser error"):
        invoke(UploadSizeLimitMiddleware(broken_consumer), [])
