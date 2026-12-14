import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { makeMp3, makeWav } from "../tests/fixtures/audio-fixtures.ts";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const cloud = process.argv.includes("--cloud");
const audioPath = process.argv.slice(2).find(argument => argument !== "--cloud"); // An explicit file opts into a real Fish upload.
assert.ok(!cloud || !audioPath, "云端验收只允许模拟上游，不接受真实音频路径");
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const name = `验收-${crypto.randomUUID()}`;
const dataDir = await mkdtemp(join(tmpdir(), "voice-e2e-"));
let app, browser, upstream;
let retainData = false;
let failSpeech = false;
let createCalls = 0;
try {
  const env = { ...process.env, DATA_DIR: dataDir };
  if (!audioPath) {
    let statusReads = 0;
    upstream = createServer(async (req, res) => {
      for await (const chunk of req) {} // Consume the multipart upload.
      if (req.method === "POST" && req.url === "/model") {
        if (++createCalls === 1) {
          res.writeHead(502).end();
          return;
        }
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ _id: "test-model", state: "created" }));
      } else if (req.method === "GET" && req.url === "/model/test-model") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ _id: "test-model", state: ++statusReads === 1 ? "training" : "trained" }));
      } else if (req.method === "POST" && req.url === "/v1/tts") {
        if (failSpeech) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "synthetic upstream failure" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(Buffer.from(makeMp3(1)));
      } else if (req.method === "DELETE" && req.url === "/model/test-model") {
        res.writeHead(204).end();
      } else {
        res.writeHead(400).end();
      }
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    Object.assign(env, { FISH_API_BASE_URL: `http://127.0.0.1:${upstream.address().port}`, FISH_API_KEY: "test", FISH_PROXY: "" });
  }
  let appArgs = ["scripts/local.mjs", "start", "-H", "127.0.0.1", "-p", "0"];
  if (cloud) {
    const migrate = spawn(process.execPath, [wrangler, "d1", "execute", "voice-clone-studio", "--local", "--persist-to", dataDir,
      "--file", "deploy/migrations/0001_cloud.sql", "--config", "deploy/wrangler.jsonc"], {
      env: { ...env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "inherit", "inherit"], windowsHide: true,
    });
    const [code] = await once(migrate, "exit");
    assert.equal(code, 0, "云端验收数据库初始化失败");
    const portServer = createServer();
    portServer.listen(0, "127.0.0.1");
    await once(portServer, "listening");
    const port = portServer.address().port;
    await new Promise((resolve, reject) => portServer.close(error => error ? reject(error) : resolve()));
    appArgs = [wrangler, "dev", "--config", "deploy/wrangler.jsonc", "--compatibility-date", "2026-12-01", "--persist-to", dataDir, "--ip", "127.0.0.1", "--port", String(port),
      "--var", "DEV_LOCAL:true", "--var", `APP_ORIGIN:http://127.0.0.1:${port}`, "--var", "FISH_API_KEY:test", "--var", `FISH_API_BASE_URL:${env.FISH_API_BASE_URL}`];
    env.WRANGLER_SEND_METRICS = "false";
    env.BROWSER = "none";
  }
  app = spawn(process.execPath, appArgs, {
    env, stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
  });
  let base;
  const startupTimer = setTimeout(() => app.kill(), 60_000);
  for await (const line of createInterface({ input: app.stdout })) {
    base ??= line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (base && (line.includes("Ready") || cloud && line.includes("ready"))) break;
  }
  clearTimeout(startupTimer);
  if (cloud) app.stdout.pipe(process.stdout);
  assert.ok(base, cloud ? "云端服务启动失败，请先运行云端构建" : "生产服务启动失败，请先运行 npm run build");
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
  const runtimeErrors = [];
  page.on("pageerror", () => runtimeErrors.push("uncaught page exception"));
  page.on("console", message => {
    if (message.type() === "error" && /hydration|Minified React error|Content Security Policy|Refused to/i.test(message.text())) runtimeErrors.push("React or CSP error");
  });
  await page.goto(base);
  if (cloud) {
    await page.getByText("文件不超过 50 MB", { exact: true }).waitFor();
    assert.equal(await page.getByText(/本站访客共用声音库与账户额度/).count(), 1);
    const crossOrigin = await page.request.post(base + "/api/tts", { headers: { Origin: "https://untrusted.example" }, data: {} });
    assert.equal(crossOrigin.status(), 403, "云端拒绝跨站写请求");
    const headers = (await page.request.get(base)).headers();
    assert.equal(headers["x-frame-options"], "DENY");
    assert.ok(headers["content-security-policy"]?.includes("frame-ancestors 'none'"));
  }
  const nav = page.getByRole("navigation", { name: "工作区" });
  const switchTo = async section => {
    if (section === "声音库") {
      await nav.getByRole("button", { name: "克隆声音", exact: true }).click();
      await page.getByRole("button", { name: "查看声音库", exact: true }).click();
    } else {
      await nav.getByRole("button", { name: section, exact: true }).click();
    }
  };
  assert.equal(await nav.getByRole("button", { name: "声音库", exact: true }).count(), 0);
  async function checkWidth() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "页面超出视口宽度");
  }
  await page.getByRole("heading", { name: "克隆私有声音" }).waitFor();
  const securityHeaders = (await page.request.get(base)).headers();
  assert.equal(securityHeaders["x-content-type-options"], "nosniff");
  assert.equal(securityHeaders["x-frame-options"], "DENY");
  assert.ok(!securityHeaders["content-security-policy"].includes("unsafe-eval"));
  if (!audioPath) {
    assert.equal((await page.request.post(base + "/api/tts", { data: {}, headers: { Origin: "https://untrusted.example" } })).status(), 403);
    assert.equal((await page.request.post(base + "/api/tts", { data: {}, headers: { Origin: base } })).status(), 422);
    await switchTo("文本转语音");
    await page.getByRole("button", { name: "前往克隆声音" }).click();
    await page.getByLabel("音频文件").setInputFiles({ name: "empty.wav", mimeType: "audio/wav", buffer: Buffer.alloc(0) });
    await page.getByText("音频文件不能为空。", { exact: true }).waitFor();
    await page.getByLabel("音频文件").setInputFiles({ name: "short.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(10)) });
    await page.getByText(/当前约 10 秒/).waitFor();
    await page.getByRole("button", { name: "移除文件", exact: true }).click();
  }
  const formBounds = await page.locator("form").boundingBox();
  const asideBounds = await page.getByRole("complementary", { name: "克隆参考信息" }).boundingBox();
  assert.ok(formBounds.x + formBounds.width <= asideBounds.x, "桌面端的辅助信息位于表单右侧");
  const libraryBounds = await page.locator(".library-section").boundingBox();
  assert.ok(libraryBounds.y >= Math.max(formBounds.y + formBounds.height, asideBounds.y + asideBounds.height), "声音库位于克隆模块下方");
  await checkWidth();
  await mkdir("temp", { recursive: true });
  await page.screenshot({ path: `temp/${cloud ? "cloud" : "local"}-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  await page.screenshot({ path: `temp/${cloud ? "cloud" : "local"}-mobile.png`, fullPage: true });
  await page.getByLabel("声音名称").fill(name);
  await page.getByLabel("音频文件").setInputFiles(audioPath ?? {
    name: "sample.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(30)),
  });
  if (!audioPath) {
    const submit = page.getByRole("button", { name: "提交并在 Fish Audio 创建" });
    // 失败的云端请求保留同名占位，正常创建使用另一名称。
    await page.getByLabel("声音名称").fill(`${name}-uncertain`);
    await submit.click();
    await page.getByText("结果待核对", { exact: true }).waitFor();
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "重试创建" }).count(), 0);
    await checkWidth();
    await page.getByRole("button", { name: "已核对 Fish Audio，解除提交保护" }).click();
    await page.getByLabel("声音名称").fill(name);
    assert.equal(createCalls, 1, "解除保护不能自行提交");
  }
  const created = page.waitForResponse(r => r.url() === base + "/api/voices" && r.request().method() === "POST", { timeout: 205000 });
  await page.getByRole("button", { name: "提交并在 Fish Audio 创建" }).click();
  const result = await created;
  console.log(new Date().toISOString(), "POST /api/voices", result.status(), name);
  assert.equal(result.status(), 201, !audioPath && result.status() !== 201 ? await result.text() : "创建请求应返回 201");
  if (!audioPath) assert.equal(createCalls, 2);
  retainData = Boolean(audioPath);
  const { id } = await result.json();
  await switchTo("声音库");
  await checkWidth();
  if (!audioPath) {
    await page.locator(".library-section").getByText("训练中", { exact: true }).waitFor();
    await page.getByLabel("搜索模型").fill(name);
    assert.equal(await page.locator(".library-section").getByRole("heading", { name }).count(), 1);
    await page.getByRole("button", { name: "清除搜索", exact: true }).click();
    await page.getByRole("button", { name: "进行中", exact: true }).click();
    await page.locator(".library-section").getByText("训练中", { exact: true }).waitFor();
    await checkWidth();
    await page.getByRole("button", { name: "全部", exact: true }).click();
    await page.getByRole("button", { name: "用于文本转语音" }).click();
    assert.equal(await page.getByLabel("选择声音").inputValue(), id);
    await page.getByLabel("输入文本").fill("一段用于验收的合成文本");
    const speech = page.waitForResponse(r => r.url() === base + "/api/tts" && r.request().method() === "POST");
    await page.getByRole("button", { name: "生成语音" }).click();
    assert.equal((await speech).status(), 200);
    const audio = page.getByLabel("试听生成的语音");
    await page.getByRole("button", { name: "播放语音", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("audio")?.currentTime > 0);
    await page.getByRole("button", { name: "暂停语音", exact: true }).click();
    assert.equal(await audio.evaluate(element => element.paused), true);
    const progress = page.getByRole("slider", { name: "播放进度" });
    await progress.focus();
    await progress.press("ArrowRight");
    assert.ok(await audio.evaluate(element => element.currentTime > 0));
    await page.getByRole("button", { name: "静音", exact: true }).click();
    assert.equal(await audio.evaluate(element => element.muted), true);
    await page.getByRole("button", { name: "取消静音", exact: true }).click();
    assert.equal(await audio.evaluate(element => element.muted), false);
    await checkWidth();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "下载 MP3" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "speech.mp3");
    assert.equal(await download.failure(), null);
    const oldAudioUrl = await audio.getAttribute("src");
    failSpeech = true;
    const failedSpeech = page.waitForResponse(r => r.url() === base + "/api/tts" && r.request().method() === "POST");
    await page.getByRole("button", { name: "生成语音" }).click();
    assert.equal((await failedSpeech).status(), 502);
    await page.getByText("Fish Audio 服务暂时不可用（HTTP 502）。", { exact: true }).waitFor();
    assert.equal(await audio.getAttribute("src"), oldAudioUrl, "合成失败保留旧音频");
    assert.equal(await page.getByLabel("输入文本").inputValue(), "一段用于验收的合成文本");
    failSpeech = false;
    await switchTo("声音库");
    await page.getByLabel("声音名称").fill(name);
    await page.getByText(/已存在同名模型/).waitFor();
    assert.equal(await page.getByRole("button", { name: "提交并在 Fish Audio 创建" }).isDisabled(), true);
    await page.getByRole("button", { name: "重置本次输入" }).click();
    await page.getByRole("button", { name: `删除模型 ${name}` }).click();
    await page.getByRole("alertdialog").waitFor();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal((await (await page.request.get(base + "/api/voices")).json()).voices.length, 1);
  }
  await page.getByRole("button", { name: `删除模型 ${name}` }).click();
  if (cloud) {
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    assert.ok((await dialog.textContent()).includes("所有访客共用的云端声音记录和 Fish Audio"));
  }
  const deleted = page.waitForResponse(r => r.url() === base + "/api/voices/" + encodeURIComponent(id) && r.request().method() === "DELETE");
  await page.getByRole("button", { name: "确认删除" }).click();
  assert.equal((await deleted).status(), 204);
  await page.reload();
  await switchTo("声音库");
  await page.getByRole("button", { name: "创建第一个模型" }).waitFor();
  assert.deepEqual((await (await page.request.get(base + "/api/voices")).json()).voices, []);
  assert.deepEqual(runtimeErrors, [], "浏览器不应出现未捕获异常、水合或 CSP 错误");
  retainData = false;
  console.log("DELETE 204，重新加载后列表为空");
} finally {
  await browser?.close();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, "exit");
    app.kill();
    await exited;
  }
  upstream?.close();
  if (retainData) console.error("保留验收数据库", dataDir);
  else await rm(dataDir, { recursive: true, force: true });
}
