const { storeMock, assertLocalWriteMock } = vi.hoisted(() => ({
  storeMock: { delete: vi.fn() },
  assertLocalWriteMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/lib/request-guard", () => ({ assertLocalWrite: assertLocalWriteMock }));

import { DELETE } from "./route";

const url = "http://127.0.0.1:3000/api/voices/voice-1";

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  assertLocalWriteMock.mockReturnValue(undefined);
});

describe("DELETE /api/voices/[id]", () => {
  it("删除成功返回 204 空响应且只删本地", async () => {
    storeMock.delete.mockReturnValue(true);

    const response = await DELETE(new Request(url, { method: "DELETE" }), context("voice-1"));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(storeMock.delete).toHaveBeenCalledWith("voice-1");
    expect(assertLocalWriteMock).toHaveBeenCalledTimes(1);
  });

  it("记录不存在返回 404", async () => {
    storeMock.delete.mockReturnValue(false);

    const response = await DELETE(new Request(url, { method: "DELETE" }), context("missing"));

    expect(response.status).toBe(404);
    expect((await response.json()).detail).toContain("找不到");
  });
});