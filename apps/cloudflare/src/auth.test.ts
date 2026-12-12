import { exportJWK, generateKeyPair, SignJWT, type JWK, type JWTPayload } from "jose";
import type { AccessEnv } from "./auth";

const env: AccessEnv = {
  APP_ORIGIN: "https://voice.example",
  ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com",
  ACCESS_AUD: "test-workbench-audience",
};
let auth: typeof import("./auth");
let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let publicJwk: JWK;
let jwksFetch: ReturnType<typeof vi.fn>;

function req(init: RequestInit = {}, url = "https://voice.example/api/voices"): Request {
  return new Request(url, init);
}

async function token(overrides: JWTPayload = {}, key = privateKey, algorithm = "RS256"): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: `https://${env.ACCESS_TEAM_DOMAIN}`, aud: env.ACCESS_AUD, sub: "test-user", exp: now + 300,
    ...overrides,
  }).setProtectedHeader({ alg: algorithm, kid: "test-key" }).sign(key);
}

function withToken(value: string): Request {
  return req({ headers: { "cf-access-jwt-assertion": value } });
}

beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  publicJwk = { ...await exportJWK(keys.publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  otherPrivateKey = (await generateKeyPair("RS256")).privateKey;
});

beforeEach(async () => {
  vi.resetModules();
  auth = await import("./auth");
  jwksFetch = vi.fn(async () => Response.json({ keys: [publicJwk] }));
  vi.stubGlobal("fetch", jwksFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([{}, { APP_ORIGIN: "http://voice.example" }, { APP_ORIGIN: "https://voice.example/path" },
  { APP_ORIGIN: "https://user:pass@voice.example" }, { APP_ORIGIN: "https://voice.example?query=1" }])(
  "未配置或无效云端origin配置fail closed 503：%j", (configured) => {
    expect(() => auth.assertCloudOrigin(req(), configured)).toThrow(expect.objectContaining({ status: 503 }));
  },
);

it.each([{}, { ACCESS_TEAM_DOMAIN: "https://test-team.cloudflareaccess.com", ACCESS_AUD: "aud" },
  { ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com", ACCESS_AUD: " " },
  { ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com.evil.example", ACCESS_AUD: "aud" }])(
  "Access配置不完整或非法fail closed503：%j", async (configured) => {
    await expect(auth.assertCloudAccess(req(), configured)).rejects.toMatchObject({ status: 503 });
    expect(jwksFetch).not.toHaveBeenCalled();
  },
);

it("缺少Access token返回401，伪造email头不被当作认证", async () => {
  await expect(auth.assertCloudAccess(req({ headers: { "cf-access-authenticated-user-email": "trusted@example.com" } }), env))
    .rejects.toMatchObject({ status: 401 });
  expect(jwksFetch).not.toHaveBeenCalled();
});

it("显式public模式无需Access配置或JWT，且不请求验证密钥", async () => {
  await expect(auth.assertCloudAccess(req(), { ACCESS_MODE: "public" })).resolves.toBeUndefined();
  expect(jwksFetch).not.toHaveBeenCalled();
});

it.each([undefined, "", "PUBLIC", "false", "publci", "access"])(
  "缺少或非public模式仍要求完整Access配置：%s", async (mode) => {
    await expect(auth.assertCloudAccess(req(), { ACCESS_MODE: mode })).rejects.toMatchObject({ status: 503 });
  },
);

it.each(["https://voice.example/api/voices", "https://localhost/api/voices", "http://other.example/api/voices"])(
  "DEV_LOCAL=true不能绕过生产或非HTTP回环认证：%s", async (url) => {
    await expect(auth.assertCloudAccess(req({}, url), { DEV_LOCAL: "true" })).rejects.toMatchObject({ status: 503 });
  },
);

it.each(["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"])(
  "仅显式本地HTTP回环preview允许免Access：%s", async (origin) => {
    const preview = { DEV_LOCAL: "true", APP_ORIGIN: origin };
    const request = req({}, `${origin}/`);
    expect(() => auth.assertCloudOrigin(request, preview)).not.toThrow();
    await expect(auth.assertCloudAccess(request, preview)).resolves.toBeUndefined();
    expect(jwksFetch).not.toHaveBeenCalled();
  },
);

it("生产HTTP地址即使DEV_LOCAL=true仍返回503", () => {
  expect(() => auth.assertCloudOrigin(req({}, "http://voice.example/"), {
    ...env, APP_ORIGIN: "http://voice.example", DEV_LOCAL: "true",
  })).toThrow(expect.objectContaining({ status: 503 }));
});

it("URL和Host必须为配置origin，转发头不能改变判断", () => {
  expect(() => auth.assertCloudOrigin(req({ headers: { host: "evil.example" } }), env))
    .toThrow(expect.objectContaining({ status: 403 }));
  expect(() => auth.assertCloudOrigin(req({ headers: {
    host: "evil.example", "x-forwarded-host": "voice.example", "x-forwarded-proto": "https",
  } }, "https://evil.example/api/voices"), env)).toThrow(expect.objectContaining({ status: 403 }));
  expect(() => auth.assertCloudOrigin(req({ headers: {
    host: "voice.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http",
  } }), env)).not.toThrow();
});

it.each(["https://evil.example", "https://voice.example/", "null", "https://voice.example https://evil.example"])(
  "写请求拒绝非精确同源Origin：%s", (origin) => {
    expect(() => auth.assertCloudOrigin(req({ method: "POST", headers: { origin } }), env))
      .toThrow(expect.objectContaining({ status: 403 }));
  },
);

it("写请求允许精确同源浏览器或无Origin CLI，均仍需独立认证", async () => {
  const requests = [req({ method: "POST", headers: { origin: "https://voice.example" } }), req({ method: "DELETE" })];
  for (const request of requests) {
    expect(() => auth.assertCloudOrigin(request, env)).not.toThrow();
    await expect(auth.assertCloudAccess(request, env)).rejects.toMatchObject({ status: 401 });
  }
});

it("真实RS256签名token通过远程JWKS验证，并只缓存公开验证密钥", async () => {
  await expect(auth.assertCloudAccess(withToken(await token()), env)).resolves.toBeUndefined();
  await expect(auth.assertCloudAccess(withToken(await token({ sub: "second-user" })), env)).resolves.toBeUndefined();
  expect(jwksFetch).toHaveBeenCalledTimes(1);
  expect(String(jwksFetch.mock.calls[0][0])).toBe(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  expect(jwksFetch.mock.calls[0][1]).toEqual(expect.objectContaining({ redirect: "manual", method: "GET" }));
});

it.each([
  { iss: "https://evil.cloudflareaccess.com" },
  { aud: "different-app" },
  { exp: 1 },
  { exp: undefined },
  { sub: undefined },
  { nbf: Math.floor(Date.now() / 1000) + 3600 },
])("真实签名也必须满足issuer/audience/exp/sub/nbf：%j", async (claims) => {
  await expect(auth.assertCloudAccess(withToken(await token(claims)), env)).rejects.toMatchObject({ status: 401 });
});

it("同kid但不同私钥的签名无效时返回401", async () => {
  await expect(auth.assertCloudAccess(withToken(await token({}, otherPrivateKey)), env)).rejects.toMatchObject({ status: 401 });
});

it("非法JWT与JWKS服务错误都不回显token或网络细节", async () => {
  await expect(auth.assertCloudAccess(withToken("secret-not-a-jwt"), env)).rejects.toMatchObject({
    status: 401, message: "登录已失效或无权访问，请重新通过 Cloudflare Access 登录。",
  });
  jwksFetch.mockRejectedValueOnce(new Error("private internal network details"));
  await expect(auth.assertCloudAccess(withToken(await token()), env)).rejects.toMatchObject({
    status: 401, message: "登录已失效或无权访问，请重新通过 Cloudflare Access 登录。",
  });
});
