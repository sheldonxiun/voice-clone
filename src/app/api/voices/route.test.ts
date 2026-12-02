const { storeMock, fishMock, assertLocalWriteMock, assertLocalHostMock } = vi.hoisted(() => ({
  storeMock: {
    list: vi.fn(),
    get: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  fishMock: {
    createVoice: vi.fn(),
    getVoice: vi.fn(),
    synthesize: vi.fn(),
  },
  assertLocalWriteMock: vi.fn(),
  assertLocalHostMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/lib/fish", () => ({ getFishClient: () => fishMock }));
vi.mock("@/lib/request-guard", () => ({
  assertLocalWrite: assertLocalWriteMock,
  assertLocalHost: assertLocalHostMock,
}));

import { GET, POST } from "./route";
import type { Voice } from "@/lib/types";

const voice: Voice = { id: "voice-1", name: "旁白", state: "created" };
const url = "http://127.0.0.1:3000/api/voices";

function cloneRequest(name: string, file: File): Request {
  const form = new FormData();
  form.set("name", name);
  form.set("audio", file);
  return new Request(url, { method: "POST", body: form });
}

beforeEach(() => {
  vi.clearAllMocks();
  storeMock.insert.mockResolvedValue(undefined);
  storeMock.update.mockResolvedValue(true);
  assertLocalWriteMock.mockReturnValue(undefined);
  assertLocalHostMock.mockReturnValue({ hostname: "127.0.0.1", port: "3000" });
});

describe("POST /api/voices", () => {
  it("创建成功后返回 201 与声音记录", async () => {
    fishMock.createVoice.mockResolvedValue(voice);
    storeMock.insert.mockResolvedValue(undefined);
    const file = new File([new Uint8Array([1, 2, 3])], "sample.WAV", {
      type: "audio/wav",
    });

    const response = await POST(cloneRequest("  旁白  ", file));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(voice);
    expect(assertLocalWriteMock).toHaveBeenCalledTimes(1);
    expect(fishMock.createVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "旁白",
        filename: "reference.wav",
        contentType: "audio/wav",
        file: expect.any(File),
      }),
    );
    expect(storeMock.insert).toHaveBeenCalledWith(voice);
  });

  it("扩展名不支持时返回 422 且不调用上游", async () => {
    const file = new File([new Uint8Array([1])], "sample.txt", {
      type: "text/plain",
    });

    const response = await POST(cloneRequest("旁白", file));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("WAV");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("Content-Length 超过 51 MiB 时直接返回 413", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: { "content-length": String(51 * 1024 * 1024 + 1) },
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("本地保存失败时返回 500 并提示声音 ID", async () => {
    fishMock.createVoice.mockResolvedValue(voice);
    storeMock.insert.mockRejectedValue(new Error("disk full"));
    const file = new File([new Uint8Array([1])], "sample.mp3", {
      type: "audio/mpeg",
    });

    const response = await POST(cloneRequest("旁白", file));

    expect(response.status).toBe(500);
    const detail = (await response.json()).detail as string;
    expect(detail).toContain("voice-1");
    expect(detail).toContain("不要重复克隆");
    expect(detail).not.toContain("disk full");
  });
});

describe("GET /api/voices", () => {
  it("并发刷新同一声音只调用一次上游，并更新已有记录", async () => {
    let current: Voice = voice;
    storeMock.list.mockImplementation(() => [current]);
    storeMock.update.mockImplementation((next: Voice) => {
      current = next;
      return true;
    });
    fishMock.getVoice.mockImplementation(
      () =>
        new Promise<Voice>((resolve) =>
          setTimeout(() => resolve({ ...voice, state: "trained" }), 20),
        ),
    );

    const [first, second] = await Promise.all([
      GET(new Request(url)),
      GET(new Request(url)),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(fishMock.getVoice).toHaveBeenCalledTimes(1);
    expect(fishMock.getVoice).toHaveBeenCalledWith(voice, 5000);
    expect(storeMock.update).toHaveBeenCalledWith({ ...voice, state: "trained" });
    expect(await first.json()).toEqual({ voices: [{ ...voice, state: "trained" }], warning: null });
    expect(second.headers.get("cache-control")).toBe("no-store");
  });

  it("单个刷新失败汇总为 warning 并仍返回列表", async () => {
    storeMock.list.mockResolvedValue([voice]);
    fishMock.getVoice.mockRejectedValue(new Error("boom"));

    const response = await GET(new Request(url));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.warning).toContain("刷新声音状态失败");
    expect(body.voices).toEqual([voice]);
  });

  it("update 返回 false 时不追加记录", async () => {
    storeMock.list.mockResolvedValue([voice]);
    storeMock.update.mockResolvedValue(false);
    fishMock.getVoice.mockResolvedValue({ ...voice, state: "training" });

    const response = await GET(new Request(url));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.voices).toEqual([voice]);
    expect(storeMock.insert).not.toHaveBeenCalled();
  });
});