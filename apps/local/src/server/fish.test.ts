/// <reference types="vitest/globals" />

import { createServer } from "node:http";
import { FormData as UndiciFormData } from "undici";

import type { FishSettings } from "@/server/config";
import { AppError } from "@voice-clone/shared/errors";
import {
  FishClient,
  getFishClient,
  isMp3,
  resetFishClientForTests,
  type FetchLike,
  type FishFetchInit,
} from "@/server/fish";
import type { Voice } from "@voice-clone/shared/types";

const ENV_KEYS = [
  "FISH_API_KEY",
  "FISH_MODEL",
  "FISH_PROXY",
  "FISH_API_BASE_URL",
] as const;

const originalEnv = new Map<string, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

function settings(overrides: Partial<FishSettings> = {}): FishSettings {
  return {
    apiKey: "test-key",
    model: "s2.1-pro-free",
    proxy: null,
    baseUrl: "https://api.fish.audio",
    ...overrides,
  };
}

function sampleFile(): File {
  return new File([new Uint8Array([1, 2, 3, 4])], "source.wav", { type: "audio/wav" });
}

const voice: Voice = { id: "voice-1", name: "我的声音", state: "training" };

const id3Audio = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
const frameAudio = new Uint8Array([0xff, 0xfb, 0x90, 0x64]);

