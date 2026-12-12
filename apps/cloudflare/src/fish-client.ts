import { DEFAULT_FISH_API_BASE_URL, DEFAULT_FISH_MODEL, KNOWN_MODELS } from "@voice-clone/shared/fish-models";
import { AppError } from "@voice-clone/shared/errors";
import { normalizeState, type Voice } from "@voice-clone/shared/types";

export interface CloudFishEnv {
  FISH_API_KEY?: string;
  FISH_MODEL?: string;
  FISH_API_BASE_URL?: string;
  FISH_PROXY?: string;
}

const TIMEOUT = "Fish Audio 请求超时，请稍后手动重试。";
const CONNECTION = "无法连接 Fish Audio，请检查网络和服务端配置。";
const INVALID_AUDIO = "Fish Audio 未返回有效的 MP3 音频，请稍后重试。";
const INVALID_VOICE = "Fish Audio 返回了无效的声音信息，请稍后重试。";
const UNCERTAIN = "无法确认声音创建结果。可能已创建声音，请先到 Fish Audio 检查，避免重复克隆。";
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/x-mp3", "application/octet-stream"]);
const MESSAGES: Record<number, string> = {
  400: "Fish Audio 拒绝了请求，请检查音频、文字或声音状态。",
  401: "Fish Audio API 密钥无效，请检查服务端配置。",
  402: "Fish Audio 余额或免费额度不足，请检查账户和模型配置。",
  403: "没有访问该声音的权限，请检查 API 密钥与声音归属。",
  404: "Fish Audio 中的声音不存在，请重新创建声音。",
  413: "参考音频超过 Fish Audio 允许的大小，请缩短后重试。",
  422: "Fish Audio 无法处理该音频或文本，请检查输入内容。",
  429: "Fish Audio 请求过于频繁，请稍后手动重试。",
};

function isTimeout(error: unknown): boolean {
  const seen = new Set<object>();
  while (typeof error === "object" && error !== null && !seen.has(error)) {
    seen.add(error);
    const value = error as { name?: unknown; cause?: unknown };
    if (value.name === "AbortError" || value.name === "TimeoutError") return true;
    error = value.cause;
  }
  return false;
}

function readError(error: unknown, fallback: string): AppError {
  return new AppError(isTimeout(error) ? 504 : 502, isTimeout(error) ? TIMEOUT : fallback);
}

async function parseVoice(response: Response, name: string): Promise<Voice> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw readError(error, INVALID_VOICE);
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError(502, INVALID_VOICE);
  }
  const record = payload as Record<string, unknown>;
  if (typeof record._id !== "string" || !record._id.trim()) throw new AppError(502, INVALID_VOICE);
  return { id: record._id, name, state: normalizeState(record.state) };
}

