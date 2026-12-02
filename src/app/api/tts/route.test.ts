const { storeMock, fishMock, assertLocalWriteMock } = vi.hoisted(() => ({
  storeMock: { get: vi.fn() },
  fishMock: { synthesize: vi.fn() },
  assertLocalWriteMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/lib/fish", () => ({ getFishClient: () => fishMock }));
vi.mock("@/lib/request-guard", () => ({ assertLocalWrite: assertLocalWriteMock }));

import { POST } from "./route";
import type { Voice } from "@/lib/types";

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
});