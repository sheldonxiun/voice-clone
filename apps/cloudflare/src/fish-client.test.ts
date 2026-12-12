import { CloudFishClient } from "./fish-client";
import { AppError } from "@voice-clone/shared/errors";

const env = { FISH_API_KEY: "secret-key" };
const input = { name: "旁白", file: new File([new Uint8Array([1, 2])], "original.wav"), filename: "reference.wav", contentType: "audio/wav" };
const voice = { id: "voice 1", name: "旁白", state: "created" as const };

function fetchMock(response: Response | (() => Promise<Response>)) {
  return vi.fn<typeof fetch>(typeof response === "function" ? response : async () => response);
}

function audio(chunks: number[][], options: { cancel?: (reason: unknown) => void; failure?: Error } = {}) {
  let index = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(new Uint8Array(chunks[index++]));
      else if (options.failure) controller.error(options.failure);
      else controller.close();
    },
    cancel: options.cancel,
  }, { highWaterMark: 0 }), { headers: { "content-type": "audio/mpeg" } });
}

describe("CloudFishClient", () => {
  it("使用原生 multipart、私有快速训练字段与授权头", async () => {
    const fetcher = fetchMock(Response.json({ _id: voice.id, state: "created" }));
    expect(await new CloudFishClient(env, fetcher).createVoice(input)).toEqual(voice);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.fish.audio/model");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-key");
    expect(new Headers(init?.headers).get("model")).toBe("s2.1-pro-free");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.redirect).toBe("manual");
    const form = init?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect([...form.keys()]).toEqual(["type", "title", "visibility", "train_mode", "voices"]);
    expect([form.get("type"), form.get("title"), form.get("visibility"), form.get("train_mode")]).toEqual(["tts", "旁白", "private", "fast"]);
    const file = form.get("voices") as File;
    expect(file.name).toBe("reference.wav");
    expect(file.type).toBe("audio/wav");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2]);
  });

  it("不配置密钥时不访问上游", async () => {
    const fetcher = fetchMock(Response.json({}));
    await expect(new CloudFishClient({}, fetcher).createVoice(input)).rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("创建被403拒绝时提示模型写入权限，不误报已有声音归属、不回显响应或自动重试", async () => {
    const cancel = vi.fn();
    const fetcher = fetchMock(new Response(new ReadableStream({ cancel }), { status: 403 }));
    const error = await new CloudFishClient(env, fetcher).createVoice(input).catch((value: unknown) => value) as AppError;
    expect(error.status).toBe(403);
    expect(error.message).toContain("HTTP 403");
    expect(error.message).toContain("models:write");
    expect(error.message).not.toContain("声音归属");
    expect(error.message).not.toContain(env.FISH_API_KEY);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("查询已有声音的403仍保留声音权限提示", async () => {
    const fetcher = fetchMock(new Response("private upstream details", { status: 403 }));
    const error = await new CloudFishClient(env, fetcher).getVoice(voice).catch((value: unknown) => value) as AppError;
    expect(error.status).toBe(403);
    expect(error.message).toContain("声音归属");
    expect(error.message).not.toContain("models:write");
    expect(error.message).not.toContain("private upstream details");
  });

  it("拒绝代理、未知模型、不安全公网地址以及带凭据的地址", () => {
    for (const settings of [{ FISH_PROXY: "http://localhost:7890" }, { FISH_MODEL: "invalid" },
      { FISH_API_BASE_URL: "http://example.com" }, { FISH_API_BASE_URL: "https://user:password@example.com" },
      { FISH_API_BASE_URL: "https://example.com?secret=value" }]) {
      expect(() => new CloudFishClient({ ...env, ...settings })).toThrow(AppError);
    }
    expect(() => new CloudFishClient({ ...env, FISH_API_BASE_URL: "http://127.0.0.1:1234" })).not.toThrow();
  });

  it.each([502, 504])("创建 HTTP %s 保留状态提示不确定，绝不重试或回显响应正文", async (status) => {
    const fetcher = fetchMock(new Response("upstream-secret-body", { status }));
    const error = await new CloudFishClient(env, fetcher).createVoice(input).catch((value: unknown) => value) as AppError;
    expect(error.status).toBe(status);
    expect(error.message).toContain(`HTTP ${status}`);
    expect(error.message).toContain("避免重复克隆");
    expect(error.message).not.toContain("upstream-secret-body");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("连接失败与超时不泄漏内部信息，创建结果提示不确定", async () => {
    for (const failure of [new Error("secret-key user-text"), new DOMException("secret-key", "TimeoutError")]) {
      const fetcher = fetchMock(async () => { throw failure; });
      const error = await new CloudFishClient(env, fetcher).createVoice(input).catch((value: unknown) => value) as AppError;
      expect(error.status).toBe(failure.name === "TimeoutError" ? 504 : 502);
      expect(error.message).toContain("避免重复克隆");
      expect(error.message).not.toContain("secret-key");
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("读取声音时编码 ID、检查匹配并使用指定超时", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = fetchMock(Response.json({ _id: voice.id, state: "trained" }));
    expect(await new CloudFishClient(env, fetcher).getVoice(voice, 250)).toMatchObject({ id: voice.id, state: "trained" });
    expect(fetcher.mock.calls[0][0]).toBe("https://api.fish.audio/model/voice%201");
    expect(timeout).toHaveBeenCalledWith(250);
    timeout.mockRestore();
    await expect(new CloudFishClient(env, fetchMock(Response.json({ _id: "other" }))).getVoice(voice)).rejects.toMatchObject({ status: 502 });
  });

  it("JSON响应体超时保持504；删除404视为已删除", async () => {
    const response = new Response(new ReadableStream({ start(controller) { controller.error(new DOMException("timeout", "TimeoutError")); } }));
    await expect(new CloudFishClient(env, fetchMock(response)).getVoice(voice)).rejects.toMatchObject({ status: 504 });
    await expect(new CloudFishClient(env, fetchMock(new Response(null, { status: 404 }))).deleteVoice(voice.id)).resolves.toBeUndefined();
    await expect(new CloudFishClient(env, fetchMock(new Response(null, { status: 422 }))).deleteVoice(voice.id)).rejects.toMatchObject({ status: 400 });
  });
});

describe("CloudFishClient.synthesize", () => {
  it.each([[[0x49], [0x44], [0x33, 1, 2]], [[0xff], [0xfb, 1, 2]], [[0xff, 0xfb]]])("保留跨chunk的MP3前缀及全部音频字节 %j", async (...args) => {
    const chunks = args as number[][];
    const fetcher = fetchMock(audio(chunks));
    const stream = await new CloudFishClient(env, fetcher).synthesize(voice.id, "你好");
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual(chunks.flat());
    expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toEqual({ text: "你好", reference_id: voice.id, format: "mp3" });
  });

  it("拒绝非音频MIME时取消上游，不读取内容", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), { headers: { "content-type": "text/plain" } });
    await expect(new CloudFishClient(env, fetchMock(response)).synthesize(voice.id, "text")).rejects.toMatchObject({ status: 502 });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([[], [[1, 2, 3]], [[0x49], [0x44]]])("空音频或无效前缀返回502 %j", async (...args) => {
    await expect(new CloudFishClient(env, fetchMock(audio(args as number[][]))).synthesize(voice.id, "text")).rejects.toMatchObject({ status: 502 });
  });

  it("检查前缀期间超时返回504", async () => {
    await expect(new CloudFishClient(env, fetchMock(audio([[0x49]], { failure: new DOMException("timeout", "TimeoutError") })))
      .synthesize(voice.id, "text")).rejects.toMatchObject({ status: 504 });
  });

  it("返回流后的读取错误中断传输，不泄漏上游错误", async () => {
    const stream = await new CloudFishClient(env, fetchMock(audio([[0xff, 0xfb, 1]], { failure: new Error("upstream-secret") }))).synthesize(voice.id, "text");
    const reader = stream.getReader();
    expect((await reader.read()).value).toEqual(new Uint8Array([0xff, 0xfb, 1]));
    await expect(reader.read()).rejects.toMatchObject({ status: 502, message: "Fish Audio 未返回有效的 MP3 音频，请稍后重试。" });
  });

  it("浏览器取消会取消上游流", async () => {
    const cancel = vi.fn();
    const stream = await new CloudFishClient(env, fetchMock(audio([[0xff, 0xfb, 1], [2]], { cancel }))).synthesize(voice.id, "text");
    await stream.cancel("download cancelled");
    expect(cancel).toHaveBeenCalledWith("download cancelled");
  });
});
