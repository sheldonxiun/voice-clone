import { createRemoteJWKSet, jwtVerify } from "jose";
import { AppError } from "@voice-clone/shared/errors";

export interface AccessEnv {
  ACCESS_MODE?: string;
  APP_ORIGIN?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_LOCAL?: string;
}

// Only public verification keys are cached; never retain request tokens or identity.
let cachedKeys: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

function localPreview(request: Request, env: AccessEnv): boolean {
  const url = new URL(request.url);
  return env.DEV_LOCAL === "true" && url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

export function assertCloudOrigin(request: Request, env: AccessEnv): void {
  const local = localPreview(request, env);
  let expected: URL;
  try {
    expected = new URL(env.APP_ORIGIN ?? "");
    if (expected.username || expected.password || expected.pathname !== "/" || expected.search || expected.hash ||
      (!local && expected.protocol !== "https:")) throw new Error();
  } catch {
    throw new AppError(503, "尚未配置有效的云端访问地址。");
  }
  const actual = new URL(request.url);
  const host = request.headers.get("host");
  if (actual.origin !== expected.origin || (host !== null && host.toLowerCase() !== expected.host)) {
    throw new AppError(403, "请使用配置的云端地址访问。");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const origin = request.headers.get("origin");
    // Authenticated CLI clients may omit Origin; browser origins must match exactly.
    if (origin !== null && origin !== expected.origin) {
      throw new AppError(403, "只接受来自当前工作台的同源请求。");
    }
  }
}

export async function assertCloudAccess(request: Request, env: AccessEnv): Promise<void> {
  // Public access requires an explicit deployment setting; missing/unknown modes
  // retain Access validation. Origin checks still run first in the Worker.
  if (env.ACCESS_MODE === "public") return;
  if (localPreview(request, env)) return;
  const domain = env.ACCESS_TEAM_DOMAIN?.trim() ?? "";
  const audience = env.ACCESS_AUD?.trim() ?? "";
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain) || !audience) {
    throw new AppError(503, "尚未完成 Cloudflare Access 访问保护配置。");
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw new AppError(401, "请先通过 Cloudflare Access 登录。");
  const issuer = `https://${domain}`;
  if (cachedKeys?.issuer !== issuer) {
    cachedKeys = { issuer, keys: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)) };
  }
  try {
    await jwtVerify(token, cachedKeys.keys, {
      issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp", "sub"],
    });
  } catch {
    throw new AppError(401, "登录已失效或无权访问，请重新通过 Cloudflare Access 登录。");
  }
}
