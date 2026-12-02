"""HTTP workflows against a fake Fish Audio service; no billable requests."""

from contextlib import contextmanager

import httpx
import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.config import Settings
from app.errors import AppError
from app.main import create_app
from app.schemas import Voice


@pytest.fixture
def settings(tmp_path):
    return Settings(api_key="test-only-secret", data_dir=tmp_path)


@contextmanager
def api(settings, handler):
    application = create_app(settings, transport=httpx.MockTransport(handler))
    with TestClient(application) as client:
        yield client


def model(state="trained", voice_id="voice-1"):
    return {"_id": voice_id, "title": "远端名称", "state": state}


def upload(client, name="我的声音", filename="sample.mp3", content=b"ID3sample"):
    return client.post(
        "/api/voices",
        data={"name": name},
        files={"audio": (filename, content, "audio/mpeg")},
    )


def test_homepage_and_static_assets_without_upstream(settings):
    def unexpected(_request):
        pytest.fail("Loading the page must not contact Fish Audio")

    with api(settings, unexpected) as client:
        homepage = client.get("/")
        assert homepage.status_code == 200
        assert "text/html" in homepage.headers["content-type"]
        assert 'id="clone-form"' in homepage.text
        assert 'id="speech-form"' in homepage.text
        assert 'id="audio-player"' in homepage.text
        for path, content_type in [
            ("/static/style.css", "text/css"),
            ("/static/app.js", "javascript"),
        ]:
            asset = client.get(path)
            assert asset.status_code == 200
            assert content_type in asset.headers["content-type"]
            assert asset.content


def test_clone_persist_generate_and_restart(settings):
    requests = []

    def fish(request):
        requests.append(request)
        assert request.headers["authorization"] == "Bearer test-only-secret"
        if request.url.path == "/model":
            assert b"private" in request.content
            assert b"fast" in request.content
            assert b"ID3sample" in request.content
            assert b'name="texts"' not in request.content
            return httpx.Response(200, json=model())
        assert request.url.path == "/v1/tts"
        assert request.headers["model"] == "s2.1-pro-free"
        return httpx.Response(200, content=b"ID3generated", headers={"content-type": "audio/mpeg"})

    with api(settings, fish) as client:
        assert client.get("/api/voices").json() == {"voices": [], "warning": None}
        response = upload(client, name="  我的声音  ")
        assert response.status_code == 201
        assert response.json() == {"id": "voice-1", "name": "我的声音", "state": "trained"}
        speech = client.post("/api/tts", json={"voice_id": "voice-1", "text": "你好，世界"})
        assert speech.status_code == 200
        assert speech.content == b"ID3generated"
        assert speech.headers["content-type"] == "audio/mpeg"
        assert "speech.mp3" in speech.headers["content-disposition"]
        assert speech.headers["cache-control"] == "no-store"
    with api(settings, fish) as restarted:
        assert restarted.get("/api/voices").json()["voices"][0]["name"] == "我的声音"
    assert len(requests) == 2
    assert [p.name for p in settings.data_dir.iterdir()] == ["voices.json"]


@pytest.mark.parametrize("state", ["created", "training"])
def test_pending_voice_refresh(settings, state):
    calls = []

    def fish(request):
        calls.append(request.url.path)
        if request.url.path == "/model":
            return httpx.Response(200, json=model(state))
        return httpx.Response(200, json=model())

    with api(settings, fish) as client:
        upload(client)
        blocked = client.post("/api/tts", json={"voice_id": "voice-1", "text": "测试"})
        assert blocked.status_code == 409
        response = client.get("/api/voices").json()
        assert response["voices"][0] == {"id": "voice-1", "name": "我的声音", "state": "trained"}
        assert response["warning"] is None
        assert client.app.state.store.get("voice-1").state == "trained"
        assert calls == ["/model", "/model/voice-1"]


def test_status_failure_preserves_records_with_safe_warning(settings):
    def fish(request):
        if request.url.path == "/model":
            return httpx.Response(200, json=model("created"))
        return httpx.Response(401, json={"message": "test-only-secret"})

    with api(settings, fish) as client:
        upload(client)
        response = client.get("/api/voices")
        assert response.status_code == 200
        assert response.json()["voices"][0]["state"] == "created"
        assert response.json()["warning"]
        assert "test-only-secret" not in response.text


@pytest.mark.parametrize(
    ("name", "filename", "content"),
    [
        ("   ", "a.mp3", b"a"),
        ("x" * 101, "a.mp3", b"a"),
        ("test", "a.exe", b"a"),
        ("test", "a.mp3", b""),
    ],
)
def test_invalid_clone_never_contacts_upstream(settings, name, filename, content):
    def unexpected(_request):
        pytest.fail("Invalid input must not call Fish")

    with api(settings, unexpected) as client:
        assert upload(client, name, filename, content).status_code == 422


