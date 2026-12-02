import { getVoiceStore } from "@/lib/db";
import { AppError, errorResponse } from "@/lib/errors";
import { assertLocalWrite } from "@/lib/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertLocalWrite(request);
    const { id } = await context.params;
    // 只删除本地记录，不调用 Fish Audio 删除上游声音。
    const deleted = await getVoiceStore().delete(id);
    if (!deleted) {
      throw new AppError(404, "找不到这个声音。");
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
