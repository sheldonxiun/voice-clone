import { handleCloudApi, type CloudApiEnv } from "./api";
import { AppError } from "@voice-clone/shared/errors";
import type { Voice } from "@voice-clone/shared/types";

const mocks = vi.hoisted(() => ({
  store: {
    list: vi.fn(), get: vi.fn(), update: vi.fn(), delete: vi.fn(), claimName: vi.fn(),
    markCreating: vi.fn(), releaseClaim: vi.fn(), saveClaimed: vi.fn(),
    acquireRefresh: vi.fn(), releaseRefresh: vi.fn(),
  },
  fish: { createVoice: vi.fn(), getVoice: vi.fn(), deleteVoice: vi.fn(), synthesize: vi.fn() },
  duration: vi.fn(),
}));

vi.mock("./d1-store", () => ({ D1VoiceStore: class { constructor() { return mocks.store; } } }));
vi.mock("./fish-client", () => ({ CloudFishClient: class { constructor() { return mocks.fish; } } }));
vi.mock("@voice-clone/shared/audio-duration", async (original) => ({
  ...await original<typeof import("@voice-clone/shared/audio-duration")>(), readAudioFileDuration: mocks.duration,
}));

const env = { DB: {}, FISH_API_KEY: "test-only" } as CloudApiEnv;
const voice: Voice = { id: "v1", name: "声音甲", state: "training" };

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://voice.example${path}`, init);
}

function upload(options: { name?: string; filename?: string; file?: Blob; multiple?: boolean } = {}): Request {
  const form = new FormData();
  form.append("name", options.name ?? "  声音甲  ");
  form.append("audio", options.file ?? new Blob(["fake-audio"]), options.filename ?? "sample.wav");
  if (options.multiple) form.append("audio", new Blob(["second"]), "second.wav");
  return request("/api/voices", { method: "POST", body: form });
}

function tts(body: unknown): Request {
  return request("/api/tts", { method: "POST", body: JSON.stringify(body) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.store.list.mockResolvedValue([]);
  mocks.store.get.mockResolvedValue(voice);
  mocks.store.claimName.mockResolvedValue("owner");
  mocks.store.markCreating.mockResolvedValue(undefined);
  mocks.store.releaseClaim.mockResolvedValue(undefined);
  mocks.store.saveClaimed.mockResolvedValue(undefined);
  mocks.store.acquireRefresh.mockResolvedValue(null);
  mocks.store.releaseRefresh.mockResolvedValue(undefined);
  mocks.fish.createVoice.mockResolvedValue(voice);
  mocks.fish.getVoice.mockImplementation(async (item: Voice) => item);
  mocks.fish.deleteVoice.mockResolvedValue(undefined);
  mocks.duration.mockResolvedValue(30);
});

afterEach(() => vi.restoreAllMocks());

it("验证完成后占位并创建，201 保留创建时间和 no-store", async () => {
  const response = await handleCloudApi(upload(), env);
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ...voice, createdAt: expect.any(String) });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.store.claimName).toHaveBeenCalledWith("声音甲");
  expect(mocks.store.markCreating).toHaveBeenCalledWith("声音甲", "owner");
  expect(mocks.fish.createVoice).toHaveBeenCalledWith(expect.objectContaining({
    name: "声音甲", filename: "reference.wav", contentType: "audio/wav", file: expect.any(File),
  }));
  expect(mocks.store.saveClaimed).toHaveBeenCalledWith(expect.objectContaining(voice), "声音甲", "owner");
});

it.each(["success", "upstream-error"])("上游等待期间拒绝独立名称并发上传，%s后恢复接收", async (outcome) => {
  const pending = Promise.withResolvers<Voice>();
  const entered = Promise.withResolvers<void>();
  mocks.fish.createVoice.mockImplementationOnce(() => {
    entered.resolve();
    return pending.promise;
  });
  const first = handleCloudApi(upload({ name: "第一个声音" }), env);
  await entered.promise;
  try {
    const second = await handleCloudApi(upload({ name: "完全不同的声音" }), env);
    expect(second.status).toBe(429);
    expect(second.headers.get("cache-control")).toBe("no-store");
    expect((await second.json()).detail).toContain("正在处理参考音频");
    expect(mocks.fish.createVoice).toHaveBeenCalledTimes(1);
    expect(mocks.duration).toHaveBeenCalledTimes(1);
    expect(mocks.store.claimName).toHaveBeenCalledTimes(1);
    expect(mocks.store.claimName).toHaveBeenCalledWith("第一个声音");
  } finally {
    if (outcome === "success") pending.resolve(voice);
    else pending.reject(new AppError(504, "结果不确定"));
  }
  expect((await first).status).toBe(outcome === "success" ? 201 : 504);
  // A different name is intentional: uncertain upstream outcomes keep their D1 claim.
  const third = await handleCloudApi(upload({ name: "结束后新声音" }), env);
  expect(third.status).toBe(201);
  expect(mocks.fish.createVoice).toHaveBeenCalledTimes(2);
  expect(mocks.store.claimName).toHaveBeenLastCalledWith("结束后新声音");
  expect(mocks.store.releaseClaim).not.toHaveBeenCalled();
});

