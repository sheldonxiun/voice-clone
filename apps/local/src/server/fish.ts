import { FormData, ProxyAgent, fetch as undiciFetch } from "undici";
import type { Dispatcher, RequestInit as UndiciRequestInit } from "undici";

import { getFishSettings, type FishSettings } from "@/server/config";
import { AppError } from "@voice-clone/shared/errors";
import { normalizeState, type Voice } from "@voice-clone/shared/types";

export interface FishFetchInit extends Omit<RequestInit, "body"> {
  body?: BodyInit | FormData | null;
  dispatcher?: Dispatcher;
}

export type FetchLike = (url: string, init?: FishFetchInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 180_000;
const VOICE_STATUS_TIMEOUT_MS = 5_000;

const MISSING_KEY_MESSAGE = "尚未配置 FISH_API_KEY，请在服务端配置后重启服务。";
const TIMEOUT_MESSAGE = "Fish Audio 请求超时，请稍后手动重试。";
const CONNECTION_MESSAGE = "无法连接 Fish Audio，请检查网络和服务端代理配置。";
const INVALID_VOICE_MESSAGE = "Fish Audio 返回了无效的声音信息，请稍后重试。";
const MISMATCHED_VOICE_MESSAGE = "Fish Audio 返回的声音信息不匹配，请稍后重试。";
const INVALID_AUDIO_MESSAGE = "Fish Audio 未返回有效的 MP3 音频，请稍后重试。";
const UNCERTAIN_CREATE_MESSAGE =
  "无法确认声音创建结果。可能已创建声音，请先到 Fish Audio 检查，避免重复克隆。";

const UPSTREAM_MESSAGES: Record<number, string> = {
  400: "Fish Audio 拒绝了请求，请检查音频、文字或声音状态。",
  401: "Fish Audio API 密钥无效，请检查服务端配置。",
  402: "Fish Audio 余额或免费额度不足，请检查账户和模型配置。",
  403: "没有访问该声音的权限，请检查 API 密钥与声音归属。",
  404: "Fish Audio 中的声音不存在，请重新创建声音。",
  413: "参考音频超过 Fish Audio 允许的大小，请缩短后重试。",
  422: "Fish Audio 无法处理该音频或文本，请检查输入内容。",
  429: "Fish Audio 请求过于频繁，请稍后手动重试。",
};

const ALLOWED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/x-mp3",
  "application/octet-stream",
]);

function createDefaultFetcher(proxy: string | null): FetchLike {
  const dispatcher = proxy ? new ProxyAgent(proxy) : null;
  return async (url, init) => {
    const requestInit = {
      ...init,
      ...(dispatcher ? { dispatcher } : {}),
    } as UndiciRequestInit;
    const response = await undiciFetch(url, requestInit);
    return response as unknown as Response;
  };
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof AppError || typeof error !== "object" || error === null) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  if (name === "TimeoutError" || name === "AbortError") {
    return true;
  }
  const cause = (error as { cause?: unknown }).cause;
  return cause !== undefined && isTimeoutError(cause);
}

function mapUpstreamError(status: number): AppError {
  if (status === 422) {
    return new AppError(400, UPSTREAM_MESSAGES[422]);
  }
  if (status === 504) {
    return new AppError(504, "Fish Audio 服务返回超时（HTTP 504）。");
  }
  const message = UPSTREAM_MESSAGES[status];
  if (message) {
    return new AppError(status, message);
  }
  return new AppError(502, `Fish Audio 服务暂时不可用（HTTP ${status}）。`);
}

async function parseVoice(response: Response, name: string): Promise<Voice> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (isTimeoutError(error)) throw new AppError(504, TIMEOUT_MESSAGE);
    throw new AppError(502, INVALID_VOICE_MESSAGE);
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError(502, INVALID_VOICE_MESSAGE);
  }
  const record = payload as Record<string, unknown>;
  const id = record["_id"];
  if (typeof id !== "string" || !id.trim()) {
    throw new AppError(502, INVALID_VOICE_MESSAGE);
  }
  return { id, name, state: normalizeState(record["state"]) };
}

