import { D1VoiceStore, type D1DatabaseLike } from "./d1-store";
import { CloudFishClient } from "./fish-client";
import {
  audioFormatFromFilename,
  MAX_AUDIO_DURATION_SECONDS,
  MIN_AUDIO_DURATION_SECONDS,
  readAudioFileDuration,
} from "@voice-clone/shared/audio-duration";
import { readLimitedBody } from "@voice-clone/shared/body-limit";
import { AppError, errorResponse } from "@voice-clone/shared/errors";
import type { Voice, VoicesResponse } from "@voice-clone/shared/types";
import { CLOUD_UPLOAD_POLICY } from "@voice-clone/shared/upload-policy";
import {
  normalizeVoiceName,
  validateVoiceName,
  voiceNameKey,
} from "@voice-clone/shared/voice-name";

export interface CloudApiEnv {
  DB: D1DatabaseLike;
  FISH_API_KEY?: string;
  FISH_MODEL?: string;
  FISH_API_BASE_URL?: string;
  FISH_PROXY?: string;
}

const UPLOAD_SIZE_ERROR = "上传请求过大，请选择不超过 50 MB 的音频后重试。";
const TTS_INPUT_ERROR = "请检查输入：声音 ID 不能为空，文本限 1–5,000 字符。";
const TTS_SIZE_ERROR = "合成请求不能超过 64 KiB，请缩短文本后重试。";
const REFRESH_BUDGET_MS = 8000;
const REFRESH_TIMEOUT_MS = 5000;
const REFRESH_MIN_SLICE_MS = 250;

// A native multipart parser retains the File. Limit each isolate to one upload
// while its bytes are alive; D1 claims still coordinate business state globally.
let uploadActive = false;

function checkDeclaredLength(request: Request, max: number, message: string): void {
  const raw = request.headers.get("content-length")?.trim();
  if (raw && /^\d+$/.test(raw) && Number(raw) > max) throw new AppError(413, message);
}

/** Pass bytes directly to the native multipart parser, without a merged body copy. */
async function uploadForm(request: Request): Promise<FormData> {
  checkDeclaredLength(request, CLOUD_UPLOAD_POLICY.maxRequestBytes, UPLOAD_SIZE_ERROR);
  let bytes = 0;
  let exceeded = false;
  const limited = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > CLOUD_UPLOAD_POLICY.maxRequestBytes) {
        exceeded = true;
        throw new AppError(413, UPLOAD_SIZE_ERROR);
      }
      controller.enqueue(chunk);
    },
  });
  try {
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    const init: RequestInit & { duplex: "half" } = {
      method: "POST", headers, body: request.body?.pipeThrough(limited), duplex: "half",
    };
    return await new Request(request.url, init).formData();
  } catch {
    if (exceeded) throw new AppError(413, UPLOAD_SIZE_ERROR);
    throw new AppError(422, "无法读取上传内容，请重新选择音频后重试。");
  }
}

async function createVoice(request: Request, store: D1VoiceStore, fish: CloudFishClient): Promise<Response> {
  const form = await uploadForm(request);
  const rawName = form.get("name");
  const name = normalizeVoiceName(typeof rawName === "string" ? rawName : "");
  const nameError = validateVoiceName(name);
  if (nameError) throw new AppError(422, nameError);
  const files = form.getAll("audio");
  if (files.length !== 1 || !(files[0] instanceof File)) {
    throw new AppError(422, "每次只能上传一个 MP3 或 WAV 音频文件。");
  }
  const audio = files[0];
  const format = audioFormatFromFilename(audio.name);
  if (!format) throw new AppError(422, "仅支持 MP3 和 WAV 格式，请重新选择音频。");
  if (audio.size === 0) throw new AppError(422, "音频文件不能为空。");
  if (audio.size > CLOUD_UPLOAD_POLICY.maxAudioBytes) {
    throw new AppError(413, "音频文件不能超过 50 MB。");
  }
  const duration = await readAudioFileDuration(audio, format);
  if (duration === null) throw new AppError(422, "无法读取音频时长，请上传有效的 MP3 或 WAV 文件。");
  if (duration < MIN_AUDIO_DURATION_SECONDS || duration > MAX_AUDIO_DURATION_SECONDS) {
    throw new AppError(422, `参考音频时长需在 30–90 秒之间（当前约 ${Math.round(duration)} 秒）。`);
  }

  const key = voiceNameKey(name);
  const owner = await store.claimName(name);
  if (owner === null) {
    throw new AppError(409, "已存在同名声音或创建占位；若此前结果不确定，请先核对 Fish Audio，避免重复克隆。");
  }
  let upstreamStarted = false;
  let upstreamSucceeded = false;
  try {
    await store.markCreating(key, owner);
    upstreamStarted = true;
    const voice = await fish.createVoice({
      name, file: audio, filename: `reference.${format}`,
      contentType: format === "wav" ? "audio/wav" : "audio/mpeg",
    });
    upstreamSucceeded = true;
    const saved: Voice = { ...voice, createdAt: new Date().toISOString() };
    try {
      await store.saveClaimed(saved, key, owner);
    } catch {
      throw new AppError(500,
        `声音已在 Fish Audio 创建，但云端保存失败。声音 ID：${voice.id}。请保留此 ID 并核对云端数据库，不要重复克隆。`);
    }
    return Response.json(saved, { status: 201 });
  } catch (error) {
    const definitelyRejected = error instanceof AppError && error.status >= 400 && error.status < 500;
    if (!upstreamSucceeded && (!upstreamStarted || definitelyRejected)) {
      await store.releaseClaim(key, owner).catch(() => undefined);
    }
    throw error;
  }
}

