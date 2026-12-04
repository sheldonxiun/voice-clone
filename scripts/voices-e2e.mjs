import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { makeWav } from "../src/test/audio-fixtures.ts";

const audioPath = process.argv[2]; // An explicit file opts into a real Fish upload.
const name = `验收-${crypto.randomUUID()}`;
const dataDir = await mkdtemp(join(tmpdir(), "voice-e2e-"));
let app, browser, upstream;
let retainData = false;
try {
  const env = { ...process.env, DATA_DIR: dataDir };
  if (!audioPath) {
    upstream = createServer(async (req, res) => {
      for await (const chunk of req) {} // Consume the multipart upload.
      if (req.method === "POST" && req.url === "/model") {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ _id: "test-model", state: "trained" }));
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
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "0"], {
    env, stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
  });
  let base;
  for await (const line of createInterface({ input: app.stdout })) {
    base ??= line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (base && line.includes("Ready")) break;
  }
  assert.ok(base, "生产服务启动失败，请先运行 npm run build");
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage();
  await page.goto(base);
  await page.getByLabel("声音名称").fill(name);
  await page.getByLabel("音频文件").setInputFiles(audioPath ?? {
    name: "sample.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(30)),
  });
  const created = page.waitForResponse(r => r.url() === base + "/api/voices" && r.request().method() === "POST", { timeout: 205000 });
  await page.getByRole("button", { name: "开始克隆" }).click();
  const result = await created;
  console.log(new Date().toISOString(), "POST /api/voices", result.status(), name);
  assert.equal(result.status(), 201);
  retainData = Boolean(audioPath);
  const { id } = await result.json();
  await page.getByRole("button", { name: `删除模型 ${name}` }).click();
  const deleted = page.waitForResponse(r => r.url() === base + "/api/voices/" + encodeURIComponent(id) && r.request().method() === "DELETE");
  await page.getByRole("button", { name: "确认删除" }).click();
  assert.equal((await deleted).status(), 204);
  await page.reload();
  await page.getByRole("button", { name: "创建第一个模型" }).waitFor();
  assert.deepEqual((await (await page.request.get(base + "/api/voices")).json()).voices, []);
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
