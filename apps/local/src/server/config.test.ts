/// <reference types="vitest/globals" />

import { AppError } from "@voice-clone/shared/errors";
import {
  DEFAULT_FISH_API_BASE_URL,
  DEFAULT_FISH_MODEL,
  getFishSettings,
  KNOWN_MODELS,
} from "@/server/config";

const ENV_KEYS = [
  "FISH_API_KEY",
  "FISH_MODEL",
  "FISH_PROXY",
  "FISH_API_BASE_URL",
] as const;

const originalEnv = new Map<string, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

beforeEach(() => {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("getFishSettings", () => {
  it("uses defaults when optional variables are unset", () => {
    const settings = getFishSettings();

    expect(settings.apiKey).toBe("");
    expect(settings.model).toBe(DEFAULT_FISH_MODEL);
    expect(settings.proxy).toBeNull();
    expect(settings.baseUrl).toBe(DEFAULT_FISH_API_BASE_URL);
  });

  it("reads and trims values from the environment", () => {
    process.env.FISH_API_KEY = "  secret-key  ";
    process.env.FISH_MODEL = " s2-pro ";
    process.env.FISH_PROXY = " http://127.0.0.1:7897 ";
    process.env.FISH_API_BASE_URL = " https://example.test/api/ ";

    const settings = getFishSettings();

    expect(settings).toEqual({
      apiKey: "secret-key",
      model: "s2-pro",
      proxy: "http://127.0.0.1:7897",
      baseUrl: "https://example.test/api",
    });
  });

  it("accepts every known model", () => {
    for (const model of KNOWN_MODELS) {
      process.env.FISH_MODEL = model;
      expect(getFishSettings().model).toBe(model);
    }
  });

  it("rejects unknown models without echoing the value", () => {
    process.env.FISH_MODEL = "totally-unknown";

    let caught: unknown;
    try {
      getFishSettings();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).status).toBe(500);
    expect((caught as AppError).message).toContain("FISH_MODEL");
    expect((caught as AppError).message).not.toContain("totally-unknown");
  });

  it("rejects non-http proxies", () => {
    process.env.FISH_PROXY = "socks5://127.0.0.1:1080";

    expect(() => getFishSettings()).toThrowError(AppError);
    try {
      getFishSettings();
    } catch (error) {
      expect((error as AppError).status).toBe(500);
      expect((error as AppError).message).toContain("FISH_PROXY");
      expect((error as AppError).message).not.toContain("socks5");
    }
  });

  it("rejects malformed proxies", () => {
    process.env.FISH_PROXY = "not a url";

    expect(() => getFishSettings()).toThrowError(AppError);
  });

  it("rejects invalid base URLs", () => {
    process.env.FISH_API_BASE_URL = "ftp://example.test";

    expect(() => getFishSettings()).toThrowError(AppError);
  });
});