async function listVoices(store: D1VoiceStore, fish: CloudFishClient): Promise<Response> {
  const lease = await store.acquireRefresh();
  const warnings: string[] = [];
  if (lease) {
    let cursor = lease.cursor;
    try {
      const voices = await store.list();
      const deadline = Date.now() + REFRESH_BUDGET_MS;
      const start = Math.max(0, voices.findIndex((voice) => voice.id === cursor));
      cursor = null;
      for (let offset = 0; offset < voices.length; offset++) {
        const voice = voices[(start + offset) % voices.length];
        if (voice.state !== "created" && voice.state !== "training") continue;
        const remaining = deadline - Date.now();
        if (remaining < REFRESH_MIN_SLICE_MS) {
          cursor = voice.id;
          warnings.push("部分声音状态未及时刷新，请稍后重新刷新。");
          break;
        }
        try {
          const updated = await fish.getVoice(voice, Math.min(REFRESH_TIMEOUT_MS, remaining));
          await store.update(updated);
        } catch (error) {
          warnings.push(error instanceof AppError ? error.message : "刷新声音状态失败，请稍后重试。");
        }
      }
    } finally {
      await store.releaseRefresh(lease.owner, cursor).catch(() => {
        warnings.push("声音刷新锁未及时释放，请稍后重新刷新。");
      });
    }
  }
  const body: VoicesResponse = {
    voices: await store.list(), warning: warnings.length ? warnings.join("；") : null,
  };
  return Response.json(body);
}

async function deleteVoice(id: string, store: D1VoiceStore, fish: CloudFishClient): Promise<Response> {
  const voice = await store.get(id);
  if (!voice) throw new AppError(404, "找不到这个声音。");
  await fish.deleteVoice(voice.id);
  await store.delete(id);
  return new Response(null, { status: 204 });
}

async function synthesize(request: Request, store: D1VoiceStore, fish: CloudFishClient): Promise<Response> {
  checkDeclaredLength(request, 64 * 1024, TTS_SIZE_ERROR);
  const bytes = await readLimitedBody(request, 64 * 1024, { size: TTS_SIZE_ERROR, read: TTS_INPUT_ERROR });
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError(422, TTS_INPUT_ERROR);
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)
    || Object.keys(payload).some((key) => key !== "voice_id" && key !== "text")) {
    throw new AppError(422, TTS_INPUT_ERROR);
  }
  const record = payload as Record<string, unknown>;
  const id = typeof record.voice_id === "string" ? record.voice_id.trim() : "";
  const text = typeof record.text === "string" ? record.text.trim() : "";
  if (!id || !text || text.length > 5000) throw new AppError(422, TTS_INPUT_ERROR);
  const voice = await store.get(id);
  if (!voice) throw new AppError(404, "找不到这个声音，请刷新声音列表。");
  if (voice.state !== "trained") throw new AppError(409, "这个声音尚未就绪或克隆失败，请先刷新声音状态。");
  const stream = await fish.synthesize(voice.id, text);
  return new Response(stream, {
    headers: { "Content-Type": "audio/mpeg", "Content-Disposition": 'attachment; filename="speech.mp3"' },
  });
}

/** Authentication and the configured public origin are checked by the Worker entrypoint. */
export async function handleCloudApi(request: Request, env: CloudApiEnv): Promise<Response> {
  let response: Response;
  try {
    if (env.FISH_PROXY?.trim()) throw new AppError(500, "云端不支持 FISH_PROXY，请移除该配置。");
    const store = new D1VoiceStore(env.DB);
    const fish = new CloudFishClient(env);
    const path = new URL(request.url).pathname;
    if (path === "/api/voices" && request.method === "GET") response = await listVoices(store, fish);
    else if (path === "/api/voices" && request.method === "POST") {
      // Missing credentials are a definite local failure; never leave a creating claim.
      if (!env.FISH_API_KEY?.trim()) throw new AppError(503, "尚未配置 FISH_API_KEY，请在服务端配置后重试。");
      if (uploadActive) throw new AppError(429, "当前服务正在处理参考音频，请稍后手动重试。");
      uploadActive = true;
      try {
        response = await createVoice(request, store, fish);
      } finally {
        uploadActive = false;
      }
    }
    else if (path === "/api/tts" && request.method === "POST") response = await synthesize(request, store, fish);
    else if (/^\/api\/voices\/[^/]+$/.test(path) && request.method === "DELETE") {
      let id: string;
      try { id = decodeURIComponent(path.slice("/api/voices/".length)); }
      catch { throw new AppError(422, "声音 ID 无效。"); }
      response = await deleteVoice(id, store, fish);
    } else {
      response = Response.json({ detail: "找不到这个接口或请求方法不受支持。" }, { status: 404 });
    }
  } catch (error) {
    response = errorResponse(error);
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
