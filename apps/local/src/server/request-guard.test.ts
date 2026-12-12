/// <reference types="vitest/globals" />

import { AppError } from "@voice-clone/shared/errors";
import { assertLocalWrite } from "@/server/request-guard";

function makeRequest(
  method: string,
  url: string,
  headers: Record<string, string>,
): Request {
  return new Request(url, { method, headers });
}

function expectAppError(action: () => void, status: number): AppError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.status).toBe(status);
    expect(appError.message).toMatch(/[\u4e00-\u9fa5]/);
    return appError;
  }
  throw new Error("预期抛出 AppError，但请求通过了校验");
}

describe("assertLocalWrite 允许的本机请求", () => {
  it("允许缺少 Origin 的命令行写请求", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许 127.0.0.1 的同源 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许 localhost 带端口的同源 Origin", () => {
    const request = makeRequest("DELETE", "http://localhost:3000/api/voices/1", {
      host: "localhost:3000",
      origin: "http://localhost:3000",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许无端口的 localhost 同源 Origin", () => {
    const request = makeRequest("PATCH", "http://localhost/api/voices/1", {
      host: "localhost",
      origin: "http://localhost",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许 IPv6 回环地址的同源 Origin", () => {
    const request = makeRequest("POST", "http://[::1]:3000/api/tts", {
      host: "[::1]:3000",
      origin: "http://[::1]:3000",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许裸 ::1 Host", () => {
    const request = makeRequest("PUT", "http://[::1]/api/voices/1", {
      host: "::1",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("允许 https 下的同源 Origin", () => {
    const request = makeRequest("POST", "https://127.0.0.1:3443/api/tts", {
      host: "127.0.0.1:3443",
      origin: "https://127.0.0.1:3443",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });

  it("忽略 X-Forwarded-Host 和 X-Forwarded-Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "x-forwarded-host": "evil.example.com",
      "x-forwarded-origin": "http://evil.example.com",
    });

    expect(() => assertLocalWrite(request)).not.toThrow();
  });
});

describe("assertLocalWrite 拒绝跨站写请求", () => {
  it("拒绝其他域名的 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://evil.example.com",
    });

    const error = expectAppError(() => assertLocalWrite(request), 403);
    expect(error.message).not.toContain("evil.example.com");
  });

  it("拒绝 null Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "null",
    });

    expectAppError(() => assertLocalWrite(request), 403);
  });

  it("拒绝另一个本机端口的 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:4000",
    });

    const error = expectAppError(() => assertLocalWrite(request), 403);
    expect(error.message).not.toContain("4000");
  });

  it("拒绝 scheme 不一致的 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "https://127.0.0.1:3000",
    });

    expectAppError(() => assertLocalWrite(request), 403);
  });

  it("拒绝带路径的 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000/api/voices",
    });

    expectAppError(() => assertLocalWrite(request), 403);
  });

  it("拒绝逗号拼接的多个 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000, http://evil.example.com",
    });

    expectAppError(() => assertLocalWrite(request), 403);
  });

  it("拒绝空 Origin", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:3000",
      origin: "",
    });

    expectAppError(() => assertLocalWrite(request), 403);
  });
});

describe("assertLocalWrite 校验 Host", () => {
  it("拒绝未知 Host", () => {
    const request = makeRequest("POST", "http://evil.example.com/api/voices", {
      host: "evil.example.com",
    });

    const error = expectAppError(() => assertLocalWrite(request), 400);
    expect(error.message).not.toContain("evil.example.com");
  });

  it("拒绝与未知 Host 同源的 Origin", () => {
    const request = makeRequest("POST", "http://evil.example.com/api/voices", {
      host: "evil.example.com",
      origin: "http://evil.example.com",
    });

    expectAppError(() => assertLocalWrite(request), 400);
  });

  it("拒绝伪装成本机地址的 Host", () => {
    const request = makeRequest("POST", "http://127.0.0.1.evil.com/api/voices", {
      host: "127.0.0.1.evil.com",
    });

    const error = expectAppError(() => assertLocalWrite(request), 400);
    expect(error.message).not.toContain("127.0.0.1.evil.com");
  });

  it("拒绝 0.0.0.0 Host", () => {
    const request = makeRequest("POST", "http://0.0.0.0:3000/api/voices", {
      host: "0.0.0.0:3000",
    });

    expectAppError(() => assertLocalWrite(request), 400);
  });

  it("拒绝缺少 Host 的请求", () => {
    const request = new Request("http://127.0.0.1:3000/api/voices", {
      method: "POST",
    });

    expectAppError(() => assertLocalWrite(request), 400);
  });

  it("拒绝非法端口", () => {
    const request = makeRequest("POST", "http://127.0.0.1:3000/api/voices", {
      host: "127.0.0.1:99999",
    });

    expectAppError(() => assertLocalWrite(request), 400);
  });

  it("拒绝重复的 Host 头", () => {
    const request = new Request("http://127.0.0.1:3000/api/voices", {
      method: "POST",
      headers: [
        ["host", "127.0.0.1:3000"],
        ["host", "evil.example.com"],
      ],
    });

    expectAppError(() => assertLocalWrite(request), 400);
  });
});
