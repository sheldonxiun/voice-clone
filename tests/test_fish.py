from io import BytesIO

import httpx
import pytest

from app.config import Settings
from app.errors import AppError
from app.fish import FishAudioClient
from app.schemas import Voice


def make_client(handler, **settings):
    return FishAudioClient(
        Settings(api_key="test-secret-do-not-return", **settings),
        transport=httpx.MockTransport(handler),
    )


def test_create_voice_uses_private_multipart_and_no_transcript():
    def handle(request):
        assert request.method == "POST"
        assert request.url.path == "/model"
        assert request.headers["authorization"] == "Bearer test-secret-do-not-return"
        assert request.headers["model"] == "s2.1-pro-free"
        assert request.headers["content-type"].startswith("multipart/form-data; boundary=")
        assert b'name="voices"; filename="sample.wav"' in request.content
        assert b"sample-audio" in request.content
        assert b'name="visibility"\r\n\r\nprivate' in request.content
        assert b'name="train_mode"\r\n\r\nfast' in request.content
        assert b'name="type"\r\n\r\ntts' in request.content
        assert b'name="texts"' not in request.content
        return httpx.Response(200, json={"_id": "voice-1", "state": "trained"})

    client = make_client(handle)
    try:
        voice = client.create_voice("我的声音", BytesIO(b"sample-audio"), "sample.wav", "audio/wav")
        assert voice == Voice(id="voice-1", name="我的声音", state="trained")
    finally:
        client.close()


def test_get_voice_preserves_local_name():
    def handle(request):
        assert request.url.path == "/model/voice-1"
        return httpx.Response(
            200, json={"_id": "voice-1", "title": "remote-name", "state": "trained"}
        )

    client = make_client(handle)
    voice = Voice(id="voice-1", name="local-name", state="training")
    try:
        assert client.get_voice(voice) == voice.model_copy(update={"state": "trained"})
    finally:
        client.close()


def test_tts_sends_explicit_model_and_mp3():
    def handle(request):
        assert request.url.path == "/v1/tts"
        assert request.headers["model"] == "s2.1-pro"
        import json

        assert json.loads(request.content) == {
            "text": "你好",
            "reference_id": "voice-1",
            "format": "mp3",
        }
        return httpx.Response(200, content=b"ID3-audio", headers={"content-type": "audio/mpeg"})

    client = make_client(handle, model="s2.1-pro")
    try:
        assert client.synthesize("voice-1", "你好") == b"ID3-audio"
    finally:
        client.close()


@pytest.mark.parametrize(
    ("upstream_status", "status"),
    [
        (400, 400),
        (401, 401),
        (402, 402),
        (403, 403),
        (404, 404),
        (413, 413),
        (422, 400),
        (429, 429),
        (500, 502),
        (503, 502),
        (302, 502),
    ],
)
def test_upstream_errors_do_not_echo_secrets_or_retry(upstream_status, status):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(upstream_status, text="test-secret-do-not-return")

    client = make_client(handle)
    try:
        with pytest.raises(AppError) as exc:
            client.create_voice("voice", BytesIO(b"x"), "a.wav", "audio/wav")
        assert exc.value.status_code == status
        assert "test-secret" not in exc.value.message
        assert len(calls) == 1
    finally:
        client.close()


@pytest.mark.parametrize(
    ("exception", "status"), [(httpx.ReadTimeout, 504), (httpx.ConnectError, 502)]
)
def test_network_errors_are_safe_and_not_retried(exception, status):
    calls = []

    def handle(request):
        calls.append(request)
        raise exception("test-secret-do-not-return", request=request)

    client = make_client(handle)
    try:
        with pytest.raises(AppError) as exc:
            client.synthesize("voice-1", "text")
        assert exc.value.status_code == status
        assert "test-secret" not in exc.value.message
        assert len(calls) == 1
    finally:
        client.close()


