const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const staticDir = path.join(__dirname, "..", "app", "static");
const source = fs.readFileSync(path.join(staticDir, "app.js"), "utf8");
const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf8");
const ready = { id: "voice-1", name: "我的声音", state: "trained" };
const pending = { id: "voice-2", name: "新声音", state: "training" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const list = (voices, warning = null) => json({ voices, warning });
const audio = () => new Response("ID3-audio", { headers: { "content-type": "audio/mpeg" } });
const settle = () => new Promise(setImmediate);

class Element {
  value = "";
  textContent = "";
  disabled = false;
  hidden = false;
  files = [];
  children = [];
  dataset = {};
  attributes = {};
  listeners = new Map();

  addEventListener(name, callback) {
    this.listeners.set(name, callback);
  }

  async emit(name) {
    return this.listeners.get(name)?.({ preventDefault() {} });
  }

  replaceChildren() {
    this.children = [];
    this.value = "";
  }

  append(child) {
    this.children.push(child);
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  removeAttribute(name) {
    delete this.attributes[name];
    delete this[name];
  }

  pause() {}
  load() {}
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function boot(initialVoices = [], warning = null) {
  const elements = new Map();
  for (const match of html.matchAll(/id="([^"]+)"/g)) elements.set(match[1], new Element());
  const el = (id) => {
    assert.ok(elements.has(id), "Element exists in real HTML: " + id);
    return elements.get(id);
  };
  el("result").hidden = true;
  el("clone-form").reset = () => {
    el("voice-name").value = "";
    el("audio-file").files = [];
  };
  const timers = new Map();
  let timerId = 0;
  let objectId = 0;
  const revoked = [];
  const requests = [];
  const responses = [list(initialVoices, warning)];
  const windowListeners = new Map();
  const window = { addEventListener: (name, callback) => windowListeners.set(name, callback), confirm: () => true };
  const context = {
    document: { getElementById: el, createElement: () => new Element() },
    window,
    AbortController,
    FormData: class {
      values = new Map();
      append(name, value) { this.values.set(name, value); }
      get(name) { return this.values.get(name); }
    },
    URL: {
      createObjectURL: () => "blob:" + (++objectId),
      revokeObjectURL: (url) => revoked.push(url),
    },
    setTimeout: (callback, delay) => {
      const id = ++timerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    fetch: async (url, options) => {
      requests.push({ url, options });
      assert.ok(responses.length, "Unexpected request: " + url);
      const response = responses.shift();
      if (typeof response === "function") return response(url, options);
      return response;
    },
  };
  vm.runInNewContext(source, context, { filename: "app.js" });
  await settle();
  return {
    el, timers, revoked, requests, window,
    enqueue: (...values) => responses.push(...values),
    async fireTimer(delay) {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, "Expected timer with delay " + delay);
      timers.delete(entry[0]);
      entry[1].callback();
      await settle();
    },
    async windowEvent(name, values = {}) {
      windowListeners.get(name)?.(values);
      await settle();
    },
  };
}

function fillClone(harness) {
  harness.el("voice-name").value = " 新声音 ";
  harness.el("audio-file").files = [{ name: "sample.MP3", size: 1024 }];
}

test("empty list disables synthesis and offers cloning", async () => {
  const h = await boot();
  assert.equal(h.el("voice-select").disabled, true);
  assert.equal(h.el("generate-button").disabled, true);
  assert.match(h.el("voice-status").textContent, /先.*克隆/);
  assert.equal(h.timers.size, 0);
});

test("ready voices are rendered as text and selected", async () => {
  const h = await boot([{ ...ready, name: '<img src=x onerror="alert(1)">' }]);
  assert.equal(h.el("voice-select").value, ready.id);
  assert.equal(h.el("generate-button").disabled, false);
  assert.match(h.el("voice-select").children[0].textContent, /<img/);
  assert.equal(h.el("voice-select").children[0].innerHTML, undefined);
});

test("invalid clone input never sends POST", async () => {
  const h = await boot();
  await h.el("clone-form").emit("submit");
  assert.match(h.el("clone-status").textContent, /名称/);
  fillClone(h);
  h.el("audio-file").files[0].size = 50 * 1024 * 1024 + 1;
  await h.el("clone-form").emit("submit");
  assert.match(h.el("clone-status").textContent, /50 MiB/);
  h.el("audio-file").files = [{ name: "bad.txt", size: 1 }];
  await h.el("clone-form").emit("submit");
  assert.match(h.el("clone-status").textContent, /WAV/);
  assert.equal(h.requests.length, 1);
});

test("clone saves once, selects new voice, and enables it when ready", async () => {
  const h = await boot([ready]);
  fillClone(h);
  h.enqueue(json(pending, 201), list([ready, pending]));
  await h.el("clone-form").emit("submit");
  assert.equal(h.requests[1].options.method, "POST");
  assert.deepEqual([...h.requests[1].options.body.values.keys()], ["name", "audio"]);
  assert.equal(h.requests[1].options.body.get("name"), "新声音");
  assert.equal(h.requests[1].options.body.get("audio").name, "sample.MP3");
  assert.equal(h.el("voice-select").value, pending.id);
  assert.equal(h.el("generate-button").disabled, true);
  assert.equal(h.el("voice-name").value, "");
  h.enqueue(list([ready, { ...pending, state: "trained" }]));
  await h.fireTimer(3000);
  assert.equal(h.el("voice-select").value, pending.id);
  assert.equal(h.el("generate-button").disabled, false);
  assert.equal(h.timers.size, 0);
});

test("clone errors preserve fields and never retry POST", async () => {
  const h = await boot();
  fillClone(h);
  h.enqueue(json({ detail: "密钥无效" }, 401));
  await h.el("clone-form").emit("submit");
  assert.match(h.el("clone-status").textContent, /密钥无效/);
  assert.equal(h.el("voice-name").value, " 新声音 ");
  assert.equal(h.el("audio-file").files.length, 1);
  assert.equal(h.el("clone-button").disabled, false);
  assert.equal(h.requests.length, 2);
});

test("failed clone state retains inputs for correction", async () => {
  const h = await boot();
  fillClone(h);
  const failed = { ...pending, state: "failed" };
  h.enqueue(json(failed, 201), list([failed]));
  await h.el("clone-form").emit("submit");
  assert.equal(h.el("voice-name").value, " 新声音 ");
  assert.equal(h.el("audio-file").files.length, 1);
  assert.match(h.el("clone-status").textContent, /克隆失败/);
  assert.equal(h.el("generate-button").disabled, true);
  assert.equal(h.timers.size, 0);
});

test("busy clone prevents duplicate submission", async () => {
  const h = await boot();
  const response = deferred();
  fillClone(h);
  h.enqueue(response.promise, list([ready]));
  const submission = h.el("clone-form").emit("submit");
  assert.equal(h.el("clone-button").disabled, true);
  await h.el("clone-form").emit("submit");
  assert.equal(h.requests.length, 2);
  response.resolve(json(ready, 201));
  await submission;
  assert.equal(h.el("clone-button").disabled, false);
});

test("late list result cannot overwrite clone selection", async () => {
  const h = await boot([ready]);
  const oldList = deferred();
  h.enqueue(oldList.promise);
  const refresh = h.el("refresh-button").emit("click");
  fillClone(h);
  const newVoice = { ...pending, state: "trained" };
  h.enqueue(json(newVoice, 201), list([ready, newVoice]));
  await h.el("clone-form").emit("submit");
  oldList.resolve(list([ready]));
  await refresh;
  assert.equal(h.el("voice-select").value, newVoice.id);
  assert.equal(h.el("voice-select").children.length, 2);
});

test("list errors preserve existing voice selection and allow manual retry", async () => {
  const h = await boot([ready]);
  h.enqueue(json({ detail: "声音查询暂时失败" }, 502));
  await h.el("refresh-button").emit("click");
  assert.equal(h.el("voice-select").value, ready.id);
  assert.equal(h.el("generate-button").disabled, false);
  assert.equal(h.el("refresh-button").disabled, false);
  assert.match(h.el("voice-status").textContent, /声音查询暂时失败/);
  assert.equal(h.timers.size, 0);
});

test("TTS sends selected voice and trimmed text; failure keeps latest audio", async () => {
  const h = await boot([ready]);
  h.el("speech-text").value = " 你好 ";
  h.enqueue(audio());
  await h.el("speech-form").emit("submit");
  assert.deepEqual(JSON.parse(h.requests[1].options.body), { voice_id: ready.id, text: "你好" });
  assert.equal(h.el("audio-player").src, "blob:1");
  assert.equal(h.el("download-link").href, "blob:1");
  assert.equal(h.el("result").hidden, false);
  h.enqueue(json({ detail: "额度不足" }, 402));
  await h.el("speech-form").emit("submit");
  assert.match(h.el("speech-status").textContent, /额度不足/);
  assert.equal(h.el("audio-player").src, "blob:1");
  assert.equal(h.revoked.length, 0);
  h.enqueue(audio());
  await h.el("speech-form").emit("submit");
  assert.equal(h.el("audio-player").src, "blob:2");
  assert.deepEqual(h.revoked, ["blob:1"]);
  await h.windowEvent("pagehide");
  assert.deepEqual(h.revoked, ["blob:1", "blob:2"]);
  assert.equal(h.el("result").hidden, true);
});

test("TTS validates text and prevents duplicate generation", async () => {
  const h = await boot([ready]);
  await h.el("speech-form").emit("submit");
  assert.equal(h.requests.length, 1);
  h.el("speech-text").value = "x".repeat(5001);
  await h.el("speech-form").emit("submit");
  assert.equal(h.requests.length, 1);
  h.el("speech-text").value = "hello";
  const response = deferred();
  h.enqueue(response.promise);
  const generation = h.el("speech-form").emit("submit");
  assert.equal(h.el("generate-button").disabled, true);
  await h.el("speech-form").emit("submit");
  assert.equal(h.requests.length, 2);
  response.resolve(audio());
  await generation;
  assert.equal(h.el("generate-button").disabled, false);
});

test("polling stops on warning and manual refresh restarts it", async () => {
  const h = await boot([pending], "网络暂不可用");
  assert.match(h.el("voice-status").textContent, /网络暂不可用/);
  assert.equal(h.timers.size, 0);
  h.enqueue(list([pending]));
  await h.el("refresh-button").emit("click");
  assert.equal([...h.timers.values()].filter((timer) => timer.delay === 3000).length, 1);
});

test("polling is bounded to twenty refreshes", async () => {
  const h = await boot([pending]);
  for (let i = 0; i < 20; i++) {
    h.enqueue(list([pending]));
    await h.fireTimer(3000);
  }
  assert.equal(h.requests.length, 21);
  assert.equal(h.timers.size, 0);
  assert.match(h.el("voice-status").textContent, /暂停自动刷新/);
});

test("leaving page aborts requests and ignores late TTS result", async () => {
  const h = await boot([ready]);
  h.el("speech-text").value = "hello";
  const response = deferred();
  h.enqueue(response.promise);
  const generation = h.el("speech-form").emit("submit");
  await h.windowEvent("pagehide");
  assert.equal(h.requests[1].options.signal.aborted, true);
  response.resolve(audio());
  await generation;
  assert.equal(h.el("result").hidden, true);
  assert.equal(h.el("audio-player").src, undefined);
  assert.equal(h.timers.size, 0);
});

test("returning from browser cache restores controls and still ignores old completion", async () => {
  const h = await boot([ready]);
  h.el("speech-text").value = "hello";
  const oldResponse = deferred();
  h.enqueue(oldResponse.promise);
  const generation = h.el("speech-form").emit("submit");
  await h.windowEvent("pagehide");
  h.enqueue(list([ready]));
  await h.windowEvent("pageshow", { persisted: true });
  assert.equal(h.el("generate-button").disabled, false);
  oldResponse.resolve(audio());
  await generation;
  assert.equal(h.el("result").hidden, true);
  assert.equal(h.el("audio-player").src, undefined);
});

test("network errors are Chinese and uncertain clone warns against duplication", async () => {
  const h = await boot();
  fillClone(h);
  h.enqueue(() => { throw new TypeError("fetch failed"); });
  await h.el("clone-form").emit("submit");
  assert.match(h.el("clone-status").textContent, /无法连接本地服务/);
  assert.match(h.el("clone-status").textContent, /避免重复克隆/);
  assert.equal(h.requests.length, 2);
});

test("clone timeout aborts once, preserves input, and warns about uncertainty", async () => {
  const h = await boot();
  fillClone(h);
  h.enqueue((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    });
  }));
  const submission = h.el("clone-form").emit("submit");
  await h.fireTimer(200000);
  await submission;
  assert.equal(h.requests[1].options.signal.aborted, true);
  assert.match(h.el("clone-status").textContent, /请求超时/);
  assert.match(h.el("clone-status").textContent, /避免重复克隆/);
  assert.equal(h.el("voice-name").value, " 新声音 ");
  assert.equal(h.el("clone-button").disabled, false);
  assert.equal(h.requests.length, 2);
});

