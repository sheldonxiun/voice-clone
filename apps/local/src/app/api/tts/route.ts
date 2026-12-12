import { getVoiceStore } from "@/server/db";
import { readLimitedBody } from "@voice-clone/shared/body-limit";
import { AppError, errorResponse } from "@voice-clone/shared/errors";
import { getFishClient } from "@/server/fish";
import { assertLocalWrite } from "@/server/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVALID_INPUT = "请检查输入：声音 ID 不能为空，文本限 1–5,000 字符。";
// 足以容纳 5,000 个 JSON 转义字符，同时限制解析前的内存分配。
const MAX_REQUEST_BYTES = 64 * 1024;
const SIZE_ERROR = "合成请求不能超过 64 KiB，请缩短文本后重试。";

function readBody(payload: unknown): { voiceId: string; text: string } {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError(422, INVALID_INPUT);
  }
  const keys = Object.keys(payload);
  if (keys.some((key) => key !== "voice_id" && key !== "text")) {
    throw new AppError(422, INVALID_INPUT);
  }
  const record = payload as Record<string, unknown>;
  const voiceId = typeof record.voice_id === "string" ? record.voice_id.trim() : "";
  const text = typeof record.text === "string" ? record.text.trim() : "";
  if (!voiceId || text.length < 1 || text.length > 5000) {
    throw new AppError(422, INVALID_INPUT);
  }
  return { voiceId, text };
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertLocalWrite(request);

    const declaredLength = request.headers.get("content-length")?.trim();
    if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_REQUEST_BYTES) {
      throw new AppError(413, SIZE_ERROR);
    }
    const body = await readLimitedBody(request, MAX_REQUEST_BYTES, {
      size: SIZE_ERROR,
      read: INVALID_INPUT,
    });

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new AppError(422, INVALID_INPUT);
    }
    const { voiceId, text } = readBody(payload);

    const voice = await getVoiceStore().get(voiceId);
    if (!voice) {
      throw new AppError(404, "找不到这个声音，请刷新声音列表。");
    }
    if (voice.state !== "trained") {
      throw new AppError(409, "这个声音尚未就绪或克隆失败，请先刷新声音状态。");
    }

    const audio = await getFishClient().synthesize(voice.id, text);
    return new Response(new Uint8Array(audio), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Disposition": 'attachment; filename="speech.mp3"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