def test_oversize_audio(settings, monkeypatch):
    monkeypatch.setattr(main, "MAX_AUDIO_BYTES", 8)

    def unexpected(_request):
        pytest.fail("Oversize audio must not be forwarded")

    with api(settings, unexpected) as client:
        assert upload(client, content=b"x" * 9).status_code == 413


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"voice_id": "v", "text": "   "},
        {"voice_id": "v", "text": "x" * 5001},
        {"voice_id": "", "text": "test"},
        {"voice_id": "v", "text": 123},
    ],
)
def test_invalid_tts_input(settings, body):
    with api(settings, lambda r: pytest.fail("Invalid input called Fish")) as client:
        response = client.post("/api/tts", json=body)
        assert response.status_code == 422
        assert "test-only-secret" not in response.text


def test_unknown_and_failed_voice(settings):
    with api(settings, lambda r: pytest.fail("Invalid voice called Fish")) as client:
        body = {"voice_id": "voice-1", "text": "test"}
        assert client.post("/api/tts", json=body).status_code == 404
        client.app.state.store.save(Voice(id="voice-1", name="test", state="failed"))
        assert client.post("/api/tts", json=body).status_code == 409


@pytest.mark.parametrize("status", [401, 402, 403, 429, 500])
def test_clone_upstream_failure_is_not_saved_or_retried(settings, status):
    calls = []

    def fish(request):
        calls.append(request)
        return httpx.Response(status, json={"message": "test-only-secret"})

    with api(settings, fish) as client:
        response = upload(client)
        assert response.status_code == (502 if status == 500 else status)
        assert "test-only-secret" not in response.text
        assert client.get("/api/voices").json()["voices"] == []
    assert len(calls) == 1


def test_local_write_failure_warns_about_existing_remote_voice(settings, monkeypatch):
    with api(settings, lambda r: httpx.Response(200, json=model())) as client:

        def fail_save(_voice):
            raise AppError(500, "磁盘写入失败")

        monkeypatch.setattr(client.app.state.store, "save", fail_save)
        response = upload(client)
        assert response.status_code == 500
        assert "voice-1" in response.json()["detail"]
        assert "不要重复克隆" in response.json()["detail"]


def test_missing_key_is_clear_and_no_network(tmp_path):
    settings = Settings(api_key="", data_dir=tmp_path)
    with api(settings, lambda r: pytest.fail("Missing key called network")) as client:
        assert client.get("/api/voices").status_code == 200
        response = upload(client)
        assert response.status_code == 503
        assert "FISH_API_KEY" in response.json()["detail"]


def test_upload_handle_closed(settings, monkeypatch):
    handles = []
    with api(settings, lambda r: httpx.Response(200, json=model())) as client:
        original = client.app.state.fish.create_voice

        def capture(**kwargs):
            handles.append(kwargs["audio"])
            return original(**kwargs)

        monkeypatch.setattr(client.app.state.fish, "create_voice", capture)
        assert upload(client).status_code == 201
    assert handles[0].closed


@pytest.mark.parametrize("status", [401, 402, 403, 404, 429, 500])
def test_tts_upstream_error_is_safe_and_never_retried(settings, status):
    calls = []

    def fish(request):
        calls.append(request)
        assert request.url.path == "/v1/tts"
        return httpx.Response(status, json={"message": "test-only-secret"})

    with api(settings, fish) as client:
        client.app.state.store.save(Voice(id="voice-1", name="测试", state="trained"))
        response = client.post("/api/tts", json={"voice_id": "voice-1", "text": "你好"})
        assert response.status_code == (502 if status == 500 else status)
        assert "test-only-secret" not in response.text
        assert isinstance(response.json()["detail"], str)
        assert client.app.state.store.get("voice-1").state == "trained"
    assert len(calls) == 1


@pytest.mark.parametrize(
    ("exception", "status"),
    [(httpx.ReadTimeout, 504), (httpx.ConnectError, 502)],
)
def test_tts_network_failure_returns_safe_http_error(settings, exception, status):
    calls = []

    def fish(request):
        calls.append(request)
        raise exception("test-only-secret", request=request)

    with api(settings, fish) as client:
        client.app.state.store.save(Voice(id="voice-1", name="测试", state="trained"))
        response = client.post("/api/tts", json={"voice_id": "voice-1", "text": "你好"})
        assert response.status_code == status
        assert "test-only-secret" not in response.text
        assert isinstance(response.json()["detail"], str)
    assert len(calls) == 1