function mediaTypeOf(response: Response): string {
  return (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
}

export class FishClient {
  private readonly settings: FishSettings;
  private readonly fetcher: FetchLike;
  private readonly baseUrl: string;

  constructor(settings: FishSettings, fetcher?: FetchLike) {
    this.settings = settings;
    this.baseUrl = settings.baseUrl.replace(/\/+$/, "");
    this.fetcher = fetcher ?? createDefaultFetcher(settings.proxy);
  }

  async createVoice(input: {
    name: string;
    file: File;
    filename: string;
    contentType: string;
  }): Promise<Voice> {
    try {
      const form = new FormData();
      form.append("type", "tts");
      form.append("title", input.name);
      form.append("visibility", "private");
      form.append("train_mode", "fast");
      const upload =
        input.file.type === input.contentType
          ? input.file
          : input.file.slice(0, input.file.size, input.contentType);
      form.append("voices", upload, input.filename);
      const response = await this.request("/model", { method: "POST", body: form });
      return await parseVoice(response, input.name);
    } catch (error) {
      if (error instanceof AppError && (error.status === 502 || error.status === 504)) {
        throw new AppError(error.status, `${error.message} ${UNCERTAIN_CREATE_MESSAGE}`);
      }
      throw error;
    }
  }

  async getVoice(voice: Voice, timeoutMs: number = VOICE_STATUS_TIMEOUT_MS): Promise<Voice> {
    const response = await this.request(
      `/model/${encodeURIComponent(voice.id)}`,
      { method: "GET" },
      timeoutMs,
    );
    const result = await parseVoice(response, voice.name);
    if (result.id !== voice.id) {
      throw new AppError(502, MISMATCHED_VOICE_MESSAGE);
    }
    return result;
  }

  async deleteVoice(voiceId: string): Promise<void> {
    try {
      const response = await this.request(`/model/${encodeURIComponent(voiceId)}`, {
        method: "DELETE",
      });
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      // 上游已经不存在时，仍允许清理本地记录。
      if (error instanceof AppError && error.status === 404) return;
      throw error;
    }
  }

  async synthesize(voiceId: string, text: string): Promise<Uint8Array> {
    const response = await this.request("/v1/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, reference_id: voiceId, format: "mp3" }),
    });
    if (!ALLOWED_AUDIO_TYPES.has(mediaTypeOf(response))) {
      await response.body?.cancel().catch(() => undefined);
      throw new AppError(502, INVALID_AUDIO_MESSAGE);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (isTimeoutError(error)) throw new AppError(504, TIMEOUT_MESSAGE);
      throw new AppError(502, INVALID_AUDIO_MESSAGE);
    }
    if (bytes.length === 0 || !isMp3(bytes)) {
      throw new AppError(502, INVALID_AUDIO_MESSAGE);
    }
    return bytes;
  }

  private async request(
    path: string,
    init: FishFetchInit = {},
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<Response> {
    if (!this.settings.apiKey) {
      throw new AppError(503, MISSING_KEY_MESSAGE);
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.settings.apiKey}`);
    headers.set("model", this.settings.model);

    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (isTimeoutError(error)) {
        throw new AppError(504, TIMEOUT_MESSAGE);
      }
      throw new AppError(502, CONNECTION_MESSAGE);
    }

    if (response.status >= 200 && response.status < 300) {
      return response;
    }
    await response.body?.cancel().catch(() => undefined);
    throw mapUpstreamError(response.status);
  }
}

export function isMp3(bytes: Uint8Array): boolean {
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return true;
  }
  return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
}

let sharedClient: FishClient | null = null;

export function getFishClient(): FishClient {
  sharedClient ??= new FishClient(getFishSettings());
  return sharedClient;
}

export function resetFishClientForTests(): void {
  sharedClient = null;
}
