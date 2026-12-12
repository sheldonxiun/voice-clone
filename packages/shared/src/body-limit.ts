import { AppError } from "@voice-clone/shared/errors";

const SIZE_ERROR = "上传请求过大，请选择不超过 50 MiB 的音频后重试。";
const READ_ERROR = "无法读取上传内容，请重新选择音频后重试。";

/**
 * 按实际接收字节数限制请求体，不能只信任 Content-Length。
 * 返回合并后的字节数组；超过上限时立即取消流并抛出 413。
 */
export async function readLimitedBody(
  request: Request,
  maxBytes: number,
  messages: { size?: string; read?: string } = {},
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new AppError(500, "上传限制配置无效。");
  }
  if (!request.body) {
    return new Uint8Array();
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new AppError(413, messages.size ?? SIZE_ERROR);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(422, messages.read ?? READ_ERROR);
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
