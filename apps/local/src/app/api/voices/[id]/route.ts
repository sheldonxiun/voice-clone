import { getVoiceStore } from "@/server/db";
import { AppError, errorResponse } from "@voice-clone/shared/errors";
import { getFishClient } from "@/server/fish";
import { assertLocalWrite } from "@/server/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertLocalWrite(request);
    const { id } = await context.params;
    const store = getVoiceStore();
    const voice = await store.get(id);
    if (!voice) {
      throw new AppError(404, "找不到这个声音。");
    }
    // 先删除上游，避免本地记录消失后留下无法再管理的私有声音。
    await getFishClient().deleteVoice(voice.id);
    const deleted = await store.delete(id);
    if (!deleted) {
      throw new AppError(404, "找不到这个声音。");
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