export class CloudFishClient {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(env: CloudFishEnv, private readonly fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    if (env.FISH_PROXY?.trim()) throw new AppError(500, "Cloudflare 运行环境不支持 FISH_PROXY，请移除此配置。");
    this.apiKey = env.FISH_API_KEY?.trim() ?? "";
    this.model = env.FISH_MODEL?.trim() || DEFAULT_FISH_MODEL;
    if (!(KNOWN_MODELS as readonly string[]).includes(this.model)) {
      throw new AppError(500, "FISH_MODEL 不是支持的模型名称，请检查服务端配置。");
    }
    const raw = env.FISH_API_BASE_URL?.trim() || DEFAULT_FISH_API_BASE_URL;
    let url: URL;
    try { url = new URL(raw); } catch { throw new AppError(500, "FISH_API_BASE_URL 无效。"); }
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.search || url.hash) {
      throw new AppError(500, "FISH_API_BASE_URL 必须使用 HTTPS；本机模拟服务可使用 HTTP 回环地址。");
    }
    this.baseUrl = url.toString().replace(/\/+$/, "");
  }

  async createVoice(input: { name: string; file: File; filename: string; contentType: string }): Promise<Voice> {
    try {
      const form = new FormData();
      form.append("type", "tts");
      form.append("title", input.name);
      form.append("visibility", "private");
      form.append("train_mode", "fast");
      const file = input.file.type === input.contentType ? input.file : input.file.slice(0, input.file.size, input.contentType);
      form.append("voices", file, input.filename);
      return await parseVoice(await this.request("/model", { method: "POST", body: form }), input.name);
    } catch (error) {
      if (error instanceof AppError && error.status === 403) {
        throw new AppError(403, "Fish Audio 拒绝创建声音（HTTP 403）。请检查 API 密钥是否具有模型写入权限（models:write），并确认所属工作区允许创建声音；更新权限或更换密钥后再手动重试。");
      }
      if (error instanceof AppError && (error.status === 502 || error.status === 504)) {
        throw new AppError(error.status, `${error.message} ${UNCERTAIN}`);
      }
      throw error;
    }
  }

  async getVoice(voice: Voice, timeoutMs = 5_000): Promise<Voice> {
    const result = await parseVoice(await this.request(`/model/${encodeURIComponent(voice.id)}`, { method: "GET" }, timeoutMs), voice.name);
    if (result.id !== voice.id) throw new AppError(502, "Fish Audio 返回的声音信息不匹配，请稍后重试。");
    return result;
  }

  async deleteVoice(id: string): Promise<void> {
    try {
      const response = await this.request(`/model/${encodeURIComponent(id)}`, { method: "DELETE" });
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (error instanceof AppError && error.status === 404) return;
      throw error;
    }
  }

  async synthesize(id: string, text: string): Promise<ReadableStream<Uint8Array>> {
    const response = await this.request("/v1/tts", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, reference_id: id, format: "mp3" }),
    });
    const mime = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
    if (!AUDIO_TYPES.has(mime) || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new AppError(502, INVALID_AUDIO);
    }
    const reader = response.body.getReader();
    const pending: Uint8Array[] = [];
    const prefix = new Uint8Array(3);
    let count = 0;
    let ended = false;
    let cancelled = false;
    try {
      while (count < 3) {
        const result = await reader.read();
        if (result.done) { ended = true; break; }
        if (!result.value.length) continue;
        pending.push(result.value);
        const take = Math.min(3 - count, result.value.length);
        prefix.set(result.value.subarray(0, take), count);
        count += take;
        // MP3 帧头只需要两个字节，ID3 需要三个字节。
        if (count >= 2 && prefix[0] === 0xff && (prefix[1] & 0xe0) === 0xe0) break;
      }
      if (!((count >= 3 && prefix[0] === 0x49 && prefix[1] === 0x44 && prefix[2] === 0x33) ||
        (count >= 2 && prefix[0] === 0xff && (prefix[1] & 0xe0) === 0xe0))) {
        throw new AppError(502, INVALID_AUDIO);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
      if (error instanceof AppError) throw error;
      throw readError(error, INVALID_AUDIO);
    }
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const chunk = pending.shift();
        if (chunk) { controller.enqueue(chunk); return; }
        if (ended) { reader.releaseLock(); controller.close(); return; }
        try {
          const result = await reader.read();
          if (cancelled) return;
          if (result.done) { ended = true; reader.releaseLock(); controller.close(); }
          else controller.enqueue(result.value);
        } catch (error) {
          if (cancelled) return;
          ended = true;
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
          controller.error(readError(error, INVALID_AUDIO));
        }
      },
      async cancel(reason) {
        cancelled = true;
        pending.length = 0;
        ended = true;
        try { await reader.cancel(reason); } finally { reader.releaseLock(); }
      },
    }, { highWaterMark: 0 });
  }

  private async request(path: string, init: RequestInit, timeoutMs = 180_000): Promise<Response> {
    if (!this.apiKey) throw new AppError(503, "尚未配置 FISH_API_KEY，请在 Cloudflare 配置 Secret。");
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.apiKey}`);
    headers.set("model", this.model);
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    } catch (error) {
      throw readError(error, CONNECTION);
    }
    if (response.ok) return response;
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 504) throw new AppError(504, "Fish Audio 服务返回超时（HTTP 504）。");
    throw new AppError(response.status === 422 ? 400 : MESSAGES[response.status] ? response.status : 502,
      MESSAGES[response.status] ?? `Fish Audio 服务暂时不可用（HTTP ${response.status}）。`);
  }
}
