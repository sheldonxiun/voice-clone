import { AppError } from "@voice-clone/shared/errors";

const ALLOWED_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

const HOST_ERROR = "只允许通过本机地址访问，请使用 127.0.0.1、localhost 或 ::1 打开页面。";
const ORIGIN_ERROR = "只接受来自本机页面的请求，请直接打开本机页面后重试。";

type ParsedHost = {
  hostname: string;
  port: string;
};

/**
 * 解析 Host 头，只接受本机回环地址并允许附带合法端口。
 * 未加方括号的裸 IPv6（除 ::1 外）一律拒绝，避免把端口误当成地址的一部分。
 */
function parseAllowedHost(rawHost: string): ParsedHost | null {
  const value = rawHost.trim();
  if (!value || /[\s,]/.test(value)) {
    return null;
  }

  if (value === "::1") {
    return { hostname: "::1", port: "" };
  }

  let hostname: string;
  let port = "";

  if (value.startsWith("[")) {
    const closingBracket = value.indexOf("]");
    if (closingBracket === -1) {
      return null;
    }
    hostname = value.slice(1, closingBracket).toLowerCase();
    const remainder = value.slice(closingBracket + 1);
    if (remainder !== "") {
      if (!remainder.startsWith(":") || remainder.length === 1) {
        return null;
      }
      port = remainder.slice(1);
    }
  } else {
    const firstColon = value.indexOf(":");
    if (firstColon === -1) {
      hostname = value.toLowerCase();
    } else {
      if (value.indexOf(":", firstColon + 1) !== -1) {
        return null;
      }
      hostname = value.slice(0, firstColon).toLowerCase();
      port = value.slice(firstColon + 1);
      if (port === "") {
        return null;
      }
    }
  }

  if (!ALLOWED_HOSTNAMES.has(hostname)) {
    return null;
  }

  if (port !== "") {
    if (!/^\d{1,5}$/.test(port)) {
      return null;
    }
    const portNumber = Number(port);
    if (portNumber < 1 || portNumber > 65535) {
      return null;
    }
  }

  return { hostname, port };
}

function formatHost({ hostname, port }: ParsedHost): string {
  const formattedHostname = hostname === "::1" ? "[::1]" : hostname;
  return port === "" ? formattedHostname : `${formattedHostname}:${port}`;
}

/**
 * 把 Origin 归一化为标准的 scheme://host[:port]。
 * 只接受单一、无路径的 Origin；null、逗号拼接、空白或带路径的值全部视为非法。
 */
function canonicalOrigin(rawOrigin: string): string {
  const value = rawOrigin.trim();
  if (value === "" || value === "null" || /[\s,]/.test(value)) {
    throw new Error("invalid origin");
  }

  const url = new URL(value);
  if (url.origin === "null" || url.username !== "" || url.password !== "") {
    throw new Error("invalid origin");
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new Error("invalid origin");
  }

  return url.origin;
}

function requestScheme(request: Request): string {
  return new URL(request.url).protocol.slice(0, -1).toLowerCase();
}

/**
 * 校验本机写请求：Host 必须指向回环地址，带 Origin 时必须与请求 scheme + Host 完全同源。
 * 缺少 Origin（curl 等命令行客户端）允许通过，X-Forwarded-* 头不参与判断。
 */
export function assertLocalHost(request: Request): ParsedHost {
  const rawHost = request.headers.get("host");
  const parsedHost = rawHost === null ? null : parseAllowedHost(rawHost);
  if (parsedHost === null) {
    throw new AppError(400, HOST_ERROR);
  }
  return parsedHost;
}

export function assertLocalWrite(request: Request): void {
  const parsedHost = assertLocalHost(request);
  const rawOrigin = request.headers.get("origin");
  if (rawOrigin === null) {
    return;
  }

  const expectedOrigin = new URL(
    `${requestScheme(request)}://${formatHost(parsedHost)}`,
  ).origin;

  let actualOrigin: string;
  try {
    actualOrigin = canonicalOrigin(rawOrigin);
  } catch {
    throw new AppError(403, ORIGIN_ERROR);
  }

  if (actualOrigin !== expectedOrigin) {
    throw new AppError(403, ORIGIN_ERROR);
  }
}
