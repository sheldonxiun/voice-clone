import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Synthetic data and localhost mocks only. This checks local workerd reliability,
// not production Workers CPU billing or free-plan CPU enforcement.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tempParent = await realpath(tmpdir());
const temp = await mkdtemp(join(tempParent, "voice-cloud-resource-"));
const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");
const state = join(temp, "state");
const config = join(temp, "wrangler.json");
const started = performance.now();
let app;
let mock;
let modelCalls = 0;
let modelBytes = 0;
let modelStarted = 0;
let ttsCalls = 0;

function record(bytes, status, extra = {}) {
  console.log(JSON.stringify({ bytes, status, requests: modelCalls, elapsedMs: Math.round(performance.now() - started), ...extra }));
}

function childEnv() {
  const env = { WRANGLER_SEND_METRICS: "false", BROWSER: "none", CI: "true" };
  for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOME"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

async function command(args) {
  const child = spawn(process.execPath, [wrangler, ...args], { cwd: temp, env: childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.resume();
  child.stderr.resume();
  const [code] = await once(child, "exit");
  assert.equal(code, 0, "Local database initialization failed");
}

async function availablePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
  return port;
}

const zeroes = Buffer.alloc(65_536);
async function* zeroBytes(count) {
  while (count > 0) {
    const size = Math.min(count, zeroes.length);
    yield zeroes.subarray(0, size);
    count -= size;
  }
}

async function* wav(size) {
  // A standard 90-second 8kHz mono WAV, plus an ignored trailing JUNK chunk.
  const dataBytes = 720_000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(size - 8, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24); header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(dataBytes, 40);
  yield header;
  yield* zeroBytes(dataBytes);
  const junk = Buffer.alloc(8);
  junk.write("JUNK"); junk.writeUInt32LE(size - 52 - dataBytes, 4);
  yield junk;
  yield* zeroBytes(size - 52 - dataBytes);
}

function upload(base, bytes, name, { declared = true, raw = false } = {}) {
  const controller = new AbortController();
  const boundary = "resource-check-boundary";
  const prefix = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n${name}\r\n--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="reference.wav"\r\nContent-Type: audio/wav\r\n\r\n`);
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
  const sent = { bytes: 0, finished: false, closed: false };
  async function* body() {
    try {
      sent.bytes += prefix.length; yield prefix;
      for await (const chunk of raw ? zeroBytes(bytes) : wav(bytes)) {
        if (controller.signal.aborted) return;
        if (raw && sent.bytes > 51_000_000) await new Promise(done => setTimeout(done, 5));
        sent.bytes += chunk.length;
        yield chunk;
      }
      sent.bytes += suffix.length; yield suffix;
      sent.finished = true;
    } finally { sent.closed = true; }
  }
  const headers = { "content-type": `multipart/form-data; boundary=${boundary}`, Origin: base };
  if (declared) headers["content-length"] = String(prefix.length + bytes + suffix.length);
  return { sent, abort: () => controller.abort(), response: fetch(`${base}/api/voices`, { method: "POST", headers, body: body(), duplex: "half", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(200_000)]) }) };
}

try {
  mock = createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/model") modelStarted += 1;
    let received = 0;
    for await (const chunk of req) received += chunk.length;
    if (req.method === "POST" && req.url === "/model") {
      modelBytes += received;
      modelCalls += 1;
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ _id: `resource-model-${modelCalls}`, state: "trained" }));
    } else if (req.method === "POST" && req.url === "/v1/tts") {
      ttsCalls += 1;
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.write(Buffer.from([0x49]));
      setImmediate(() => { res.write(Buffer.from([0x44])); setImmediate(() => res.end(Buffer.from([0x33, 1, 2, 3]))); });
    } else { res.writeHead(404).end(); }
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const port = await availablePort();
  const base = `http://127.0.0.1:${port}`;
  await writeFile(join(temp, ".env"), "");
  await writeFile(config, JSON.stringify({
    name: "voice-cloud-resource-check", main: join(root, "apps/cloudflare/src/worker.ts"),
    tsconfig: join(root, "apps/cloudflare/tsconfig.json"), compatibility_date: "2026-12-01",
    assets: { directory: join(root, "dist/client"), binding: "ASSETS", run_worker_first: true },
    d1_databases: [{ binding: "DB", database_name: "resource-check", database_id: "00000000-0000-0000-0000-000000000001" }],
    vars: { FISH_MODEL: "s2.1-pro-free", FISH_API_KEY: "local-mock-only", FISH_API_BASE_URL: `http://127.0.0.1:${mock.address().port}`, APP_ORIGIN: base },
  }));
  await command(["d1", "execute", "resource-check", "--config", config, "--local", "--persist-to", state, "--file", join(root, "deploy/migrations/0001_cloud.sql")]);
  app = spawn(process.execPath, [wrangler, "dev", "--config", config, "--local", "--persist-to", state,
    "--ip", "127.0.0.1", "--port", String(port), "--var", "DEV_LOCAL:true"],
  { cwd: temp, env: childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  app.stdout.resume(); app.stderr.resume();
  const deadline = Date.now() + 60_000;
  let ready = false;
  while (Date.now() < deadline) {
    assert.ok(app.exitCode === null && app.signalCode === null, "Local workerd stopped during startup");
    try { ready = (await fetch(`${base}/api/voices`, { signal: AbortSignal.timeout(1000) })).status === 200; } catch {}
    if (ready) break;
    await new Promise(done => setTimeout(done, 250));
  }
  assert.ok(ready, "Local workerd startup timed out");

  const baseline = await upload(base, 1_000_000, "resource-baseline").response;
  const diagnostic = baseline.ok ? {} : await baseline.clone().json().catch(() => ({}));
  record(1_000_000, baseline.status, { startedRequests: modelStarted, connectionFailure: diagnostic.detail?.startsWith("无法连接") ?? false,
    upstream502: diagnostic.detail?.includes("HTTP 502") ?? false });
  assert.equal(baseline.status, 201);
  await baseline.body?.cancel();

  const first = await upload(base, 50_000_000, "resource-single").response;
  record(50_000_000, first.status);
  assert.equal(first.status, 201);
  const created = await first.json();
  assert.equal(modelCalls, 2);

  const previous = modelCalls;
  const oversize = await upload(base, 50_000_001, "resource-file-oversize").response;
  record(50_000_001, oversize.status);
  await oversize.body?.cancel();
  assert.equal(oversize.status, 413);
  assert.equal(modelCalls, previous);

  const chunked = upload(base, 60_000_000, "resource-body-oversize", { declared: false, raw: true });
  const rejected = await chunked.response;
  await rejected.body?.cancel();
  const rejectedEarly = !chunked.sent.finished && chunked.sent.bytes < 60_000_000;
  // Node fetch can keep producing a chunked body after an early HTTP response.
  // Explicitly stop that client producer; server stream cancellation is unit-tested.
  chunked.abort();
  for (let index = 0; index < 20 && !chunked.sent.closed; index += 1) await new Promise(done => setTimeout(done, 25));
  record(chunked.sent.bytes, rejected.status, { earlyResponse: rejectedEarly });
  assert.equal(rejected.status, 413);
  assert.equal(modelCalls, previous);
  assert.ok(rejectedEarly, "Oversize chunked upload was not rejected before the full body was produced");

  const concurrent = await Promise.all([upload(base, 50_000_000, "resource-concurrent-a").response,
    upload(base, 50_000_000, "resource-concurrent-b").response,
    upload(base, 50_000_000, "resource-concurrent-c").response]);
  for (const response of concurrent) { record(50_000_000, response.status); await response.body?.cancel(); }
  assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 429, 429]);
  assert.equal(modelCalls, previous + 1);

  const speech = await fetch(`${base}/api/tts`, { method: "POST", headers: { "content-type": "application/json", Origin: base },
    body: JSON.stringify({ voice_id: created.id, text: "synthetic resource check" }), signal: AbortSignal.timeout(10_000) });
  const bytes = new Uint8Array(await speech.arrayBuffer());
  record(bytes.length, speech.status, { ttsRequests: ttsCalls, forwardedBytes: modelBytes });
  assert.equal(speech.status, 200);
  assert.deepEqual([...bytes], [0x49, 0x44, 0x33, 1, 2, 3]);
  assert.equal(ttsCalls, 1);
} finally {
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, "exit"); app.kill(); await exited;
  }
  if (mock) {
    mock.closeAllConnections();
    await new Promise(done => mock.close(done));
  }
  const resolved = await realpath(temp);
  assert.ok(resolved.startsWith(tempParent + sep) && resolved !== tempParent, "Unsafe temporary cleanup path");
  // On Windows, Wrangler subprocesses can briefly hold the directory after the launcher exits.
  await rm(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
