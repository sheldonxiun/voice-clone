/* Optional real-browser check: node tests/browser-smoke.cjs
 * Requires Node 22+, Microsoft Edge (or EDGE_PATH), and ffmpeg on PATH.
 * Uses only a local mock API and a generated 0.3-second MP3 fixture.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const cache = path.join(root, ".cache");
fs.mkdirSync(cache, { recursive: true });
const artifacts = fs.mkdtempSync(path.join(cache, "browser-check-"));
const downloads = path.join(artifacts, "downloads");
fs.mkdirSync(downloads);
const fixture = path.join(artifacts, "fixture.mp3");
const generated = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.3", "-codec:a", "libmp3lame", "-q:a", "9", "-y", fixture], { encoding: "utf8", windowsHide: true });
assert.equal(generated.status, 0, "MP3 generation failed: " + (generated.error || generated.stderr));
const mp3 = fs.readFileSync(fixture);
const edge = process.env.EDGE_PATH || path.join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Microsoft/Edge/Application/msedge.exe");
assert.ok(fs.existsSync(edge), "Set EDGE_PATH to a Chromium-compatible browser executable.");
let voices = [], cloneCalls = 0, ttsCalls = 0, failNextTts = false;
const server = http.createServer(async (request, response) => {
  const send = (status, data, type = "application/json") => {
    response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    response.end(type === "application/json" ? JSON.stringify(data) : data);
  };
  if (request.url === "/api/voices" && request.method === "GET") return send(200, { voices, warning: null });
  if (request.url === "/api/voices" && request.method === "POST") {
    cloneCalls += 1;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.ok(body.includes(Buffer.from("浏览器测试声音")));
    assert.ok(body.includes(Buffer.from("fixture.mp3")));
    assert.ok(body.includes(mp3));
    const voice = { id: "browser-voice", name: "浏览器测试声音", state: "trained" };
    voices = [voice];
    return setTimeout(() => send(201, voice), 100);
  }
  if (request.url === "/api/voices/browser-voice" && request.method === "DELETE") {
    voices = voices.filter(voice => voice.id !== "browser-voice");
    response.writeHead(204, { "cache-control": "no-store" });
    response.end();
    return;
  }
  if (request.url === "/api/tts" && request.method === "POST") {
    ttsCalls += 1;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString("utf8")), { voice_id: "browser-voice", text: "你好，浏览器验证。" });
    if (failNextTts) { failNextTts = false; return send(429, { detail: "模拟限流，请稍后重试" }); }
    return setTimeout(() => send(200, mp3, "audio/mpeg"), 100);
  }
  const files = { "/": ["index.html", "text/html; charset=utf-8"], "/static/app.js": ["app.js", "text/javascript; charset=utf-8"], "/static/style.css": ["style.css", "text/css; charset=utf-8"] };
  const asset = files[request.url];
  if (asset) return send(200, fs.readFileSync(path.join(root, "app/static", asset[0])), asset[1]);
  send(404, { detail: "not found" });
});
let browser, socket, command;
let browserLog = "";
let browserFailure = null;
let finishing = false;
let activeTargetId = null;
const pending = new Map();
const protocolEvents = [];
function failPending(error) {
  browserFailure = error;
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(error);
  }
  pending.clear();
}
function browserExitError(code, signal) {
  const fatal = browserLog.split(/\r?\n/).filter(line => /FATAL|GPU process exited unexpectedly/.test(line)).slice(-4).join("\n");
  return new Error(`Edge exited before browser verification finished (code=${code}, signal=${signal}).${fatal ? "\n" + fatal : " See edge-stderr.log."}`);
}
async function main() {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  browser = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=0", "--user-data-dir=" + path.join(artifacts, "profile"), "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  browser.on("exit", (code, signal) => {
    if (!finishing) failPending(browserExitError(code, signal));
  });
  const endpoint = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Edge startup timed out: " + output.slice(-1500))), 15000);
    browser.on("error", error => { clearTimeout(timer); reject(error); });
    browser.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(browserExitError(code, signal));
    });
    browser.stderr.on("data", chunk => {
      output += chunk.toString();
      browserLog += chunk.toString();
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let serial = 0;
  socket.addEventListener("message", event => {
    const data = JSON.parse(event.data);
    if (data.method) {
      protocolEvents.push(data);
      if (data.method === "Target.targetCrashed" && data.params.targetId === activeTargetId) {
        failPending(new Error("Edge page crashed: " + JSON.stringify(data.params)));
      }
    }
    if (!data.id || !pending.has(data.id)) return;
    const { resolve, reject, timer } = pending.get(data.id);
    pending.delete(data.id);
    clearTimeout(timer);
    if (data.error) reject(new Error(JSON.stringify(data.error))); else resolve(data.result);
  });
  command = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (browserFailure) return reject(browserFailure);
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  await command("Target.setDiscoverTargets", { discover: true });
  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  activeTargetId = targetId;
  const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
  console.log("Browser attached: " + sessionId);
  const evaluate = async expression => {
    const result = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = condition => evaluate("new Promise((resolve, reject) => { const started = Date.now(); const check = () => { if (" + condition + ") resolve(true); else if (Date.now() - started > 5000) reject(new Error('Browser condition timed out')); else setTimeout(check, 20); }; check(); })");
  console.log("Runtime probe: " + await evaluate("1 + 1"));
  await command("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await command("Page.navigate", { url: baseUrl }, sessionId);
  await waitFor('document.getElementById("voice-status")?.textContent.includes("请先")');
  assert.equal(await evaluate('document.getElementById("generate-button").disabled'), true);
  console.log("PASS browser: initial list and empty-state prompt");
  await command("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: false }, sessionId);
  const layout = await evaluate('({ width: innerWidth, documentWidth: document.documentElement.scrollWidth, buttons: [...document.querySelectorAll("button")].map(button => button.getBoundingClientRect().height), voiceRow: getComputedStyle(document.querySelector(".voice-row")).flexDirection })');
  assert.equal(layout.width, 320);
  assert.ok(layout.documentWidth <= 320, JSON.stringify(layout));
  assert.ok(layout.buttons.every(height => height >= 44));
  assert.equal(layout.voiceRow, "column");
  const screenshot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }, sessionId);
  fs.writeFileSync(path.join(artifacts, "narrow-page.png"), Buffer.from(screenshot.data, "base64"));
  console.log("PASS browser: 320px layout, no overflow, 44px controls");
  await evaluate('(() => { document.getElementById("voice-name").value = "浏览器测试声音"; const transfer = new DataTransfer(); const bytes = Uint8Array.from(atob(' + JSON.stringify(mp3.toString("base64")) + '), char => char.charCodeAt(0)); transfer.items.add(new File([bytes], "fixture.mp3", { type: "audio/mpeg" })); document.getElementById("audio-file").files = transfer.files; document.getElementById("clone-form").requestSubmit(); document.getElementById("clone-form").dispatchEvent(new Event("submit", { cancelable: true })); })()');
  await waitFor('document.getElementById("voice-select").value === "browser-voice" && !document.getElementById("clone-button").disabled');
  assert.equal(cloneCalls, 1);
  assert.equal(await evaluate('document.getElementById("generate-button").disabled'), false);
  console.log("PASS browser: multipart clone, duplicate guard, refresh and auto-select");
  await evaluate('(() => { document.getElementById("speech-text").value = "你好，浏览器验证。"; document.getElementById("speech-form").requestSubmit(); document.getElementById("speech-form").dispatchEvent(new Event("submit", { cancelable: true })); })()');
  await waitFor('!document.getElementById("result").hidden && !document.getElementById("generate-button").disabled');
  assert.equal(ttsCalls, 1);
  await waitFor('document.getElementById("audio-player").readyState >= 2');
  const playback = await evaluate('(async () => { const player = document.getElementById("audio-player"); await player.play(); const started = Date.now(); while (player.currentTime === 0 && Date.now() - started < 1500) await new Promise(resolve => setTimeout(resolve, 20)); const value = { duration: player.duration, time: player.currentTime, error: player.error?.code || null, source: player.src, download: document.getElementById("download-link").href }; player.pause(); return value; })()');
  assert.ok(playback.duration > 0);
  assert.ok(playback.time > 0);
  assert.equal(playback.error, null);
  assert.equal(playback.source, playback.download);
  console.log("PASS browser: MP3 decoded and played, result and download share audio URL");
  await evaluate('document.getElementById("download-link").click()');
  const downloaded = path.join(downloads, "speech.mp3");
  for (let i = 0; i < 50 && !fs.existsSync(downloaded); i += 1) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(fs.existsSync(downloaded), "Browser did not download speech.mp3");
  assert.deepEqual(fs.readFileSync(downloaded), mp3);
  failNextTts = true;
  await evaluate('document.getElementById("speech-form").requestSubmit()');
  await waitFor('document.getElementById("speech-status").textContent.includes("模拟限流")');
  assert.equal(await evaluate('document.getElementById("audio-player").src'), playback.source);
  assert.equal(await evaluate('document.getElementById("speech-text").value'), "你好，浏览器验证。");
  assert.equal(await evaluate('document.getElementById("generate-button").disabled'), false);
  await evaluate('document.getElementById("speech-form").requestSubmit()');
  await waitFor('document.getElementById("audio-player").src !== ' + JSON.stringify(playback.source) + ' && !document.getElementById("generate-button").disabled');
  console.log("PASS browser: downloaded bytes match, failure preserves audio/input, manual retry succeeds");
  await evaluate('window.confirm = () => true');
  await evaluate('document.getElementById("delete-button").click()');
  await waitFor('document.getElementById("voice-select").value === "" && document.getElementById("voice-status").textContent.includes("本地记录已删除")');
  assert.equal(await evaluate('document.getElementById("voice-select").disabled'), true);
  assert.equal(await evaluate('document.getElementById("delete-button").disabled'), true);
  console.log("PASS browser: 204 delete removes local record and updates the page");
  console.log("Artifacts: " + path.relative(root, artifacts));
}
main().catch(error => {
  console.error(error);
  fs.writeFileSync(path.join(artifacts, "failure.txt"), String(error.stack || error));
  console.error("Failure artifacts: " + path.relative(root, artifacts));
  process.exitCode = 1;
}).finally(async () => {
  finishing = true;
  if (command && socket?.readyState === WebSocket.OPEN) { try { await command("Browser.close"); } catch {} }
  failPending(new Error("Browser verification closed"));
  socket?.close(); browser?.kill(); server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(path.join(artifacts, "edge-stderr.log"), browserLog);
  fs.writeFileSync(path.join(artifacts, "cdp-events.json"), JSON.stringify(protocolEvents, null, 2));
});
