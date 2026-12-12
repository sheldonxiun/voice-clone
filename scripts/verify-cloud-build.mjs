import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { parseEnv } from "node:util";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));

const html = await readFile("dist/client/index.html", "utf8");
assert.ok(html.includes("50 MB"), "云端静态页面缺少 50 MB 策略");
assert.ok(!html.includes("FISH_API_KEY="), "静态页面包含服务端环境配置");
const secrets = new Set(process.env.FISH_API_KEY ? [process.env.FISH_API_KEY] : []);
for (const filename of [".env", ".env.local", ".env.production", ".env.production.local", "deploy/.dev.vars"]) {
  try {
    const secret = parseEnv(await readFile(filename, "utf8")).FISH_API_KEY;
    if (secret) secrets.add(secret);
  } catch (error) { if (error.code !== "ENOENT") throw error; }
}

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
  assert.ok(![...secrets].some(secret => contents.includes(secret)), "云端资源包含 Fish 密钥");
  assert.ok(!/node:sqlite|class ProxyAgent/.test(contents), "云端资源包含本机运行时");
}
const worker = await readFile("deploy/.wrangler/dry-run/worker.js", "utf8");
assert.ok(!/node:sqlite|from ["']undici["']|class ProxyAgent/.test(worker), "Worker 包含本机依赖");
assert.ok(![...secrets].some(secret => worker.includes(secret)), "Worker 包含 Fish 密钥");
console.log(`Cloud build verified: ${assets.length} static assets; Worker ${Buffer.byteLength(worker)} bytes; no local database or embedded Fish secret.`);
