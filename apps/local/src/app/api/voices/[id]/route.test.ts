const { storeMock, fishMock, assertLocalWriteMock } = vi.hoisted(() => ({
  storeMock: { get: vi.fn(), delete: vi.fn() },
  fishMock: { deleteVoice: vi.fn() },
  assertLocalWriteMock: vi.fn(),
}));

vi.mock("@/server/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/server/fish", () => ({ getFishClient: () => fishMock }));
vi.mock("@/server/request-guard", () => ({ assertLocalWrite: assertLocalWriteMock }));

import { DELETE } from "./route";
import { AppError } from "@voice-clone/shared/errors";
import type { Voice } from "@voice-clone/shared/types";

const voice: Voice = { id: "voice-1", name: "测试声音", state: "trained" };
const url = "http://127.0.0.1:3000/api/voices/voice-1";

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  assertLocalWriteMock.mockReturnValue(undefined);
  storeMock.get.mockReturnValue(voice);
  storeMock.delete.mockReturnValue(true);
  fishMock.deleteVoice.mockResolvedValue(undefined);
});

describe("DELETE /api/voices/[id]", () => {
  it("删除成功返回 204，并同时删除 Fish Audio 与本地记录", async () => {
    const response = await DELETE(new Request(url, { method: "DELETE" }), context("voice-1"));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(fishMock.deleteVoice).toHaveBeenCalledWith("voice-1");
    expect(storeMock.delete).toHaveBeenCalledWith("voice-1");
    expect(assertLocalWriteMock).toHaveBeenCalledTimes(1);
  });

  it("记录不存在返回 404 且不调用上游", async () => {
    storeMock.get.mockReturnValue(null);

    const response = await DELETE(new Request(url, { method: "DELETE" }), context("missing"));

    expect(response.status).toBe(404);
    expect((await response.json()).detail).toContain("找不到");
    expect(fishMock.deleteVoice).not.toHaveBeenCalled();
    expect(storeMock.delete).not.toHaveBeenCalled();
  });

  it("上游删除失败时保留本地记录", async () => {
    fishMock.deleteVoice.mockRejectedValue(new AppError(502, "上游删除失败，请稍后重试。"));

    const response = await DELETE(new Request(url, { method: "DELETE" }), context("voice-1"));

    expect(response.status).toBe(502);
    expect((await response.json()).detail).toContain("上游删除失败");
    expect(storeMock.delete).not.toHaveBeenCalled();
  });

  it("上游已删除但本地记录消失时返回 404", async () => {
    storeMock.delete.mockReturnValue(false);

    const response = await DELETE(new Request(url, { method: "DELETE" }), context("voice-1"));

    expect(response.status).toBe(404);
    expect(fishMock.deleteVoice).toHaveBeenCalledWith("voice-1");
  });
});
