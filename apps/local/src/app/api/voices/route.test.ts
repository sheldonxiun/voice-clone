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

vi.mock("@/server/db", () => ({ getVoiceStore: () => storeMock }));
vi.mock("@/server/fish", () => ({ getFishClient: () => fishMock }));
vi.mock("@/server/request-guard", () => ({
  assertLocalWrite: assertLocalWriteMock,
  assertLocalHost: assertLocalHostMock,
}));

import { GET, POST } from "./route";
import { makeMp3, makeWav } from "@test/fixtures/audio-fixtures";
import type { Voice } from "@voice-clone/shared/types";

const voice: Voice = { id: "voice-1", name: "旁白", state: "created" };
const url = "http://127.0.0.1:3000/api/voices";

function cloneRequest(name: string, files: File[]): Request {
  const form = new FormData();
  form.set("name", name);
  for (const file of files) form.append("audio", file);
  return new Request(url, { method: "POST", body: form });
}

function audioFile(bytes: Uint8Array, name: string, type: string): File {
  const copy = bytes.slice();
  return new File([copy.buffer as ArrayBuffer], name, { type });
}

beforeEach(() => {
  vi.clearAllMocks();
  storeMock.list.mockResolvedValue([]);
  storeMock.insert.mockResolvedValue(undefined);
  storeMock.update.mockResolvedValue(true);
  assertLocalWriteMock.mockReturnValue(undefined);
  assertLocalHostMock.mockReturnValue({ hostname: "127.0.0.1", port: "3000" });
});

describe("POST /api/voices", () => {
  it("同名请求在第一个请求落库前返回 409", async () => {
    const saving = Promise.withResolvers<void>();
    fishMock.createVoice.mockResolvedValue(voice);
    storeMock.insert.mockReturnValueOnce(saving.promise);
    const file = audioFile(makeWav(30), "sample.wav", "audio/wav");
    const first = POST(cloneRequest("Voice", [file]));
    try {
      await vi.waitFor(() => expect(storeMock.insert).toHaveBeenCalledOnce());
      expect((await POST(cloneRequest(" ＶＯＩＣＥ ", [file]))).status).toBe(409);
      expect(fishMock.createVoice).toHaveBeenCalledOnce();
    } finally {
      saving.resolve();
    }
    expect((await first).status).toBe(201);
  });

  it.each([30, 90])("接受边界时长 %s 秒", async (seconds) => {
    fishMock.createVoice.mockResolvedValue(voice);
    const file = audioFile(makeWav(seconds), "sample.wav", "audio/wav");
    expect((await POST(cloneRequest("边界", [file]))).status).toBe(201);
  });

  it("创建成功后返回 201 与声音记录", async () => {
    fishMock.createVoice.mockResolvedValue(voice);
    storeMock.insert.mockResolvedValue(undefined);
    const file = audioFile(makeWav(60), "sample.WAV", "audio/wav");

    const response = await POST(cloneRequest("  旁白  ", [file]));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject(voice);
    expect(typeof body.createdAt).toBe("string");
    expect(assertLocalWriteMock).toHaveBeenCalledTimes(1);
    expect(fishMock.createVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "旁白",
        filename: "reference.wav",
        contentType: "audio/wav",
        file: expect.any(File),
      }),
    );
    expect(storeMock.insert).toHaveBeenCalledWith(
      expect.objectContaining({ ...voice, createdAt: expect.any(String) }),
    );
  });

  it("扩展名不支持时返回 422 且不调用上游", async () => {
    const file = new File([new Uint8Array([1])], "sample.txt", {
      type: "text/plain",
    });

    const response = await POST(cloneRequest("旁白", [file]));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("WAV");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("M4A 或 Opus 扩展名返回 422", async () => {
    for (const name of ["sample.m4a", "sample.opus"]) {
      const file = new File([new Uint8Array([1])], name, { type: "audio/mp4" });
      const response = await POST(cloneRequest("旁白", [file]));
      expect(response.status).toBe(422);
      expect((await response.json()).detail).toContain("MP3");
    }
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("一次上传多个音频文件时返回 422", async () => {
    const first = audioFile(makeWav(60), "a.wav", "audio/wav");
    const second = audioFile(makeWav(60), "b.wav", "audio/wav");

    const response = await POST(cloneRequest("旁白", [first, second]));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("一个");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("音频短于 30 秒时返回 422", async () => {
    const file = audioFile(makeWav(29.6), "short.wav", "audio/wav");

    const response = await POST(cloneRequest("旁白", [file]));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("30–90");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("音频长于 90 秒时返回 422", async () => {
    const file = audioFile(makeMp3(90.4), "long.mp3", "audio/mpeg");

    const response = await POST(cloneRequest("旁白", [file]));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("30–90");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("扩展名与实际格式不符时返回 422", async () => {
    const file = audioFile(makeWav(60), "fake.mp3", "audio/mpeg");

    const response = await POST(cloneRequest("旁白", [file]));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("无法读取音频时长");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("数据库中已有同名模型时返回 409", async () => {
    storeMock.list.mockResolvedValue([{ id: "voice-2", name: "旁白", state: "trained" }]);
    const file = audioFile(makeWav(60), "sample.wav", "audio/wav");

    const response = await POST(cloneRequest("  旁白  ", [file]));

    expect(response.status).toBe(409);
    expect((await response.json()).detail).toContain("同名");
    expect(fishMock.createVoice).not.toHaveBeenCalled();
  });

  it("大小写和全角差异也视为同名", async () => {
    storeMock.list.mockResolvedValue([{ id: "voice-2", name: "Voice 模型", state: "trained" }]);
    const file = audioFile(makeWav(60), "sample.wav", "audio/wav");

    const response = await POST(cloneRequest("  ｖｏｉｃｅ   模型 ", [file]));

    expect(response.status).toBe(409);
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
    const file = audioFile(makeWav(60), "sample.wav", "audio/wav");

    const response = await POST(cloneRequest("旁白", [file]));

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

  it("刷新预算耗尽后下一轮优先查询剩余声音", async () => {
    const voices = ["first", "second", "third"].map((id) => ({ ...voice, id }));
    storeMock.list.mockResolvedValue(voices);
    let now = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    fishMock.getVoice.mockImplementation(async (_voice: Voice, timeout: number) => {
      now += timeout;
      throw new Error("timeout");
    });
    try {
      await GET(new Request(url));
      await GET(new Request(url));
      expect(fishMock.getVoice.mock.calls.map(([item]) => item.id)).toEqual([
        "first", "second", "third", "first",
      ]);
    } finally {
      clock.mockRestore();
    }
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