function errorOf(error: unknown): AppError {
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

beforeEach(() => {
  resetFishClientForTests();
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
});

afterEach(() => {
  resetFishClientForTests();
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("FishClient.createVoice", () => {
  it("posts multipart fields and parses the created voice", async () => {
    let capturedUrl = "";
    let capturedInit: FishFetchInit | undefined;
    const fetcher: FetchLike = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return Response.json({ _id: "voice-9", state: "training" });
    };
    const client = new FishClient(settings(), fetcher);

    const result = await client.createVoice({
      name: "新声音",
      file: sampleFile(),
      filename: "source.wav",
      contentType: "audio/wav",
    });

    expect(result).toEqual({ id: "voice-9", name: "新声音", state: "training" });
    expect(capturedUrl).toBe("https://api.fish.audio/model");
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.signal).toBeInstanceOf(AbortSignal);

    const headers = new Headers(capturedInit?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(headers.get("model")).toBe("s2.1-pro-free");

    const form = capturedInit?.body as UndiciFormData;
    expect(form).toBeInstanceOf(UndiciFormData);
    expect(form.get("type")).toBe("tts");
    expect(form.get("title")).toBe("新声音");
    expect(form.get("visibility")).toBe("private");
    expect(form.get("train_mode")).toBe("fast");

    const uploaded = form.get("voices");
    expect(uploaded).toBeInstanceOf(File);
    const uploadedFile = uploaded as File;
    expect(uploadedFile.name).toBe("source.wav");
    expect(uploadedFile.type).toBe("audio/wav");
    expect(uploadedFile.size).toBe(4);
  });

  it("sends multipart/form-data with the built-in fetcher", async () => {
    let contentType = "";
    let received = "";
    const server = createServer((request, response) => {
      contentType = request.headers["content-type"] ?? "";
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      request.on("end", () => {
        received = Buffer.concat(chunks).toString("utf8");
        response.writeHead(201, { "content-type": "application/json" });
        response.end(JSON.stringify({ _id: "voice-local", state: "training" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const client = new FishClient(settings({ baseUrl: `http://127.0.0.1:${port}` }));

      const result = await client.createVoice({
        name: "新声音",
        file: sampleFile(),
        filename: "source.wav",
        contentType: "audio/wav",
      });

      expect(result.id).toBe("voice-local");
      expect(contentType).toContain("multipart/form-data");
      expect(received).toContain('name="title"');
      expect(received).toContain('filename="source.wav"');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("normalizes unknown upstream states to created", async () => {
    const client = new FishClient(
      settings(),
      async () => Response.json({ _id: "voice-2", state: "something-new" }),
    );

    const result = await client.createVoice({
      name: "声音",
      file: sampleFile(),
      filename: "source.wav",
      contentType: "audio/wav",
    });

    expect(result.state).toBe("created");
  });

  it("rejects invalid voice payloads with 502", async () => {
    const client = new FishClient(settings(), async () => Response.json({ state: "created" }));

    const error = (await client
      .createVoice({
        name: "声音",
        file: sampleFile(),
        filename: "source.wav",
        contentType: "audio/wav",
      })
      .catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
    expect(error.message).toContain("无法确认");
    expect(error.message).toContain("无效的声音信息");
  });

  it.each([401, 402, 403, 404, 413, 429])(
    "maps upstream %i without leaking the response body",
    async (status) => {
      const client = new FishClient(
        settings(),
        async () => new Response("upstream-secret-detail", { status }),
      );

      const error = (await client
        .createVoice({
          name: "声音",
          file: sampleFile(),
          filename: "source.wav",
          contentType: "audio/wav",
        })
        .catch(errorOf)) as AppError;

      expect(error.status).toBe(status);
      expect(error.message).not.toContain("upstream-secret-detail");
      expect(error.message).not.toContain("test-key");
    },
  );

  it.each([502, 504])("turns upstream %i into an uncertain-clone warning", async (status) => {
    const client = new FishClient(settings(), async () => new Response(null, { status }));

    const error = (await client
      .createVoice({
        name: "声音",
        file: sampleFile(),
        filename: "source.wav",
        contentType: "audio/wav",
      })
      .catch(errorOf)) as AppError;

    expect(error.status).toBe(status);
    expect(error.message).toContain(`HTTP ${status}`);
    expect(error.message).toContain("无法确认");
    expect(error.message).toContain("避免重复克隆");
  });

  it("turns request timeouts into an uncertain-clone warning", async () => {
    const client = new FishClient(settings(), async () => {
      throw new DOMException("timed out", "TimeoutError");
    });

    const error = (await client
      .createVoice({
        name: "声音",
        file: sampleFile(),
        filename: "source.wav",
        contentType: "audio/wav",
      })
      .catch(errorOf)) as AppError;

    expect(error.status).toBe(504);
    expect(error.message).toContain("请求超时");
    expect(error.message).toContain("避免重复克隆");
  });

  it("retains a safe connection failure reason without retrying or exposing details", async () => {
    let requests = 0;
    const client = new FishClient(settings(), async () => {
      requests += 1;
      throw new TypeError("test-key upstream-secret-detail");
    });
    const error = (await client.createVoice({
      name: "声音",
      file: sampleFile(),
      filename: "source.wav",
      contentType: "audio/wav",
    }).catch(errorOf)) as AppError;

    expect(requests).toBe(1);
    expect(error.status).toBe(502);
    expect(error.message).toContain("无法连接 Fish Audio");
    expect(error.message).toContain("避免重复克隆");
    expect(error.message).not.toContain("test-key");
    expect(error.message).not.toContain("upstream-secret-detail");
  });

  it("rejects request when the API key is missing without calling fetch", async () => {
    let called = false;
    const client = new FishClient(settings({ apiKey: "" }), async () => {
      called = true;
      return new Response(null, { status: 200 });
    });

    const error = (await client
      .createVoice({
        name: "声音",
        file: sampleFile(),
        filename: "source.wav",
        contentType: "audio/wav",
      })
      .catch(errorOf)) as AppError;

    expect(error.status).toBe(503);
    expect(error.message).toContain("FISH_API_KEY");
    expect(called).toBe(false);
  });
});

describe("FishClient.deleteVoice", () => {
  it("sends DELETE to the encoded upstream model", async () => {
    let capturedUrl = "";
    let capturedInit: FishFetchInit | undefined;
    const client = new FishClient(settings(), async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(null, { status: 204 });
    });

    await client.deleteVoice("voice 1");

    expect(capturedUrl).toBe("https://api.fish.audio/model/voice%201");
    expect(capturedInit?.method).toBe("DELETE");
  });

  it("treats upstream 404 as already deleted", async () => {
    const client = new FishClient(
      settings(),
      async () => new Response(null, { status: 404 }),
    );

    await expect(client.deleteVoice("missing")).resolves.toBeUndefined();
  });

  it("propagates other upstream failures", async () => {
    const client = new FishClient(
      settings(),
      async () => new Response(null, { status: 500 }),
    );

    await expect(client.deleteVoice("voice-1")).rejects.toBeInstanceOf(AppError);
  });
});

describe("FishClient.getVoice", () => {
  it("encodes the voice id and returns the refreshed state", async () => {
    let capturedUrl = "";
    const client = new FishClient(settings(), async (url) => {
      capturedUrl = url;
      return Response.json({ _id: "a/b", state: "trained" });
    });

    const result = await client.getVoice({ id: "a/b", name: "本地名称", state: "created" });

    expect(capturedUrl).toBe("https://api.fish.audio/model/a%2Fb");
    expect(result).toEqual({ id: "a/b", name: "本地名称", state: "trained" });
  });

  it("rejects responses whose id does not match", async () => {
    const client = new FishClient(
      settings(),
      async () => Response.json({ _id: "another-voice", state: "trained" }),
    );

    const error = (await client.getVoice(voice).catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
    expect(error.message).toContain("不匹配");
  });

  it("maps timeout errors to 504 with a Chinese message", async () => {
    const client = new FishClient(settings(), async () => {
      throw new DOMException("timed out", "TimeoutError");
    });

    const error = (await client.getVoice(voice).catch(errorOf)) as AppError;

    expect(error.status).toBe(504);
    expect(error.message).toContain("超时");
  });

  it("maps connection errors to 502 with a Chinese message", async () => {
    const client = new FishClient(settings(), async () => {
      throw new TypeError("fetch failed");
    });

    const error = (await client.getVoice(voice).catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
    expect(error.message).toContain("无法连接");
  });

  it("passes the short status timeout to the abort signal", async () => {
    let capturedSignal: AbortSignal | null | undefined;
    const client = new FishClient(settings(), async (_url, init) => {
      capturedSignal = init?.signal;
      return Response.json({ _id: voice.id, state: "trained" });
    });

    await client.getVoice(voice);

    expect(capturedSignal).toBeInstanceOf(AbortSignal);
  });
});

describe("FishClient.synthesize", () => {
  it("posts the expected JSON and returns MP3 bytes", async () => {
    let capturedInit: FishFetchInit | undefined;
    const client = new FishClient(settings(), async (_url, init) => {
      capturedInit = init;
      return new Response(id3Audio, {
        status: 200,
        headers: { "content-type": "audio/mpeg; charset=binary" },
      });
    });

    const result = await client.synthesize("voice-1", "你好，世界");

    expect(Array.from(result)).toEqual(Array.from(id3Audio));
    const headers = new Headers(capturedInit?.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      text: "你好，世界",
      reference_id: "voice-1",
      format: "mp3",
    });
  });

  it("accepts octet-stream responses that contain an MP3 frame header", async () => {
    const client = new FishClient(
      settings(),
      async () =>
        new Response(frameAudio, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        }),
    );

    await expect(client.synthesize("voice-1", "文本")).resolves.toEqual(frameAudio);
  });

  it.each(["text/html", "application/json", "audio/wav"])(
    "rejects unexpected MIME type %s",
    async (contentType) => {
      const client = new FishClient(
        settings(),
        async () => new Response(id3Audio, { status: 200, headers: { "content-type": contentType } }),
      );

      const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

      expect(error.status).toBe(502);
      expect(error.message).toContain("MP3");
    },
  );

  it("rejects empty audio bodies", async () => {
    const client = new FishClient(
      settings(),
      async () =>
        new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "audio/mpeg" } }),
    );

    const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
  });

  it("rejects non-MP3 bytes even when the MIME type is allowed", async () => {
    const client = new FishClient(
      settings(),
      async () =>
        new Response("<html>oops</html>", {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        }),
    );

    const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
  });

  it("maps 401 to an authentication error", async () => {
    const client = new FishClient(settings(), async () => new Response(null, { status: 401 }));

    const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

    expect(error.status).toBe(401);
    expect(error.message).toContain("密钥");
  });

  it("maps upstream 422 to 400", async () => {
    const client = new FishClient(settings(), async () => new Response(null, { status: 422 }));

    const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

    expect(error.status).toBe(400);
  });

  it("maps upstream 500 to 502", async () => {
    const client = new FishClient(settings(), async () => new Response(null, { status: 500 }));

    const error = (await client.synthesize("voice-1", "文本").catch(errorOf)) as AppError;

    expect(error.status).toBe(502);
  });
});

describe("upstream response body handling", () => {
  function timedOutResponse(contentType: string): Response {
    return new Response(new ReadableStream({
      start(controller) { controller.error(new DOMException("private upstream detail", "TimeoutError")); },
    }), { headers: { "content-type": contentType } });
  }

  it("preserves timeouts while reading voice JSON and warns about uncertain creation", async () => {
    const client = new FishClient(settings(), async () => timedOutResponse("application/json"));
    await expect(client.getVoice(voice)).rejects.toMatchObject({ status: 504, message: expect.stringContaining("超时") });
    const error = await client.createVoice({ name: "新声音", file: sampleFile(), filename: "source.wav", contentType: "audio/wav" }).catch(errorOf);
    expect(error).toMatchObject({ status: 504, message: expect.stringContaining("避免重复克隆") });
    expect((error as AppError).message).toContain("超时");
    expect((error as AppError).message).not.toContain("private upstream detail");
  });

  it("preserves timeouts while reading synthesized audio", async () => {
    const client = new FishClient(settings(), async () => timedOutResponse("audio/mpeg"));
    await expect(client.synthesize("voice-1", "文本")).rejects.toMatchObject({ status: 504, message: expect.stringContaining("超时") });
  });

  it("cancels rejected MIME responses without consuming their body", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), { headers: { "content-type": "text/html" } });
    const client = new FishClient(settings(), async () => response);
    await expect(client.synthesize("voice-1", "文本")).rejects.toMatchObject({ status: 502 });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("isMp3", () => {
  it("recognizes an ID3 tag", () => {
    expect(isMp3(id3Audio)).toBe(true);
  });

  it("recognizes an MPEG frame header", () => {
    expect(isMp3(frameAudio)).toBe(true);
    expect(isMp3(new Uint8Array([0xff, 0xf3, 0x00]))).toBe(true);
  });

  it("rejects short or unrelated bytes", () => {
    expect(isMp3(new Uint8Array([]))).toBe(false);
    expect(isMp3(new Uint8Array([0xff]))).toBe(false);
    expect(isMp3(new TextEncoder().encode("RIFF....WAVE"))).toBe(false);
  });
});

describe("getFishClient", () => {
  it("reuses one client and can be reset", () => {
    process.env.FISH_API_KEY = "env-key";
    process.env.FISH_API_BASE_URL = "https://fish.example.test";

    const first = getFishClient();
    const second = getFishClient();
    expect(second).toBe(first);

    resetFishClientForTests();
    expect(getFishClient()).not.toBe(first);
  });
});
