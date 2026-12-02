"""Small JSON store for voices in a single-process application."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from threading import Lock, RLock

from pydantic import ValidationError

from app.errors import AppError
from app.schemas import Voice

_locks_guard = Lock()
_path_locks: dict[str, RLock] = {}


class VoiceStore:
    """Persist voice metadata, with thread-safe atomic updates.

    Instances for the same resolved path share a process-local lock. Run the
    application with one worker; this is not a cross-process database.
    """

    def __init__(self, path: Path):
        try:
            self.path = Path(path).expanduser().resolve()
        except OSError:
            raise AppError(500, "无法访问声音记录，请检查数据目录权限。") from None
        key = os.path.normcase(str(self.path))
        with _locks_guard:
            self._lock = _path_locks.setdefault(key, RLock())

    def list(self) -> list[Voice]:
        with self._lock:
            return [voice.model_copy(deep=True) for voice in self._read()]

    def get(self, voice_id: str) -> Voice | None:
        with self._lock:
            for voice in self._read():
                if voice.id == voice_id:
                    return voice.model_copy(deep=True)
        return None

    def delete(self, voice_id: str) -> None:
        with self._lock:
            voices = self._read()
            new_voices = [v for v in voices if v.id != voice_id]
            if len(new_voices) == len(voices):
                raise AppError(404, "找不到这个声音。")
            self._write(new_voices)

    def save(self, voice: Voice) -> None:
        with self._lock:
            voices = self._read()
            for index, existing in enumerate(voices):
                if existing.id == voice.id:
                    voices[index] = voice.model_copy(deep=True)
                    break
            else:
                voices.append(voice.model_copy(deep=True))
            self._write(voices)

    def update(self, voice: Voice) -> bool:
        """Replace an existing record without ever appending a new one.

        Returns False when the record disappeared (for example, deleted while a
        status refresh was in flight), so refresh must not resurrect it.
        """
        with self._lock:
            voices = self._read()
            for index, existing in enumerate(voices):
                if existing.id == voice.id:
                    voices[index] = voice.model_copy(deep=True)
                    self._write(voices)
                    return True
            return False

    def _read(self) -> list[Voice]:
        try:
            with self.path.open("r", encoding="utf-8") as handle:
                raw = json.load(handle)
            if not isinstance(raw, list):
                raise ValueError("Expected a list")
            voices = [Voice.model_validate(item) for item in raw]
            if len({voice.id for voice in voices}) != len(voices):
                raise ValueError("Duplicate voice IDs")
            return voices
        except FileNotFoundError:
            return []
        except (ValueError, TypeError, ValidationError, UnicodeError):
            raise AppError(500, "声音记录文件损坏，请检查或恢复备份，原文件未被覆盖。") from None
        except OSError:
            raise AppError(500, "无法读取声音记录，请检查数据目录权限。") from None

    def _write(self, voices: list[Voice]) -> None:
        temporary_path: Path | None = None
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=self.path.parent,
                prefix=f".{self.path.name}.",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temporary_path = Path(handle.name)
                json.dump(
                    [voice.model_dump(mode="json") for voice in voices],
                    handle,
                    ensure_ascii=False,
                    indent=2,
                )
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary_path, self.path)
        except OSError:
            raise AppError(500, "无法保存声音记录，请检查数据目录权限和磁盘空间。") from None
        finally:
            if temporary_path is not None:
                try:
                    temporary_path.unlink(missing_ok=True)
                except OSError:
                    pass