it("表单校验失败也释放上传准入，不会永久处于忙状态", async () => {
  expect((await handleCloudApi(upload({ filename: "invalid.ogg" }), env)).status).toBe(422);
  expect((await handleCloudApi(upload(), env)).status).toBe(201);
  expect(mocks.fish.createVoice).toHaveBeenCalledTimes(1);
});

it.each([
  { name: " ", filename: "sample.wav" },
  { filename: "sample.ogg" },
  { multiple: true },
  { file: new Blob([]) },
])("拒绝非法音频表单而不占位或调用上游：%j", async (options) => {
  const response = await handleCloudApi(upload(options), env);
  expect(response.status).toBe(422);
  expect(mocks.store.claimName).not.toHaveBeenCalled();
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it.each([null, 29.99, 90.01])("拒绝无法识别或超出时长范围：%s", async (duration) => {
  mocks.duration.mockResolvedValue(duration);
  expect((await handleCloudApi(upload(), env)).status).toBe(422);
  expect(mocks.store.claimName).not.toHaveBeenCalled();
});

it("同名占位冲突返回409且不调用Fish", async () => {
  mocks.store.claimName.mockResolvedValue(null);
  const response = await handleCloudApi(upload(), env);
  expect(response.status).toBe(409);
  expect((await response.json()).detail).toContain("核对 Fish Audio");
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it("密钥缺失返回503且不会产生持久化创建占位", async () => {
  expect((await handleCloudApi(upload(), { ...env, FISH_API_KEY: " " })).status).toBe(503);
  expect(mocks.store.claimName).not.toHaveBeenCalled();
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it.each([400, 401, 402, 403, 413, 429])("上游明确拒绝HTTP %s时释放本次占位", async (status) => {
  mocks.fish.createVoice.mockRejectedValue(new AppError(status, "安全错误"));
  expect((await handleCloudApi(upload(), env)).status).toBe(status);
  expect(mocks.store.releaseClaim).toHaveBeenCalledWith("声音甲", "owner");
});

it.each([502, 504, 500])("上游HTTP %s结果不确定时保留占位", async (status) => {
  mocks.fish.createVoice.mockRejectedValue(new AppError(status, "结果不确定"));
  expect((await handleCloudApi(upload(), env)).status).toBe(status);
  expect(mocks.store.releaseClaim).not.toHaveBeenCalled();
  expect(mocks.store.saveClaimed).not.toHaveBeenCalled();
});

it("创建开始前数据库失败可释放占位，上游不被调用", async () => {
  mocks.store.markCreating.mockRejectedValue(new AppError(500, "数据库失败"));
  expect((await handleCloudApi(upload(), env)).status).toBe(500);
  expect(mocks.store.releaseClaim).toHaveBeenCalled();
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it("上游成功但保存失败时返回声音ID且不释放或重试", async () => {
  mocks.store.saveClaimed.mockRejectedValue(new Error("private internals"));
  const response = await handleCloudApi(upload(), env);
  expect(response.status).toBe(500);
  const { detail } = await response.json();
  expect(detail).toContain("v1");
  expect(detail).toContain("不要重复克隆");
  expect(detail).not.toContain("private internals");
  expect(mocks.fish.createVoice).toHaveBeenCalledTimes(1);
  expect(mocks.store.releaseClaim).not.toHaveBeenCalled();
});

it("上传声明长度预检返回413，不读取或调用上游", async () => {
  const req = upload();
  req.headers.set("content-length", "51000001");
  expect((await handleCloudApi(req, env)).status).toBe(413);
  expect(mocks.duration).not.toHaveBeenCalled();
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it("无声明长度的实际上传超过51MB时返回413并取消源流", async () => {
  const prefix = new TextEncoder().encode('--b\r\nContent-Disposition: form-data; name="audio"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n');
  let count = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (count === 0) controller.enqueue(prefix);
      else controller.enqueue(new Uint8Array(64 * 1024));
      count++;
    },
    cancel() { cancelled = true; },
  });
  const req = request("/api/voices", {
    method: "POST", headers: { "content-type": "multipart/form-data; boundary=b" }, body, duplex: "half",
  } as RequestInit);
  expect((await handleCloudApi(req, env)).status).toBe(413);
  expect(cancelled).toBe(true);
  expect(mocks.store.claimName).not.toHaveBeenCalled();
});

it("单文件50MB边界允许，超过1字节拒绝413", async () => {
  const maximum = new Uint8Array(50_000_000);
  expect((await handleCloudApi(upload({ file: new Blob([maximum]) }), env)).status).toBe(201);
  mocks.fish.createVoice.mockClear();
  expect((await handleCloudApi(upload({ file: new Blob([maximum, new Uint8Array(1)]) }), env)).status).toBe(413);
  expect(mocks.fish.createVoice).not.toHaveBeenCalled();
});

it("未获得刷新租约只读列表", async () => {
  mocks.store.list.mockResolvedValue([voice]);
  const response = await handleCloudApi(request("/api/voices"), env);
  expect(await response.json()).toEqual({ voices: [voice], warning: null });
  expect(mocks.fish.getVoice).not.toHaveBeenCalled();
  expect(mocks.store.releaseRefresh).not.toHaveBeenCalled();
});

it("刷新从持久化游标继续、跳过已训练声音、更新后重新读取", async () => {
  const second = { ...voice, id: "v2" };
  mocks.store.acquireRefresh.mockResolvedValue({ owner: "lease", cursor: "v2" });
  mocks.store.list.mockResolvedValueOnce([voice, second, { ...voice, id: "v3", state: "trained" }])
    .mockResolvedValueOnce([{ ...voice, state: "trained" }]);
  mocks.fish.getVoice.mockResolvedValue({ ...voice, state: "trained" });
  const response = await handleCloudApi(request("/api/voices"), env);
  expect(mocks.fish.getVoice.mock.calls.map((args) => args[0].id)).toEqual(["v2", "v1"]);
  expect(mocks.fish.getVoice).toHaveBeenCalledWith(second, 5000);
  expect(mocks.store.releaseRefresh).toHaveBeenCalledWith("lease", null);
  expect((await response.json()).voices).toEqual([{ ...voice, state: "trained" }]);
});

it("预算耗尽持久化首个未处理声音，单个失败和释放失败汇总warning", async () => {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  mocks.store.acquireRefresh.mockResolvedValue({ owner: "lease", cursor: null });
  mocks.store.list.mockResolvedValue([voice, { ...voice, id: "v2" }]);
  mocks.fish.getVoice.mockImplementation(async () => { now = 9000; throw new AppError(504, "上游超时"); });
  mocks.store.releaseRefresh.mockRejectedValue(new AppError(500, "释放失败"));
  const response = await handleCloudApi(request("/api/voices"), env);
  expect(mocks.fish.getVoice).toHaveBeenCalledTimes(1);
  expect(mocks.store.releaseRefresh).toHaveBeenCalledWith("lease", "v2");
  const { warning } = await response.json();
  expect(warning).toContain("上游超时");
  expect(warning).toContain("部分声音");
  expect(warning).toContain("刷新锁");
});

it("删除上游成功后才删除数据库记录，并支持204", async () => {
  const response = await handleCloudApi(request("/api/voices/v1", { method: "DELETE" }), env);
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(mocks.fish.deleteVoice).toHaveBeenCalledWith("v1");
  expect(mocks.store.delete).toHaveBeenCalledWith("v1");
});

it("上游删除失败保留记录，本地不存在返回404", async () => {
  mocks.fish.deleteVoice.mockRejectedValue(new AppError(502, "删除失败"));
  expect((await handleCloudApi(request("/api/voices/v1", { method: "DELETE" }), env)).status).toBe(502);
  expect(mocks.store.delete).not.toHaveBeenCalled();
  mocks.store.get.mockResolvedValue(null);
  expect((await handleCloudApi(request("/api/voices/missing", { method: "DELETE" }), env)).status).toBe(404);
});

it("TTS 返回流式MP3和下载头", async () => {
  mocks.store.get.mockResolvedValue({ ...voice, state: "trained" });
  mocks.fish.synthesize.mockResolvedValue(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([73, 68, 51])); c.close(); } }));
  const response = await handleCloudApi(tts({ voice_id: " v1 ", text: " 测试 " }), env);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect(response.headers.get("content-disposition")).toContain("speech.mp3");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([73, 68, 51]));
  expect(mocks.fish.synthesize).toHaveBeenCalledWith("v1", "测试");
});

it.each([null, [], { voice_id: "v1", text: "" }, { voice_id: "v1", text: "a".repeat(5001) },
  { voice_id: "v1", text: "ok", extra: true }])("TTS输入非法返回422：%j", async (body) => {
  expect((await handleCloudApi(tts(body), env)).status).toBe(422);
  expect(mocks.fish.synthesize).not.toHaveBeenCalled();
});

it("TTS声明和实际请求体上限64KiB，缺失声音404，未训练409", async () => {
  const oversized = tts({ voice_id: "v1", text: "a".repeat(70_000) });
  expect((await handleCloudApi(oversized, env)).status).toBe(413);
  const declared = tts({ voice_id: "v1", text: "ok" });
  declared.headers.set("content-length", "65537");
  expect((await handleCloudApi(declared, env)).status).toBe(413);
  expect((await handleCloudApi(tts({ voice_id: "v1", text: "ok" }), env)).status).toBe(409);
  mocks.store.get.mockResolvedValue(null);
  expect((await handleCloudApi(tts({ voice_id: "v1", text: "ok" }), env)).status).toBe(404);
});

it("拒绝云端代理配置且未知异常不泄漏信息", async () => {
  expect((await handleCloudApi(request("/api/voices"), { ...env, FISH_PROXY: "http://localhost:7890" })).status).toBe(500);
  mocks.store.acquireRefresh.mockRejectedValue(new Error("secret internal detail"));
  const response = await handleCloudApi(request("/api/voices"), env);
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("secret internal detail");
});
