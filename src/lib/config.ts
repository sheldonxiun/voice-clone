import { AppError } from "@/lib/errors";

export const DEFAULT_FISH_MODEL = "s2.1-pro-free";
export const DEFAULT_FISH_API_BASE_URL = "https://api.fish.audio";

export const KNOWN_MODELS = [
  "s1",
  "s2-pro",
  "s2.1-pro",
  "s2.1-pro-free",
  "drama-3",
  "s3-pro",
] as const;

export interface FishSettings {
  apiKey: string;
  model: string;
  proxy: string | null;
  baseUrl: string;
}

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function resolveModel(value: string): string {
  const model = value.trim() || DEFAULT_FISH_MODEL;
  if (!(KNOWN_MODELS as readonly string[]).includes(model)) {
    throw new AppError(500, "FISH_MODEL 不是支持的模型名称，请检查服务端配置。");
  }
  return model;
}

function resolveProxy(value: string): string | null {
  const proxy = value.trim();
  if (!proxy) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(proxy);
  } catch {
    throw new AppError(500, "FISH_PROXY 必须是有效的 HTTP 或 HTTPS 代理地址。");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    throw new AppError(500, "FISH_PROXY 必须是有效的 HTTP 或 HTTPS 代理地址。");
  }
  return proxy;
}

function resolveBaseUrl(value: string): string {
  const raw = value.trim() || DEFAULT_FISH_API_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError(500, "FISH_API_BASE_URL 必须是有效的 HTTP 或 HTTPS 地址。");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    throw new AppError(500, "FISH_API_BASE_URL 必须是有效的 HTTP 或 HTTPS 地址。");
  }
  return raw.replace(/\/+$/, "");
}

export function getFishSettings(): FishSettings {
  return {
    apiKey: readEnv("FISH_API_KEY"),
    model: resolveModel(readEnv("FISH_MODEL")),
    proxy: resolveProxy(readEnv("FISH_PROXY")),
    baseUrl: resolveBaseUrl(readEnv("FISH_API_BASE_URL")),
  };
}
