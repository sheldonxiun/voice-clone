"""HTTP endpoints for the local voice tool."""

from contextlib import asynccontextmanager
from pathlib import Path
from threading import Lock
from typing import Annotated

import httpx
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.config import Settings
from app.errors import AppError
from app.fish import FishAudioClient
from app.limits import UploadSizeLimitMiddleware
from app.schemas import TTSRequest, Voice, VoicesResponse
from app.security import ALLOWED_HOSTS, LocalOriginMiddleware
from app.store import VoiceStore

MAX_AUDIO_BYTES = 50 * 1024 * 1024
AUDIO_TYPES = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".opus": "audio/ogg",
}
STATIC_DIR = Path(__file__).resolve().parent / "static"


def create_app(
    settings: Settings | None = None,
    *,
    transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()
    store = VoiceStore(settings.data_dir / "voices.json")
    refresh_lock = Lock()
    refreshing: set[str] = set()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        fish = FishAudioClient(settings, transport=transport)
        application.state.fish = fish
        try:
            yield
        finally:
            fish.close()

    application = FastAPI(
        title="声音克隆与文本转语音",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    application.state.store = store
    application.add_middleware(UploadSizeLimitMiddleware)
    application.add_middleware(LocalOriginMiddleware)
    application.add_middleware(TrustedHostMiddleware, allowed_hosts=list(ALLOWED_HOSTS))

    @application.exception_handler(AppError)
    async def handle_app_error(_request: Request, error: AppError):
        return JSONResponse(status_code=error.status_code, content={"detail": error.message})

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, _error: RequestValidationError):
        # Never echo the request body (which can contain private text or audio).
        return JSONResponse(
            status_code=422,
            content={
                "detail": "请检查输入：声音名称限 1–100 字符，文件不能为空，文本限 1–5,000 字符。"
            },
        )

    @application.post("/api/voices", response_model=Voice, status_code=201)
    def create_voice(
        request: Request,
        name: Annotated[str, Form()],
        audio: Annotated[UploadFile, File()],
    ) -> Voice:
        try:
            clean_name = name.strip()
            if not clean_name or len(clean_name) > 100:
                raise AppError(422, "请输入 1–100 字符的声音名称。")
            filename = audio.filename or ""
            extension = Path(filename).suffix.lower()
            if extension not in AUDIO_TYPES:
                raise AppError(422, "请选择 WAV、MP3、M4A 或 Opus 音频文件。")
            audio.file.seek(0, 2)
            size = audio.file.tell()
            audio.file.seek(0)
            if size == 0:
                raise AppError(422, "音频文件不能为空。")
            if size > MAX_AUDIO_BYTES:
                raise AppError(413, "音频文件不能超过 50 MiB。")
            voice = request.app.state.fish.create_voice(
                name=clean_name,
                audio=audio.file,
                filename=f"reference{extension}",
                content_type=AUDIO_TYPES[extension],
            )
            try:
                store.save(voice)
            except AppError as error:
                # The remote POST succeeded: do not imply that retrying is safe.
                raise AppError(
                    500,
                    f"声音已在 Fish Audio 创建，但本地保存失败。声音 ID：{voice.id}。"
                    "请检查数据目录写入权限并保留此 ID，不要重复克隆。",
                ) from error
            return voice
        finally:
            audio.file.close()

    @application.get("/api/voices", response_model=VoicesResponse)
    def list_voices(request: Request) -> VoicesResponse:
        voices = store.list()
        warnings: list[str] = []
        for voice in voices:
            if voice.state not in {"created", "training"}:
                continue
            with refresh_lock:
                if voice.id in refreshing:
                    continue
                refreshing.add(voice.id)
            try:
                updated = request.app.state.fish.get_voice(voice, timeout=5.0)
                # Update-only: a concurrent delete must not be undone by a stale snapshot.
                store.update(updated)
            except AppError as error:
                warnings.append(error.message)
            finally:
                with refresh_lock:
                    refreshing.discard(voice.id)
        voices = store.list()
        warning = "；".join(warnings) if warnings else None
        return VoicesResponse(voices=voices, warning=warning)

    @application.delete("/api/voices/{voice_id}", status_code=204)
    def delete_voice(voice_id: str) -> Response:
        voice = store.get(voice_id)
        if voice is None:
            raise AppError(404, "找不到这个声音。")
        # 只删除本地记录，不调用 Fish Audio 删除上游声音
        store.delete(voice_id)
        return Response(status_code=204)

    @application.post("/api/tts", response_class=Response)
    def synthesize(request: Request, body: TTSRequest) -> Response:
        voice = store.get(body.voice_id)
        if voice is None:
            raise AppError(404, "找不到这个声音，请刷新声音列表。")
        if voice.state != "trained":
            raise AppError(409, "这个声音尚未就绪或克隆失败，请先刷新声音状态。")
        audio = request.app.state.fish.synthesize(voice_id=voice.id, text=body.text)
        return Response(
            content=audio,
            media_type="audio/mpeg",
            headers={
                "Content-Disposition": 'attachment; filename="speech.mp3"',
                "Cache-Control": "no-store",
            },
        )

    @application.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    application.mount("/static", StaticFiles(directory=STATIC_DIR, check_dir=False), name="static")
    return application


app = create_app()
