(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const cloneForm = $("clone-form");
  const nameInput = $("voice-name");
  const fileInput = $("audio-file");
  const cloneButton = $("clone-button");
  const cloneStatus = $("clone-status");
  const voiceSelect = $("voice-select");
  const refreshButton = $("refresh-button");
  const deleteButton = $("delete-button");
  const voiceStatus = $("voice-status");
  const speechForm = $("speech-form");
  const textInput = $("speech-text");
  const generateButton = $("generate-button");
  const speechStatus = $("speech-status");
  const result = $("result");
  const player = $("audio-player");
  const download = $("download-link");
  const states = { created: "准备中", training: "准备中", trained: "可用", failed: "克隆失败" };
  const controllers = new Set();
  let voices = [];
  let preferredVoiceId = null;
  let cloneBusy = false;
  let speechBusy = false;
  let listBusy = false;
  let active = true;
  let pageVersion = 0;
  let listVersion = 0;
  let listController = null;
  let pollTimer = null;
  let pollAttempts = 0;
  let audioUrl = null;

  function status(element, message, error = false) {
    element.textContent = message;
    element.dataset.error = String(error);
  }

  function current(version) {
    return active && version === pageVersion;
  }

  function updateButtons() {
    cloneButton.disabled = cloneBusy;
    cloneButton.textContent = cloneBusy ? "正在克隆…" : "克隆声音";
    cloneForm.setAttribute("aria-busy", String(cloneBusy));
    refreshButton.disabled = listBusy || cloneBusy;
    const selected = voices.find((voice) => voice.id === voiceSelect.value);
    voiceSelect.disabled = !voices.length;
    deleteButton.disabled = listBusy || cloneBusy || speechBusy || !selected;
    generateButton.disabled = speechBusy || !selected || selected.state !== "trained";
    generateButton.textContent = speechBusy ? "正在生成…" : "生成语音";
    speechForm.setAttribute("aria-busy", String(speechBusy));
  }

  function renderVoices() {
    const previous = voiceSelect.value;
    voiceSelect.replaceChildren();
    if (!voices.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "暂无声音，请先克隆";
      voiceSelect.append(option);
      voiceSelect.value = "";
    } else {
      for (const voice of voices) {
        const option = document.createElement("option");
        option.value = voice.id;
        option.textContent = voice.name + "（" + states[voice.state] + "）";
        voiceSelect.append(option);
      }
      const preferred = voices.find((voice) => voice.id === preferredVoiceId);
      const existing = voices.find((voice) => voice.id === previous);
      const selected = preferred || existing || voices.find((voice) => voice.state === "trained") || voices[0];
      voiceSelect.value = selected.id;
      if (preferred?.state === "trained" || preferred?.state === "failed") preferredVoiceId = null;
    }
    updateButtons();
  }

  function stopPolling() {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
  }

  async function request(url, options = {}, { audio = false, timeout = 30000, controller = new AbortController() } = {}) {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    controllers.add(controller);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (audio && response.ok) {
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().startsWith("audio/")) throw new Error("服务没有返回音频，请检查后端运行状态。");
        const blob = await response.blob();
        if (!blob.size) throw new Error("服务返回的音频为空，请稍后重试。");
        return blob;
      }
      if (response.status === 204) return null;
      let data;
      try {
        data = await response.json();
      } catch (error) {
        if (error.name === "AbortError") throw error;
        throw new Error("服务返回了无法读取的结果，请检查后端运行状态。");
      }
      if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "操作失败，请稍后重试。");
      return data;
    } catch (error) {
      if (timedOut) throw new Error("请求超时，请检查服务是否正常运行。");
      if (error.name === "TypeError") throw new Error("无法连接本地服务，请确认后端已启动后重试。");
      throw error;
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
    }
  }

  function validVoice(voice) {
    return voice && typeof voice.id === "string" && voice.id.length > 0 &&
      typeof voice.name === "string" && Object.hasOwn(states, voice.state);
  }

  async function loadVoices({ restart = false, preferredId = null } = {}) {
    if (!active || cloneBusy) return;
    stopPolling();
    if (restart) pollAttempts = 0;
    if (preferredId) preferredVoiceId = preferredId;
    if (listController) listController.abort();
    const controller = new AbortController();
    listController = controller;
    const version = ++listVersion;
    listBusy = true;
    updateButtons();
    let shouldPoll = false;
    try {
      const data = await request("/api/voices", {}, { controller });
      if (!active || version !== listVersion) return;
      if (!data || !Array.isArray(data.voices) || !data.voices.every(validVoice)) {
        throw new Error("声音列表格式异常，请检查后端运行状态。");
      }
      voices = data.voices;
      renderVoices();
      const pending = voices.some((voice) => voice.state === "created" || voice.state === "training");
      if (data.warning) {
        status(voiceStatus, String(data.warning) + " 请稍后点击“刷新声音”。", true);
      } else if (pending && pollAttempts >= 20) {
        status(voiceStatus, "声音仍在准备中，已暂停自动刷新，请稍后点击“刷新声音”。");
      } else if (pending) {
        status(voiceStatus, "有声音正在准备，将自动更新状态。");
        shouldPoll = true;
      } else if (!voices.some((voice) => voice.state === "trained")) {
        status(voiceStatus, voices.length ? "暂无可用声音，请重新克隆声音。" : "请先在上方克隆一个声音。");
      } else {
        status(voiceStatus, "");
      }
    } catch (error) {
      if (active && version === listVersion && error.name !== "AbortError") {
        status(voiceStatus, error.message + " 可点击“刷新声音”重试。", true);
      }
    } finally {
      if (active && version === listVersion) {
        listBusy = false;
        listController = null;
        updateButtons();
        if (shouldPoll) {
          pollTimer = setTimeout(() => {
            pollTimer = null;
            pollAttempts += 1;
            void loadVoices();
          }, 3000);
        }
      }
    }
  }

  cloneForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!active || cloneBusy) return;
    const name = nameInput.value.trim();
    const file = fileInput.files[0];
    if (!name || name.length > 100) return status(cloneStatus, "请输入 1–100 字符的声音名称。", true);
    if (!file || !/\.(wav|mp3|m4a|opus)$/i.test(file.name)) return status(cloneStatus, "请选择 WAV、MP3、M4A 或 Opus 音频文件。", true);
    if (!file.size) return status(cloneStatus, "音频文件不能为空。", true);
    if (file.size > 50 * 1024 * 1024) return status(cloneStatus, "音频文件不能超过 50 MiB。", true);

    const version = pageVersion;
    let created = null;
    cloneBusy = true;
    stopPolling();
    listVersion += 1;
    if (listController) listController.abort();
    listController = null;
    listBusy = false;
    updateButtons();
    status(cloneStatus, "正在上传并克隆声音，请稍候…");
    try {
      const data = new FormData();
      data.append("name", name);
      data.append("audio", file);
      created = await request("/api/voices", { method: "POST", body: data }, { timeout: 200000 });
      if (!current(version)) return;
      if (!validVoice(created)) throw new Error("无法确认声音创建结果，请先到 Fish Audio 检查，避免重复克隆。");
      voices = [...voices.filter((voice) => voice.id !== created.id), created];
      preferredVoiceId = created.id;
      renderVoices();
      if (created.state !== "failed") cloneForm.reset();
      status(cloneStatus, created.state === "trained" ? "克隆完成，已选中新声音。" : created.state === "failed" ? "声音克隆失败，请检查参考音频。" : "声音已保存，正在准备使用。", created.state === "failed");
    } catch (error) {
      created = null;
      if (current(version)) {
        const uncertain = error.name === "AbortError" || /连接本地服务|请求超时|无法读取/.test(error.message);
        status(cloneStatus, uncertain ? error.message + " 创建结果可能未确认，请先到 Fish Audio 检查，避免重复克隆。" : error.message, true);
      }
    } finally {
      if (current(version)) {
        cloneBusy = false;
        updateButtons();
      }
    }
    if (created && current(version)) await loadVoices({ restart: true, preferredId: created.id });
  });

  speechForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!active || speechBusy) return;
    const voice = voices.find((item) => item.id === voiceSelect.value);
    const text = textInput.value.trim();
    if (!voice || voice.state !== "trained") return status(speechStatus, "请先选择一个可用声音。", true);
    if (!text || text.length > 5000) return status(speechStatus, "请输入 1–5,000 字符的朗读文本。", true);
    const version = pageVersion;
    speechBusy = true;
    updateButtons();
    status(speechStatus, "正在生成语音，请稍候…");
    try {
      const audio = await request("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: voice.id, text }),
      }, { audio: true, timeout: 200000 });
      if (!current(version)) return;
      const newUrl = URL.createObjectURL(audio);
      const oldUrl = audioUrl;
      audioUrl = newUrl;
      player.pause();
      player.src = newUrl;
      download.href = newUrl;
      result.hidden = false;
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      status(speechStatus, "生成完成，可以试听或下载 MP3。");
    } catch (error) {
      if (current(version)) status(speechStatus, error.message, true);
    } finally {
      if (current(version)) {
        speechBusy = false;
        updateButtons();
      }
    }
  });

  refreshButton.addEventListener("click", () => loadVoices({ restart: true }));

  deleteButton.addEventListener("click", async () => {
    if (!active || listBusy || cloneBusy || speechBusy) return;
    const voiceId = voiceSelect.value;
    const voice = voices.find((v) => v.id === voiceId);
    if (!voice) return;
    if (!window.confirm("删除本地记录不会删除 Fish Audio 上的私有声音，删除后需要重新克隆才能恢复。确定删除吗？")) return;
    stopPolling();
    const version = pageVersion;
    listBusy = true;
    listVersion += 1;
    if (listController) listController.abort();
    listController = null;
    updateButtons();
    status(voiceStatus, "正在删除声音…");
    try {
      await request(`/api/voices/${encodeURIComponent(voiceId)}`, { method: "DELETE" });
      if (!current(version)) return;
      voices = voices.filter((v) => v.id !== voiceId);
      if (preferredVoiceId === voiceId) preferredVoiceId = null;
      renderVoices();
      status(voiceStatus, "本地记录已删除；Fish Audio 上的私有声音未删除。");
    } catch (error) {
      if (current(version)) status(voiceStatus, error.message, true);
    } finally {
      if (current(version)) {
        listBusy = false;
        updateButtons();
      }
    }
  });

  voiceSelect.addEventListener("change", () => {
    preferredVoiceId = null;
    updateButtons();
  });

  window.addEventListener("pagehide", () => {
    active = false;
    pageVersion += 1;
    listVersion += 1;
    stopPolling();
    for (const controller of controllers) controller.abort();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
    player.pause();
    player.removeAttribute("src");
    player.load();
    download.removeAttribute("href");
    result.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    active = true;
    if (cloneBusy) status(cloneStatus, "已离开过页面，声音创建结果未确认，请先检查 Fish Audio，避免重复克隆。", true);
    if (speechBusy) status(speechStatus, "上次生成已中断，可以重新生成。");
    cloneBusy = false;
    speechBusy = false;
    listBusy = false;
    updateButtons();
    void loadVoices({ restart: true });
  });

  updateButtons();
  void loadVoices({ restart: true });
})();
