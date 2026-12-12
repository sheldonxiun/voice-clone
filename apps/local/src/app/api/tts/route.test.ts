const { storeMock, fishMock, assertLocalWriteMock } = vi.hoisted(() => ({
  storeMock: { get: vi.fn() },
  fishMock: { synthesize: vi.fn() },
  assertLocalWriteMock: vi.fn(),
}));

vi.mock("@/server/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/server/fish", () => ({ getFishClient: () => fishMock }));
vi.mock("@/server/request-guard", () => ({ assertLocalWrite: assertLocalWriteMock }));

import { POST } from "./route";
import type { Voice } from "@voice-clone/shared/types";

const url = "http://127.0.0.1:3000/api/tts";

function ttsRequest(body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  assertLocalWriteMock.mockReturnValue(undefined);
});

describe("POST /api/tts", () => {
  it("声音未就绪返回 409 且不调用上游", async () => {
    const voice: Voice = { id: "voice-1", name: "旁白", state: "training" };
    storeMock.get.mockResolvedValue(voice);

    const response = await POST(ttsRequest({ voice_id: "voice-1", text: "你好" }));

    expect(response.status).toBe(409);
    expect(fishMock.synthesize).not.toHaveBeenCalled();
  });

  it("合成成功返回 MP3 与下载头", async () => {
    const voice: Voice = { id: "voice-1", name: "旁白", state: "trained" };
    storeMock.get.mockResolvedValue(voice);
    fishMock.synthesize.mockResolvedValue(new Uint8Array([0xff, 0xfb, 0x90]));

    const response = await POST(ttsRequest({ voice_id: " voice-1 ", text: "  你好  " }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="speech.mp3"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([0xff, 0xfb, 0x90]),
    );
    expect(fishMock.synthesize).toHaveBeenCalledWith("voice-1", "你好");
  });

  it("文本超过 5000 字符返回 422", async () => {
    const response = await POST(ttsRequest({ voice_id: "voice-1", text: "a".repeat(5001) }));

    expect(response.status).toBe(422);
    expect(storeMock.get).not.toHaveBeenCalled();
  });

  it("多余字段返回 422", async () => {
    const response = await POST(
      ttsRequest({ voice_id: "voice-1", text: "你好", extra: true }),
    );

    expect(response.status).toBe(422);
    expect(storeMock.get).not.toHaveBeenCalled();
  });

  it("声音不存在返回 404", async () => {
    storeMock.get.mockResolvedValue(null);

    const response = await POST(ttsRequest({ voice_id: "missing", text: "你好" }));

    expect(response.status).toBe(404);
  });

  it("声明超过 64 KiB 时在读取请求体前返回 413", async () => {
    const request = new Request(url, {
      method: "POST", body: "{}", headers: { "content-length": String(64 * 1024 + 1) },
    });
    expect((await POST(request)).status).toBe(413);
    expect(request.bodyUsed).toBe(false);
    expect(storeMock.get).not.toHaveBeenCalled();
    expect(fishMock.synthesize).not.toHaveBeenCalled();
  });

  it.each([undefined, "1"])("实际超限时返回 413 并取消流，不信任 Content-Length=%s", async (declared) => {
    const cancel = vi.fn();
    let chunks = 0;
    const request = new Request(url, {
      method: "POST",
      headers: declared ? { "content-length": declared } : {},
      body: new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(32 * 1024));
          chunks += 1;
        },
        cancel,
      }, { highWaterMark: 0 }),
      duplex: "half",
    } as RequestInit);
    const response = await POST(request);
    expect(response.status).toBe(413);
    expect((await response.json()).detail).toContain("64 KiB");
    expect(chunks).toBe(3);
    expect(cancel).toHaveBeenCalledOnce();
    expect(request.body?.locked).toBe(false);
    expect(storeMock.get).not.toHaveBeenCalled();
    expect(fishMock.synthesize).not.toHaveBeenCalled();
  });

  it("接受 5000 字符的 JSON 转义中文文本", async () => {
    storeMock.get.mockResolvedValue({ id: "voice-1", name: "旁白", state: "trained" });
    fishMock.synthesize.mockResolvedValue(new Uint8Array([0xff, 0xfb, 0x90]));
    const response = await POST(new Request(url, {
      method: "POST", body: '{"voice_id":"voice-1","text":"' + "\\u4f60".repeat(5000) + '"}',
    }));
    expect(response.status).toBe(200);
    expect(fishMock.synthesize).toHaveBeenCalledWith("voice-1", "你".repeat(5000));
  });

  it.each(["", "{invalid"])("非法 JSON 保持返回 422：%s", async (body) => {
    expect((await POST(new Request(url, { method: "POST", body }))).status).toBe(422);
    expect(storeMock.get).not.toHaveBeenCalled();
  });

  it("读取失败返回安全的 422 提示", async () => {
    const request = new Request(url, {
      method: "POST",
      body: new ReadableStream({ start(controller) { controller.error(new Error("private input")); } }),
      duplex: "half",
    } as RequestInit);
    const response = await POST(request);
    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("请检查输入");
    expect(storeMock.get).not.toHaveBeenCalled();
  });
});
