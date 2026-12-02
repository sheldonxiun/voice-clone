from pathlib import Path

import pytest
from pydantic import ValidationError

import app.config as config
from app.config import Settings
from app.schemas import TTSRequest


@pytest.fixture
def clean_environment(monkeypatch, tmp_path):
    for name in ("FISH_API_KEY", "FISH_MODEL", "FISH_PROXY", "DATA_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "ROOT", tmp_path)
    return tmp_path


def test_default_configuration(clean_environment):
    settings = Settings.from_env()
    assert settings.api_key == ""
    assert settings.model == "s2.1-pro-free"
    assert settings.proxy is None
    assert settings.data_dir == clean_environment / "data"


def test_env_file_and_os_precedence(clean_environment, monkeypatch):
    (clean_environment / ".env").write_text(
        "FISH_API_KEY=file-key\nFISH_MODEL=s2.1-pro\nFISH_PROXY=http://127.0.0.1:7897\nDATA_DIR=custom-data\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("FISH_API_KEY", "os-key")
    settings = Settings.from_env()
    assert settings.api_key == "os-key"
    assert settings.model == "s2.1-pro"
    assert settings.proxy == "http://127.0.0.1:7897"
    assert settings.data_dir == clean_environment / "custom-data"


def test_blank_os_proxy_overrides_file(clean_environment, monkeypatch):
    (clean_environment / ".env").write_text("FISH_PROXY=http://127.0.0.1:7897\n", encoding="utf-8")
    monkeypatch.setenv("FISH_PROXY", "")
    assert Settings.from_env().proxy is None


def test_unknown_model_fails_before_requests():
    with pytest.raises(ValueError, match="FISH_MODEL"):
        Settings(model="typo-free")


@pytest.mark.parametrize("proxy", ["not-a-url", "ftp://localhost", "http://localhost:invalid"])
def test_bad_proxy_does_not_echo_credentials(proxy):
    with pytest.raises(ValueError, match="FISH_PROXY"):
        Settings(proxy=proxy)


def test_settings_accept_path():
    assert Settings(data_dir=Path("data")).data_dir == Path("data")


def test_settings_repr_hides_api_key():
    assert "secret-key" not in repr(Settings(api_key="secret-key"))


def test_tts_strips_whitespace():
    request = TTSRequest(voice_id=" voice-1 ", text=" 你好 ")
    assert request.voice_id == "voice-1"
    assert request.text == "你好"


@pytest.mark.parametrize(
    "fields",
    [
        {"voice_id": " ", "text": "hello"},
        {"voice_id": "voice", "text": " "},
        {"voice_id": "voice", "text": "x" * 5001},
        {"voice_id": "voice", "text": "hello", "model": "s2.1-pro"},
    ],
)
def test_invalid_tts_request(fields):
    with pytest.raises(ValidationError):
        TTSRequest(**fields)
