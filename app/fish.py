from typing import BinaryIO
from urllib.parse import quote

import httpx
from pydantic import ValidationError

from app.config import Settings
from app.errors import AppError
from app.schemas import Voice


class FishAudioClient:
    """Small synchronous adapter; failed POST requests are never retried."""

    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None) -> None:
        self.settings = settings
        self._client = httpx.Client(
            base_url="https://api.fish.audio",
            timeout=httpx.Timeout(180, connect=10, pool=10),
            proxy=settings.proxy,
            trust_env=False,
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def _request(
        self,
        method: str,
        path: str,
        *,
        timeout: float | None = None,
        **kwargs: object,
    ) -> httpx.Response:
        if not self.settings.api_key:
            raise AppError(503, "尚未配置 FISH_API_KEY，请在服务端配置后重启服务。")
        headers = {
            "Authorization": f"Bearer {self.settings.api_key}",
            "model": self.settings.model,
        }
        if timeout is not None:
            # Keep a short status-refresh deadline from being extended by the
            # default 10s connect/pool waits.
            short = min(10.0, float(timeout))
            kwargs["timeout"] = httpx.Timeout(timeout, connect=short, pool=short)
        try:
            response = self._client.request(method, path, headers=headers, **kwargs)
        except httpx.TimeoutException:
            raise AppError(504, "Fish Audio 请求超时，请稍后手动重试。") from None
        except httpx.RequestError:
            raise AppError(502, "无法连接 Fish Audio，请检查网络和服务端代理配置。") from None
        if response.is_success:
            return response
        messages = {
            400: "Fish Audio 拒绝了请求，请检查音频、文字或声音状态。",
            401: "Fish Audio API 密钥无效，请检查服务端配置。",
            402: "Fish Audio 余额或免费额度不足，请检查账户和模型配置。",
            403: "没有访问该声音的权限，请检查 API 密钥与声音归属。",
            404: "Fish Audio 中的声音不存在，请重新创建声音。",
            413: "参考音频超过 Fish Audio 允许的大小，请缩短后重试。",
            422: "Fish Audio 无法处理该音频或文本，请检查输入内容。",
            429: "Fish Audio 请求过于频繁，请稍后手动重试。",
        }
        if response.status_code in messages:
            status = 400 if response.status_code == 422 else response.status_code
            raise AppError(status, messages[response.status_code])
        raise AppError(502, "Fish Audio 服务暂时不可用，请稍后手动重试。")

    @staticmethod
    def _parse_voice(response: httpx.Response, name: str) -> Voice:
        try:
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError
            return Voice(id=data["_id"], name=name, state=data["state"])
        except (ValueError, KeyError, TypeError, ValidationError):
            raise AppError(502, "Fish Audio 返回了无效的声音信息，请稍后重试。") from None

    def create_voice(self, name: str, audio: BinaryIO, filename: str, content_type: str) -> Voice:
        try:
            response = self._request(
                "POST",
                "/model",
                data={
                    "type": "tts",
                    "title": name,
                    "visibility": "private",
                    "train_mode": "fast",
                },
                files={"voices": (filename, audio, content_type)},
            )
            return self._parse_voice(response, name)
        except AppError as exc:
            if exc.status_code in {502, 504}:
                raise AppError(
                    exc.status_code,
                    "无法确认声音创建结果。可能已创建声音，请先到 Fish Audio 检查，避免重复克隆。",
                ) from None
            raise

    def get_voice(self, voice: Voice, timeout: float | None = None) -> Voice:
        response = self._request("GET", f"/model/{quote(voice.id, safe='')}", timeout=timeout)
        result = self._parse_voice(response, voice.name)
        if result.id != voice.id:
            raise AppError(502, "Fish Audio 返回的声音信息不匹配，请稍后重试。")
        return result

    def synthesize(self, voice_id: str, text: str) -> bytes:
        response = self._request(
            "POST",
            "/v1/tts",
            json={"text": text, "reference_id": voice_id, "format": "mp3"},
        )
        media_type = response.headers.get("content-type", "").split(";", 1)[0].lower()
        if (
            media_type
            not in {
                "audio/mpeg",
                "audio/mp3",
                "audio/x-mp3",
                "application/octet-stream",
            }
            or not response.content
        ):
            raise AppError(502, "Fish Audio 未返回有效的 MP3 音频，请稍后重试。")
        # The API may use octet-stream. Verify MP3 framing instead of trusting MIME alone.
        content = response.content
        has_frame_header = len(content) >= 2 and content[0] == 0xFF and content[1] & 0xE0 == 0xE0
        if not (content.startswith(b"ID3") or has_frame_header):
            raise AppError(502, "Fish Audio 未返回有效的 MP3 音频，请稍后重试。")
        return content