def test_missing_key_does_not_make_request():
    def handle(request):
        pytest.fail("missing credentials must not trigger a network request")

    client = FishAudioClient(Settings(), transport=httpx.MockTransport(handle))
    try:
        with pytest.raises(AppError, match="FISH_API_KEY") as exc:
            client.synthesize("voice-1", "text")
        assert exc.value.status_code == 503
    finally:
        client.close()


@pytest.mark.parametrize("data", [[], {}, {"_id": "", "state": "trained"}])
def test_invalid_voice_responses(data):
    client = make_client(lambda request: httpx.Response(200, json=data))
    try:
        with pytest.raises(AppError) as exc:
            client.create_voice("name", BytesIO(b"x"), "a.wav", "audio/wav")
        assert exc.value.status_code == 502
    finally:
        client.close()


def test_invalid_json_voice_response():
    client = make_client(lambda request: httpx.Response(200, text="secret invalid json"))
    try:
        with pytest.raises(AppError) as exc:
            client.get_voice(Voice(id="voice-1", name="name", state="created"))
        assert exc.value.status_code == 502
        assert "secret" not in exc.value.message
    finally:
        client.close()


def test_mismatched_voice_id_is_rejected():
    client = make_client(
        lambda request: httpx.Response(200, json={"_id": "other", "state": "trained"})
    )
    try:
        with pytest.raises(AppError) as exc:
            client.get_voice(Voice(id="voice-1", name="name", state="created"))
        assert exc.value.status_code == 502
    finally:
        client.close()


@pytest.mark.parametrize("failure", ["timeout", "network", "invalid-response"])
def test_uncertain_clone_result_warns_about_duplicate_creation(failure):
    def handle(request):
        if failure == "timeout":
            raise httpx.ReadTimeout("sensitive details", request=request)
        if failure == "network":
            raise httpx.ConnectError("sensitive details", request=request)
        return httpx.Response(200, text="untrusted invalid json")

    client = make_client(handle)
    try:
        with pytest.raises(AppError) as exc:
            client.create_voice("name", BytesIO(b"x"), "a.wav", "audio/wav")
        assert "可能已创建声音" in exc.value.message
        assert "避免重复克隆" in exc.value.message
        assert "sensitive" not in exc.value.message
    finally:
        client.close()


@pytest.mark.parametrize(
    ("content_type", "content"),
    [
        ("audio/mpeg", b""),
        ("application/json", b'{"error":"secret"}'),
        ("text/html", b"<html>bad</html>"),
        ("audio/mpeg", b'{"error":"secret"}'),
        ("application/octet-stream", b"not-mp3"),
    ],
)
def test_invalid_audio_response_is_rejected(content_type, content):
    client = make_client(
        lambda request: httpx.Response(200, content=content, headers={"content-type": content_type})
    )
    try:
        with pytest.raises(AppError) as exc:
            client.synthesize("voice-1", "text")
        assert exc.value.status_code == 502
        assert "secret" not in exc.value.message
    finally:
        client.close()


@pytest.mark.parametrize("content", [b"ID3-audio", bytes([0xFF, 0xFB, 0x90, 0x64])])
def test_octet_stream_accepts_mp3_header(content):
    client = make_client(
        lambda request: httpx.Response(
            200, content=content, headers={"content-type": "application/octet-stream"}
        )
    )
    try:
        assert client.synthesize("voice-1", "text") == content
    finally:
        client.close()


def test_status_refresh_timeout_caps_connect_and_pool():
    seen = {}

    def handle(request):
        seen.update(request.extensions.get("timeout", {}))
        return httpx.Response(200, json={"_id": "voice-1", "state": "trained"})

    client = make_client(handle)
    try:
        client.get_voice(Voice(id="voice-1", name="name", state="created"), timeout=5.0)
    finally:
        client.close()
    assert seen == {"connect": 5.0, "read": 5.0, "write": 5.0, "pool": 5.0}