test("non-JSON errors are readable and do not replace audio", async () => {
  const h = await boot([ready]);
  h.el("speech-text").value = "hello";
  h.enqueue(new Response("<html>error</html>", { status: 500 }));
  await h.el("speech-form").emit("submit");
  assert.match(h.el("speech-status").textContent, /无法读取/);
  assert.equal(h.el("result").hidden, true);
  assert.equal(h.el("generate-button").disabled, false);
});

test("delete succeeds on 204 and stops pending polling", async () => {
  const h = await boot([{ ...pending }]);
  assert.equal(h.el("voice-select").disabled, false);
  assert.equal(h.el("delete-button").disabled, false);
  h.enqueue(new Response(null, { status: 204 }));
  await h.el("delete-button").emit("click");
  assert.equal(h.requests[1].options.method, "DELETE");
  assert.match(h.el("voice-status").textContent, /本地记录已删除/);
  assert.equal(h.el("voice-select").children.length, 1);
  assert.equal(h.el("voice-select").value, "");
  assert.equal(h.el("voice-select").disabled, true);
  assert.equal(h.el("delete-button").disabled, true);
  assert.equal(h.timers.size, 0);
});

test("cancelled delete keeps the voice and its polling timer", async () => {
  const h = await boot([pending]);
  h.window.confirm = () => false;
  await h.el("delete-button").emit("click");
  assert.equal(h.requests.length, 1);
  assert.equal(h.el("voice-select").value, pending.id);
  assert.equal([...h.timers.values()].some((timer) => timer.delay === 3000), true);
});

test("failed and pending voices stay selectable for deletion, not synthesis", async () => {
  const failed = { ...ready, id: "voice-3", name: "失败声音", state: "failed" };
  const h = await boot([ready, failed]);
  const option = h.el("voice-select").children.find((item) => item.value === failed.id);
  assert.equal(option.disabled, false);
  h.el("voice-select").value = failed.id;
  await h.el("voice-select").emit("change");
  assert.equal(h.el("delete-button").disabled, false);
  assert.equal(h.el("generate-button").disabled, true);
});

test("delete errors keep the record and re-enable actions", async () => {
  const h = await boot([ready]);
  h.enqueue(json({ detail: "找不到这个声音。" }, 404));
  await h.el("delete-button").emit("click");
  assert.match(h.el("voice-status").textContent, /找不到这个声音/);
  assert.equal(h.el("voice-select").value, ready.id);
  assert.equal(h.el("delete-button").disabled, false);
});
