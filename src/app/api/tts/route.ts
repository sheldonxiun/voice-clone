import { getVoiceStore } from "@/lib/db";
import { AppError, errorResponse } from "@/lib/errors";
import { getFishClient } from "@/lib/fish";
import { assertLocalWrite } from "@/lib/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVALID_INPUT = "请检查输入：声音 ID 不能为空，文本限 1–5,000 字符。";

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

    let payload: unknown;
    try {
      payload = await request.json();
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
