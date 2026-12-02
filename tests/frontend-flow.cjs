/* Run with Node 20+: node --test tests/frontend-flow.cjs
 * Exercises the actual browser script with a minimal DOM and mocked local API.
 * No package install, network access, or Fish Audio credentials are required.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const directory = path.resolve(__dirname, "../app/static");
const source = fs.readFileSync(path.join(directory, "app.js"), "utf8");
const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");
const readyVoice = { id: "voice-1", name: "我的声音", state: "trained" };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json" },
});
const audio = () => new Response("ID3sample", { headers: { "content-type": "audio/mpeg" } });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await new Promise(setImmediate);
};

class Element {
  constructor(id = "") {
    this.id = id;
    this.value = "";
    this.textContent = "";
    this.disabled = false;
    this.hidden = id === "result";
    this.files = [];
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
    this.attributes = {};
    this.pauseCount = 0;
  }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  async emit(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) {
      await listener({ preventDefault() {}, ...event });
    }
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; this[name] = ""; }
  replaceChildren() { this.children = []; this.value = ""; }
  append(child) { this.children.push(child); }
  pause() { this.pauseCount += 1; }
  load() { this.loadCount = (this.loadCount || 0) + 1; }
}

function browser(handler) {
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => [match[1], new Element(match[1])]));
  const window = new Element("window");
  const calls = [];
  const timers = new Map();
  const createdUrls = [];
  const revokedUrls = [];
  let timerId = 0;
  elements.get("clone-form").reset = () => {
    elements.get("voice-name").value = "";
    elements.get("audio-file").files = [];
  };
  const context = {
    document: {
      getElementById(id) { assert.ok(elements.has(id), `Missing DOM element: ${id}`); return elements.get(id); },
      createElement() { return new Element(); },
    },
    window, AbortController, FormData,
    URL: {
      createObjectURL(blob) {
        assert.ok(blob.size > 0);
        const url = `blob:test-${createdUrls.length + 1}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectURL(url) { revokedUrls.push(url); },
    },
    setTimeout(fn, delay) { timers.set(++timerId, { fn, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, options) {
      const call = { url, ...options };
      calls.push(call);
      return new Promise((resolve, reject) => {
        const abort = () => reject(new DOMException("Request aborted", "AbortError"));
        options.signal.addEventListener("abort", abort, { once: true });
        if (options.signal.aborted) return abort();
        Promise.resolve().then(() => handler(call, calls)).then(resolve, reject).finally(() => {
          options.signal.removeEventListener("abort", abort);
        });
      });
    },
  };
  vm.runInNewContext(source, context, { filename: "app/static/app.js" });
  return {
    $: (id) => elements.get(id), window, calls, createdUrls, revokedUrls,
    pollTimers: () => [...timers.values()].filter((timer) => timer.delay === 3000),
    async runTimer(delay) {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, `Missing timer with delay ${delay}`);
      timers.delete(entry[0]);
      entry[1].fn();
      await settle();
    },
    fillClone() {
      elements.get("voice-name").value = "  我的声音  ";
      elements.get("audio-file").files = [new File(["ID3reference"], "sample.mp3", { type: "audio/mpeg" })];
    },
  };
}

test("empty list gives a clear prompt and blocks synthesis", async () => {
  const page = browser(() => json({ voices: [], warning: null }));
  await settle();
  assert.match(page.$("voice-status").textContent, /先.*克隆/);
  assert.equal(page.$("generate-button").disabled, true);
  assert.equal(page.$("voice-select").disabled, true);
  assert.equal(page.pollTimers().length, 0);
  await page.$("speech-form").emit("submit");
  assert.equal(page.calls.length, 1);
});

test("clone guards repeated submits, sends trimmed multipart input, and selects the new voice", async () => {
  const pending = deferred();
  let saved = false;
  const page = browser((call) => {
    if (call.method === "POST") return pending.promise;
    return json({ voices: saved ? [readyVoice] : [], warning: null });
  });
  await settle();
  page.fillClone();
  const submission = page.$("clone-form").emit("submit");
  await settle();
  assert.equal(page.$("clone-button").disabled, true);
  await page.$("clone-form").emit("submit");
  const posts = page.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.get("name"), "我的声音");
  assert.equal(posts[0].body.get("audio").name, "sample.mp3");
  saved = true;
  pending.resolve(json(readyVoice, 201));
  await submission;
  assert.equal(page.$("voice-select").value, readyVoice.id);
  assert.equal(page.$("generate-button").disabled, false);
  assert.equal(page.$("clone-button").disabled, false);
  assert.equal(page.$("voice-name").value, "");
  assert.equal(page.$("audio-file").files.length, 0);
});

test("clone failure restores controls and input, allowing a manual retry", async () => {
  let attempts = 0;
  const page = browser((call) => {
    if (call.method !== "POST") return json({ voices: attempts > 1 ? [readyVoice] : [], warning: null });
    attempts += 1;
    return attempts === 1 ? json({ detail: "额度不足" }, 402) : json(readyVoice, 201);
  });
  await settle();
  page.fillClone();
  await page.$("clone-form").emit("submit");
  assert.equal(page.$("clone-button").disabled, false);
  assert.equal(page.$("voice-name").value, "  我的声音  ");
  assert.equal(page.$("audio-file").files.length, 1);
  assert.equal(page.$("clone-status").textContent, "额度不足");
  await page.$("clone-form").emit("submit");
  assert.equal(attempts, 2);
  assert.equal(page.$("voice-select").value, readyVoice.id);
});

test("invalid clone fields and TTS text never send requests", async () => {
  const page = browser(() => json({ voices: [readyVoice], warning: null }));
  await settle();
  page.fillClone();
  for (const file of [
    { name: "sample.exe", size: 1 },
    { name: "sample.mp3", size: 0 },
    { name: "sample.mp3", size: 50 * 1024 * 1024 + 1 },
  ]) {
    page.$("audio-file").files = [file];
    await page.$("clone-form").emit("submit");
    assert.equal(page.$("clone-status").dataset.error, "true");
  }
  for (const text of ["   ", "a".repeat(5001)]) {
    page.$("speech-text").value = text;
    await page.$("speech-form").emit("submit");
    assert.equal(page.$("speech-status").dataset.error, "true");
  }
  assert.equal(page.calls.length, 1);
});

test("pending voices poll until ready and stop once the state is known", async () => {
  let reads = 0;
  const page = browser(() => {
    reads += 1;
    return json({ voices: [{ ...readyVoice, state: reads === 1 ? "training" : "trained" }], warning: null });
  });
  await settle();
  assert.equal(page.$("generate-button").disabled, true);
  assert.equal(page.pollTimers().length, 1);
  await page.runTimer(3000);
  assert.equal(reads, 2);
  assert.equal(page.$("generate-button").disabled, false);
  assert.equal(page.pollTimers().length, 0);
});

test("polling has a finite limit and manual refresh restarts it", async () => {
  const page = browser(() => json({ voices: [{ ...readyVoice, state: "created" }], warning: null }));
  await settle();
  for (let attempt = 0; attempt < 20; attempt += 1) await page.runTimer(3000);
  assert.equal(page.calls.length, 21);
  assert.equal(page.pollTimers().length, 0);
  assert.match(page.$("voice-status").textContent, /暂停自动刷新/);
  await page.$("refresh-button").emit("click");
  assert.equal(page.pollTimers().length, 1);
});

test("refresh warnings stop polling and a failed refresh retains the last known list", async () => {
  let reads = 0;
  const page = browser(() => {
    reads += 1;
    if (reads === 2) return json({ detail: "本地服务暂不可用" }, 503);
    return json({ voices: [readyVoice], warning: reads === 1 ? "状态查询失败" : null });
  });
  await settle();
  assert.equal(page.pollTimers().length, 0);
  assert.match(page.$("voice-status").textContent, /状态查询失败/);
  await page.$("refresh-button").emit("click");
  assert.equal(page.$("voice-select").value, readyVoice.id);
  assert.equal(page.$("generate-button").disabled, false);
  assert.match(page.$("voice-status").textContent, /本地服务暂不可用/);
  await page.$("refresh-button").emit("click");
  assert.equal(page.$("voice-status").textContent, "");
});

test("synthesis prevents duplicates, supports playback and download, keeps old audio on failure, and releases replaced URLs", async () => {
  const pending = deferred();
  let attempts = 0;
  const page = browser((call) => {
    if (call.url !== "/api/tts") return json({ voices: [readyVoice], warning: null });
    attempts += 1;
    if (attempts === 1) return pending.promise;
    if (attempts === 2) return json({ detail: "请求过于频繁" }, 429);
    return audio();
  });
  await settle();
  page.$("speech-text").value = "  你好，世界  ";
  const first = page.$("speech-form").emit("submit");
  await settle();
  assert.equal(page.$("generate-button").disabled, true);
  await page.$("speech-form").emit("submit");
  assert.equal(attempts, 1);
  const tts = page.calls.find((call) => call.url === "/api/tts");
  assert.deepEqual(JSON.parse(tts.body), { voice_id: readyVoice.id, text: "你好，世界" });
  pending.resolve(audio());
  await first;
  assert.equal(page.$("result").hidden, false);
  assert.equal(page.$("audio-player").src, "blob:test-1");
  assert.equal(page.$("download-link").href, "blob:test-1");
  assert.match(html, /download="speech\.mp3"/);
  await page.$("speech-form").emit("submit");
  assert.equal(page.$("generate-button").disabled, false);
  assert.equal(page.$("audio-player").src, "blob:test-1");
  assert.equal(page.$("speech-text").value, "  你好，世界  ");
  assert.match(page.$("speech-status").textContent, /请求过于频繁/);
  assert.deepEqual(page.revokedUrls, []);
  await page.$("speech-form").emit("submit");
  assert.equal(page.$("audio-player").src, "blob:test-2");
  assert.equal(page.$("download-link").href, "blob:test-2");
  assert.deepEqual(page.revokedUrls, ["blob:test-1"]);
});

test("page leave aborts requests, stops polling, clears audio, and cached-page restore reloads the list", async () => {
  let pendingVoice = false;
  const page = browser((call) => call.url === "/api/tts" ? audio() : json({
    voices: [readyVoice, ...(pendingVoice ? [{ id: "voice-2", name: "新声音", state: "training" }] : [])], warning: null,
  }));
  await settle();
  page.$("speech-text").value = "你好";
  await page.$("speech-form").emit("submit");
  pendingVoice = true;
  await page.$("refresh-button").emit("click");
  assert.equal(page.pollTimers().length, 1);
  await page.window.emit("pagehide");
  assert.equal(page.pollTimers().length, 0);
  assert.deepEqual(page.revokedUrls, ["blob:test-1"]);
  assert.equal(page.$("result").hidden, true);
  assert.equal(page.$("audio-player").src, "");
  assert.equal(page.$("download-link").href, "");
  const previous = page.calls.length;
  await page.window.emit("pageshow", { persisted: true });
  await settle();
  assert.equal(page.calls.length, previous + 1);
  assert.equal(page.pollTimers().length, 1);
});

test("timed-out clone restores controls and warns before retrying uncertain creation", async () => {
  const pending = deferred();
  const page = browser((call) => call.method === "POST" ? pending.promise : json({ voices: [], warning: null }));
  await settle();
  page.fillClone();
  const submission = page.$("clone-form").emit("submit");
  await settle();
  await page.runTimer(200000);
  await submission;
  assert.equal(page.$("clone-button").disabled, false);
  assert.match(page.$("clone-status").textContent, /创建结果可能未确认/);
  assert.match(page.$("clone-status").textContent, /避免重复克隆/);
  assert.equal(page.$("audio-file").files.length, 1);
});

test("leaving during clone aborts the request and stale completion cannot change the restored page", async () => {
  const pending = deferred();
  const page = browser((call) => call.method === "POST" ? pending.promise : json({ voices: [], warning: null }));
  await settle();
  page.fillClone();
  const submission = page.$("clone-form").emit("submit");
  await settle();
  const post = page.calls.find((call) => call.method === "POST");
  assert.equal(post.signal.aborted, false);
  await page.window.emit("pagehide");
  assert.equal(post.signal.aborted, true);
  await submission;
  await page.window.emit("pageshow", { persisted: true });
  await settle();
  assert.equal(page.$("clone-button").disabled, false);
  assert.match(page.$("clone-status").textContent, /创建结果未确认/);
  assert.equal(page.$("voice-name").value, "  我的声音  ");
  pending.resolve(json(readyVoice, 201));
  await settle();
  assert.equal(page.$("voice-select").value, "");
  assert.equal(page.$("generate-button").disabled, true);
});

test("a refresh interrupted by cloning cannot replace the newly cloned voice list", async () => {
  const staleList = deferred();
  let reads = 0;
  const page = browser((call) => {
    if (call.method === "POST") return json(readyVoice, 201);
    reads += 1;
    return reads === 1 ? staleList.promise : json({ voices: [readyVoice], warning: null });
  });
  await settle();
  page.fillClone();
  await page.$("clone-form").emit("submit");
  assert.equal(page.calls[0].signal.aborted, true);
  assert.equal(page.$("voice-select").value, readyVoice.id);
  staleList.resolve(json({ voices: [], warning: null }));
  await settle();
  assert.equal(page.$("voice-select").value, readyVoice.id);
  assert.equal(page.$("generate-button").disabled, false);
});

test("invalid audio responses preserve the previous playback and recover the generate button", async () => {
  let attempts = 0;
  const page = browser((call) => {
    if (call.url !== "/api/tts") return json({ voices: [readyVoice], warning: null });
    attempts += 1;
    if (attempts === 1) return audio();
    if (attempts === 2) return json({ detail: "unexpected successful JSON" });
    return new Response("", { headers: { "content-type": "audio/mpeg" } });
  });
  await settle();
  page.$("speech-text").value = "你好";
  await page.$("speech-form").emit("submit");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.$("speech-form").emit("submit");
    assert.equal(page.$("generate-button").disabled, false);
    assert.equal(page.$("speech-status").dataset.error, "true");
    assert.equal(page.$("audio-player").src, "blob:test-1");
    assert.equal(page.$("download-link").href, "blob:test-1");
  }
  assert.deepEqual(page.createdUrls, ["blob:test-1"]);
  assert.deepEqual(page.revokedUrls, []);
});
