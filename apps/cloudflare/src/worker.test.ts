import worker, { type CloudEnv } from "./worker";
import type { D1DatabaseLike } from "./d1-store";

const api = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ handleCloudApi: api }));

let assets: ReturnType<typeof vi.fn<(request: Request) => Promise<Response>>>;
let dbPrepare: ReturnType<typeof vi.fn<D1DatabaseLike["prepare"]>>;
let env: CloudEnv;

function request(path: string, init: RequestInit = {}, origin = "https://voice.example"): Request {
  return new Request(`${origin}${path}`, init);
}

function expectSecurityHeaders(response: Response): void {
  expect(response.headers.get("x-frame-options")).toBe("DENY");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  const csp = response.headers.get("content-security-policy");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).not.toContain("unsafe-eval");
  expect(csp).not.toContain("wss:");
}

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue(Response.json({ voices: [], warning: null }));
  assets = vi.fn<(request: Request) => Promise<Response>>(async () => new Response("private workbench", { headers: { "cache-control": "public, max-age=3600" } }));
  dbPrepare = vi.fn<D1DatabaseLike["prepare"]>();
  env = {
    DB: { prepare: dbPrepare, batch: vi.fn() },
    ASSETS: { fetch: assets }, APP_ORIGIN: "https://voice.example",
    ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com", ACCESS_AUD: "test-audience",
  };
  // Any accidental real network access must fail the test.
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("unexpected network"); }));
});

afterEach(() => vi.unstubAllGlobals());

it.each(["/", "/assets/main.js", "/api/voices", "/api/tts"])(
  "页面静态资源和API均在认证前不可读取：%s", async (path) => {
    const response = await worker.fetch(request(path), env);
    expect(response.status).toBe(401);
    expect(assets).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
    expect(dbPrepare).not.toHaveBeenCalled();
    expectSecurityHeaders(response);
  },
);

it.each(["/", "/api/voices"])("配置不完整时503且不读资源或DB：%s", async (path) => {
  const response = await worker.fetch(request(path), { ...env, ACCESS_AUD: undefined });
  expect(response.status).toBe(503);
  expect(assets).not.toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
  expect(dbPrepare).not.toHaveBeenCalled();
  expectSecurityHeaders(response);
});

it("DEV_LOCAL=true在生产HTTPS仍要求Access", async () => {
  const response = await worker.fetch(request("/api/voices"), { ...env, DEV_LOCAL: "true" });
  expect(response.status).toBe(401);
  expect(api).not.toHaveBeenCalled();
});

it.each(["/", "/_next/static/main.js", "/api/voices"])(
  "显式公开模式允许生产页面资源和API，无需Access配置：%s", async (path) => {
    const configured = { ...env, ACCESS_MODE: "public", ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined };
    const req = request(path);
    const response = await worker.fetch(req, configured);
    expect(response.status).toBe(200);
    if (path.startsWith("/api/")) expect(api).toHaveBeenCalledWith(req, configured);
    else expect(assets).toHaveBeenCalledWith(req);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectSecurityHeaders(response);
  },
);

it("公开模式仍拒绝缺少固定地址、错误Host及跨站写入", async () => {
  const configured = { ...env, ACCESS_MODE: "public" };
  const cases = [
    { req: request("/"), configured: { ...configured, APP_ORIGIN: undefined }, status: 503 },
    { req: request("/", { headers: { host: "evil.example" } }), configured, status: 403 },
    { req: request("/api/tts", { method: "POST", headers: { origin: "https://evil.example" } }), configured, status: 403 },
  ];
  for (const entry of cases) {
    const response = await worker.fetch(entry.req, entry.configured);
    expect(response.status).toBe(entry.status);
    expectSecurityHeaders(response);
  }
  expect(api).not.toHaveBeenCalled();
  expect(assets).not.toHaveBeenCalled();
});

it("错误Host或跨域写请求在任何资源处理前返回403", async () => {
  const requests = [
    request("/", { headers: { host: "evil.example", "x-forwarded-host": "voice.example" } }),
    request("/api/tts", { method: "POST", headers: { origin: "https://evil.example" } }),
    request("/", { headers: { host: "evil.example", "x-forwarded-proto": "https" } }, "https://evil.example"),
  ];
  for (const req of requests) {
    const response = await worker.fetch(req, env);
    expect(response.status).toBe(403);
    expectSecurityHeaders(response);
  }
  expect(api).not.toHaveBeenCalled();
  expect(assets).not.toHaveBeenCalled();
  expect(dbPrepare).not.toHaveBeenCalled();
});

it("仅显式HTTP本地preview允许渲染页面，页面强制no-store", async () => {
  const preview = { ...env, DEV_LOCAL: "true", APP_ORIGIN: "http://127.0.0.1:8787" };
  const req = request("/", {}, preview.APP_ORIGIN);
  const response = await worker.fetch(req, preview);
  expect(await response.text()).toBe("private workbench");
  expect(assets).toHaveBeenCalledWith(req);
  expect(api).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expectSecurityHeaders(response);
});

it("认证通过后API路由交给handleCloudApi，响应加安全头及no-store", async () => {
  const preview = { ...env, DEV_LOCAL: "true", APP_ORIGIN: "http://localhost:8787" };
  const req = request("/api/voices", {}, preview.APP_ORIGIN);
  const response = await worker.fetch(req, preview);
  expect(await response.json()).toEqual({ voices: [], warning: null });
  expect(api).toHaveBeenCalledWith(req, preview);
  expect(assets).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expectSecurityHeaders(response);
});

it("认证后assets允许保持原资源缓存策略，但仍附加安全头", async () => {
  const preview = { ...env, DEV_LOCAL: "true", APP_ORIGIN: "http://localhost:8787" };
  const response = await worker.fetch(request("/assets/main.js", {}, preview.APP_ORIGIN), preview);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
  expectSecurityHeaders(response);
});

it("资源或API异常返回安全中文500，不暴露内部错误", async () => {
  const preview = { ...env, DEV_LOCAL: "true", APP_ORIGIN: "http://localhost:8787" };
  assets.mockRejectedValueOnce(new Error("private asset detail"));
  api.mockRejectedValueOnce(new Error("private database detail"));
  for (const path of ["/", "/api/voices"]) {
    const response = await worker.fetch(request(path, {}, preview.APP_ORIGIN), preview);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private");
    expectSecurityHeaders(response);
  }
});
