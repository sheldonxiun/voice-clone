import {
  audioFormatFromFilename,
  MAX_AUDIO_DURATION_SECONDS,
  MIN_AUDIO_DURATION_SECONDS,
  readAudioDuration,
} from "@voice-clone/shared/audio-duration";
import { readLimitedBody } from "@voice-clone/shared/body-limit";
import { getVoiceStore } from "@/server/db";
import { AppError, errorResponse } from "@voice-clone/shared/errors";
import { getFishClient } from "@/server/fish";
import { assertLocalHost, assertLocalWrite } from "@/server/request-guard";
import {
  DUPLICATE_NAME_MESSAGE,
  hasDuplicateVoiceName,
  normalizeVoiceName,
  validateVoiceName,
  voiceNameKey,
} from "@voice-clone/shared/voice-name";
import type { Voice, VoicesResponse } from "@voice-clone/shared/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 51 * 1024 * 1024;
const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const REFRESH_TIMEOUT_MS = 5000;
const REFRESH_BUDGET_MS = 8000;
const REFRESH_MIN_SLICE_MS = 250;

const AUDIO_TYPES = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
} as const;

// Module-level single-flight: 同一声音的刷新在进程内只允许一个在途请求。
let nextRefreshId: string | undefined;
const creatingNames = new Set<string>();
const refreshing = new Set<string>();

function requestTooLarge(): AppError {
  return new AppError(413, "上传请求过大，请选择不超过 50 MiB 的音频后重试。");
}

function declaredLengthTooLarge(request: Request): boolean {
  const raw = request.headers.get("content-length");
  if (!raw) {
    return false;
  }
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    return false;
  }
  return Number(value) > MAX_REQUEST_BYTES;
}

export async function POST(request: Request): Promise<Response> {
  let reservedName: string | undefined;
  try {
    assertLocalWrite(request);
    if (declaredLengthTooLarge(request)) {
      throw requestTooLarge();
    }

    const body = await readLimitedBody(request, MAX_REQUEST_BYTES);
    let form: FormData;
    try {
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      form = await new Request(request.url, {
        method: "POST",
        headers,
        body: new Blob([body.buffer as ArrayBuffer]),
      }).formData();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(422, "无法读取上传内容，请重新选择音频后重试。");
    }

    const rawName = form.get("name");
    const name = normalizeVoiceName(typeof rawName === "string" ? rawName : "");
    const nameError = validateVoiceName(name);
    if (nameError) {
      throw new AppError(422, nameError);
    }
    const key = voiceNameKey(name);
    if (creatingNames.has(key)) throw new AppError(409, DUPLICATE_NAME_MESSAGE);
    creatingNames.add(key);
    reservedName = key;
    if (hasDuplicateVoiceName(name, await getVoiceStore().list())) {
      throw new AppError(409, DUPLICATE_NAME_MESSAGE);
    }

    const audioFiles = form.getAll("audio");
    if (audioFiles.length !== 1 || !(audioFiles[0] instanceof File)) {
      throw new AppError(422, "每次只能上传一个 MP3 或 WAV 音频文件。");
    }
    const audio = audioFiles[0];

    const format = audioFormatFromFilename(audio.name);
    if (!format) {
      throw new AppError(422, "仅支持 MP3 和 WAV 格式，请重新选择音频。");
    }
    const contentType = AUDIO_TYPES[format];
    if (audio.size === 0) {
      throw new AppError(422, "音频文件不能为空。");
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      throw new AppError(413, "音频文件不能超过 50 MiB。");
    }

    let duration: number | null;
    try {
      duration = readAudioDuration(new Uint8Array(await audio.arrayBuffer()), format);
    } catch {
      duration = null;
    }
    if (duration === null) {
      throw new AppError(422, "无法读取音频时长，请上传有效的 MP3 或 WAV 文件。");
    }
    if (
      duration < MIN_AUDIO_DURATION_SECONDS ||
      duration > MAX_AUDIO_DURATION_SECONDS
    ) {
      throw new AppError(
        422,
        `参考音频时长需在 30–90 秒之间（当前约 ${Math.round(duration)} 秒）。`,
      );
    }

    // 上游已成功后绝不再重试；失败时由 fish 客户端给出“结果不确定”的提示。
    const voice = await getFishClient().createVoice({
      name,
      file: audio,
      filename: `reference.${format}`,
      contentType,
    });
    const savedVoice: Voice = { ...voice, createdAt: new Date().toISOString() };

    try {
      await getVoiceStore().insert(savedVoice);
    } catch {
      throw new AppError(
        500,
        `声音已在 Fish Audio 创建，但本地保存失败。声音 ID：${voice.id}。请检查数据目录写入权限并保留此 ID，不要重复克隆。`,
      );
    }

    return Response.json(savedVoice, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  } finally {
    if (reservedName !== undefined) creatingNames.delete(reservedName);
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    assertLocalHost(request);
    const store = getVoiceStore();
    const fish = getFishClient();
    const voices = await store.list();
    const warnings: string[] = [];
    const deadline = Date.now() + REFRESH_BUDGET_MS;
    let budgetExhausted = false;

    const start = Math.max(0, voices.findIndex((voice) => voice.id === nextRefreshId));
    for (let offset = 0; offset < voices.length; offset++) {
      const voice = voices[(start + offset) % voices.length];
      if (voice.state !== "created" && voice.state !== "training") {
        continue;
      }
      if (refreshing.has(voice.id)) {
        continue;
      }
      const remaining = deadline - Date.now();
      if (remaining < REFRESH_MIN_SLICE_MS) {
        nextRefreshId = voice.id;
        budgetExhausted = true;
        break;
      }
      // 检查与加入在同一同步段内完成，避免并发请求重复调用上游。
      refreshing.add(voice.id);
      try {
        const updated = await fish.getVoice(
          voice,
          Math.min(REFRESH_TIMEOUT_MS, remaining),
        );
        // update-only：并发删除后不得用旧快照复活记录。
        await store.update(updated);
      } catch (error) {
        warnings.push(
          error instanceof AppError ? error.message : "刷新声音状态失败，请稍后重试。",
        );
      } finally {
        refreshing.delete(voice.id);
      }
    }

    if (budgetExhausted) {
      warnings.push("部分声音状态未及时刷新，请稍后重新刷新。");
    }

    const latest = await store.list();
    const body: VoicesResponse = {
      voices: latest,
      warning: warnings.length > 0 ? warnings.join("；") : null,
    };
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
