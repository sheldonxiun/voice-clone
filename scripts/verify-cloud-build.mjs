import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { parseEnv } from "node:util";
import { join } from "node:path";

const html = await readFile("dist/client/index.html", "utf8");
assert.ok(html.includes("50 MB"), "云端静态页面缺少 50 MB 策略");
assert.ok(!html.includes("FISH_API_KEY="), "静态页面包含服务端环境配置");
let secret = "";
try { secret = parseEnv(await readFile(".env", "utf8")).FISH_API_KEY ?? ""; }
catch (error) { if (error.code !== "ENOENT") throw error; }

async function files(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await files(file));
    else output.push(file);
  }
  return output;
}

const assets = await files("dist/client");
for (const file of assets) {
  const contents = await readFile(file, "utf8");
  assert.ok(!secret || !contents.includes(secret), "云端资源包含本机 Fish 密钥");
  assert.ok(!contents.includes("node:sqlite"), "云端资源包含本机 SQLite 实现");
}
const worker = await readFile("deploy/.wrangler/dry-run/worker.js", "utf8");
assert.ok(!/node:sqlite|from ["']undici["']|class ProxyAgent/.test(worker), "Worker 包含本机依赖");
assert.ok(!secret || !worker.includes(secret), "Worker 包含本机 Fish 密钥");
console.log(`Cloud build verified: ${assets.length} static assets; Worker ${Buffer.byteLength(worker)} bytes; no local database or embedded Fish secret.`);
