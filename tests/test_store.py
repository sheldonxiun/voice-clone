import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.errors import AppError
from app.schemas import Voice
from app.store import VoiceStore


def make_voice(voice_id="voice-1", name="我的声音", state="trained"):
    return Voice(id=voice_id, name=name, state=state)


def test_missing_store_is_empty_without_creating_directory(tmp_path):
    directory = tmp_path / "data"
    store = VoiceStore(directory / "voices.json")
    assert store.list() == []
    assert store.get("missing") is None
    assert not directory.exists()


def test_saved_voices_survive_new_store_instance(tmp_path):
    path = tmp_path / "data" / "voices.json"
    voice = make_voice()
    VoiceStore(path).save(voice)
    assert VoiceStore(path).list() == [voice]
    assert VoiceStore(path).get(voice.id) == voice
    raw = path.read_text(encoding="utf-8")
    assert "我的声音" in raw
    assert json.loads(raw) == [{"id": voice.id, "name": voice.name, "state": voice.state}]
    assert list(path.parent.glob("*.tmp")) == []


def test_upsert_preserves_order_and_updates_existing_voice(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    store.save(make_voice("first", state="created"))
    store.save(make_voice("second"))
    replacement = make_voice("first", name="更新后的声音")
    store.save(replacement)
    assert [voice.id for voice in store.list()] == ["first", "second"]
    assert store.get("first") == replacement


def test_returned_and_input_models_cannot_mutate_persisted_records(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    original = make_voice()
    store.save(original)
    returned = store.list()[0]
    assert returned is not original
    try:
        original.name = "changed input"
        returned.name = "changed output"
    except (TypeError, ValueError):
        # Frozen models provide the same protection as independent copies.
        pass
    assert store.get("voice-1").name == "我的声音"


@pytest.mark.parametrize(
    "content",
    [
        "not-json",
        "{}",
        '[{"id": "voice"}]',
        '[{"id": "v", "name": "n", "state": "trained"},'
        '{"id": "v", "name": "n", "state": "trained"}]',
    ],
)
def test_corrupt_store_is_never_overwritten(tmp_path, content):
    path = tmp_path / "voices.json"
    path.write_text(content, encoding="utf-8")
    store = VoiceStore(path)
    with pytest.raises(AppError):
        store.list()
    with pytest.raises(AppError):
        store.save(make_voice())
    assert path.read_text(encoding="utf-8") == content


def test_non_utf8_store_is_never_overwritten(tmp_path):
    path = tmp_path / "voices.json"
    path.write_bytes(b"\xff\xfeinvalid")
    with pytest.raises(AppError):
        VoiceStore(path).save(make_voice())
    assert path.read_bytes() == b"\xff\xfeinvalid"


def test_failed_atomic_replace_keeps_old_file_and_cleans_temporary_file(tmp_path, monkeypatch):
    path = tmp_path / "voices.json"
    store = VoiceStore(path)
    store.save(make_voice())
    original_bytes = path.read_bytes()

    def fail_replace(source, destination):
        raise PermissionError("secret filesystem detail")

    monkeypatch.setattr("app.store.os.replace", fail_replace)
    with pytest.raises(AppError) as error:
        store.save(make_voice("second"))
    assert "secret filesystem detail" not in str(error.value)
    assert path.read_bytes() == original_bytes
    assert list(tmp_path.iterdir()) == [path]


def test_invalid_parent_directory_becomes_app_error(tmp_path):
    parent = tmp_path / "file"
    parent.write_text("existing", encoding="utf-8")
    with pytest.raises(AppError):
        VoiceStore(parent / "voices.json").save(make_voice())
    assert parent.read_text(encoding="utf-8") == "existing"


def test_multiple_instances_share_lock_and_do_not_lose_concurrent_saves(tmp_path):
    path = tmp_path / "voices.json"
    stores = [VoiceStore(path) for _ in range(8)]

    def save(index):
        stores[index % len(stores)].save(make_voice(f"voice-{index}"))

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(save, range(80)))
    assert {voice.id for voice in VoiceStore(path).list()} == {
        f"voice-{index}" for index in range(80)
    }
    assert len(json.loads(path.read_text(encoding="utf-8"))) == 80
    assert list(tmp_path.iterdir()) == [path]


def test_read_permission_error_is_safe_app_error(tmp_path, monkeypatch):
    store = VoiceStore(tmp_path / "voices.json")

    def fail_open(*args, **kwargs):
        raise PermissionError("secret filesystem detail")

    monkeypatch.setattr(Path, "open", fail_open)
    with pytest.raises(AppError) as error:
        store.list()
    assert "secret filesystem detail" not in str(error.value)


def test_delete_removes_voice_and_preserves_others(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    store.save(make_voice("first"))
    store.save(make_voice("second"))
    store.delete("first")
    remaining = store.list()
    assert len(remaining) == 1
    assert remaining[0].id == "second"


def test_delete_missing_voice_raises_app_error(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    with pytest.raises(AppError):
        store.delete("nonexistent")


def test_update_replaces_existing_without_appending(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    store.save(make_voice("first", state="created"))
    assert store.update(make_voice("first", state="trained")) is True
    assert store.get("first").state == "trained"
    assert [voice.id for voice in store.list()] == ["first"]


def test_update_never_resurrects_deleted_record(tmp_path):
    store = VoiceStore(tmp_path / "voices.json")
    voice = make_voice("first", state="training")
    store.save(voice)
    store.delete("first")
    assert store.update(voice) is False
    assert store.list() == []
