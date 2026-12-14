// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoiceStudio } from "./voice-studio";
import * as audioDuration from "@voice-clone/shared/audio-duration";
import { CLOUD_UPLOAD_POLICY, LOCAL_UPLOAD_POLICY } from "@voice-clone/shared/upload-policy";

interface FetchCall {
  url: string;
  method: string;
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function mockResponse({
  status = 200,
  body,
  contentType = "application/json",
  blobBody = "ID3-audio",
}: {
  status?: number;
  body?: unknown;
  contentType?: string;
  blobBody?: string;
}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type" ? contentType : null,
    },
    json: async () => {
      if (body === undefined) throw new SyntaxError("empty body");
      return body;
    },
    blob: async () => new Blob([blobBody], { type: contentType }),
  } as unknown as Response;
}

describe("VoiceStudio", () => {
  let calls: FetchCall[];
  let fetchHandler: (url: string, init?: RequestInit) => Promise<Response>;

  beforeEach(() => {
    calls = [];
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }

    fetchHandler = async (url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (url === "/api/voices" && method === "GET") {
        return mockResponse({
          body: {
            voices: [{ id: "voice-1", name: "测试声音", state: "trained" }],
            warning: null,
          },
        });
      }
      if (url === "/api/voices/voice-1" && method === "DELETE") {
        return mockResponse({ status: 204 });
      }
      return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
    };
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, method: (init?.method ?? "GET").toUpperCase() });
      return fetchHandler(input, init);
    }));
    let objectUrl = 0;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => `blob:${++objectUrl}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test.each([LOCAL_UPLOAD_POLICY, CLOUD_UPLOAD_POLICY])("按 $sizeLabel 策略限制文件并展示大小单位", async (uploadPolicy) => {
    const probe = vi.spyOn(audioDuration, "readAudioFileDuration").mockResolvedValue(30);
    render(<VoiceStudio uploadPolicy={uploadPolicy} />);
    await screen.findByRole("heading", { name: "测试声音" });
    expect(screen.getByText(`文件不超过 ${uploadPolicy.sizeLabel}`)).toBeTruthy();
    const accepted = new File(["audio"], "boundary.wav", { type: "audio/wav" });
    Object.defineProperty(accepted, "size", { value: uploadPolicy.maxAudioBytes });
    await act(async () => {
      fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [accepted] } });
    });
    expect(screen.getByText("boundary.wav")).toBeTruthy();
    expect(probe).toHaveBeenCalledOnce();
    expect(screen.getByText(uploadPolicy.cloud ? "50.00 MB · 30 秒 · 点击更换" : "50.00 MiB · 30 秒 · 点击更换")).toBeTruthy();
    const oversized = new File(["audio"], "oversized.wav", { type: "audio/wav" });
    Object.defineProperty(oversized, "size", { value: uploadPolicy.maxAudioBytes + 1 });
    await act(async () => {
      fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [oversized] } });
    });
    expect(screen.getByText(`音频文件不能超过 ${uploadPolicy.sizeLabel}。`)).toBeTruthy();
    expect(probe).toHaveBeenCalledOnce();
    expect(screen.queryByText("oversized.wav")).toBeNull();
    expect(calls.filter(call => call.method === "POST")).toHaveLength(0);
  });

  test("云端显示共享与服务端配置说明并提示共享删除结果", async () => {
    render(<VoiceStudio uploadPolicy={CLOUD_UPLOAD_POLICY} />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "测试声音" });
    expect(screen.getByText(/本站访客共用声音库与账户额度/)).toBeTruthy();
    expect(screen.getByText(/公开模式下无需登录/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "删除模型 测试声音" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("所有访客共用的云端声音记录和 Fish Audio 上的私有声音");
    expect(dialog.textContent).toContain("所有访客都将无法再使用，无法恢复");
    expect(dialog.textContent).not.toContain("本地记录");
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await screen.findByText("模型已删除（共享声音库与 Fish Audio）。");
  });

  test("云端连接失败不提示启动本机服务", async () => {
    fetchHandler = async () => { throw new TypeError("network unavailable"); };
    render(<VoiceStudio uploadPolicy={CLOUD_UPLOAD_POLICY} />);
    await screen.findByText("无法连接云端服务，请检查网络或访问权限后重试。 可点击「刷新声音」重试。");
    expect(screen.queryByText(/无法连接本地服务/)).toBeNull();
  });

  it("渲染工作台标签并加载声音列表", async () => {
    render(<VoiceStudio />);
    const user = userEvent.setup();

    expect(screen.getByRole("heading", { level: 1, name: "克隆私有声音" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "克隆声音" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "文本转语音" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "声音库" })).toBeNull();
    expect(screen.getByRole("heading", { name: "准备参考音频" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "最近的声音" })).toBeNull();
    expect(screen.getByRole("heading", { name: /我的模型/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "测试声音" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "文本转语音" }));
    expect((await screen.findByRole("combobox", { name: "选择声音" })).textContent).toContain("测试声音");
    expect(screen.getByRole("button", { name: "生成语音" })).toBeTruthy();
    expect(calls).toContainEqual({ url: "/api/voices", method: "GET" });
  });

  it("服务端初始声音直接渲染且刷新按钮保持可点", async () => {
    fetchHandler = () => new Promise<Response>(() => {});
    render(<VoiceStudio initialVoices={[{ id: "seed", name: "首屏声音", state: "trained" }]} />);

    expect(screen.getByRole("heading", { level: 3, name: "首屏声音" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "刷新声音" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "文本转语音" }));
    expect(((await screen.findByLabelText("选择声音")) as HTMLSelectElement).value).toBe("seed");
  });

  it("声音库位于克隆模块下方，导航仅定位且保留表单", async () => {
    render(<VoiceStudio />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "测试声音" });
    const input = screen.getByLabelText("声音名称");
    const form = input.closest("form");
    const library = document.querySelector(".library-section");
    expect(form).toBeTruthy();
    expect(library).toBeTruthy();
    expect(Boolean(form!.compareDocumentPosition(library!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    await user.type(input, "保留的名称");
    await user.click(screen.getByRole("button", { name: "查看声音库" }));
    expect(scroll.mock.contexts.at(-1)).toBe(library);
    expect(screen.getByLabelText("声音名称")).toBe(input);
    expect((input as HTMLInputElement).value).toBe("保留的名称");
    await user.click(screen.getByRole("button", { name: "查看声音库" }));
    expect(scroll.mock.contexts.at(-1)).toBe(library);
    expect(screen.getByRole("button", { name: "克隆声音" }).getAttribute("aria-current")).toBe("page");
    expect(calls.filter(call => call.method === "GET")).toHaveLength(1);
  });

  it("确认删除后发送 DELETE，正确处理 204 并从列表移除", async () => {
    const user = userEvent.setup();
    render(<VoiceStudio />);

    await screen.findByRole("heading", { name: "测试声音" });
    await user.click(screen.getByRole("button", { name: "查看声音库" }));
    const deleteButton = screen.getByRole("button", { name: "删除模型 测试声音" });

    await user.click(deleteButton);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("同时删除本地记录和 Fish Audio 上的私有声音");

    await user.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(calls.filter((call) => call.method === "DELETE")).toEqual([
        { url: "/api/voices/voice-1", method: "DELETE" },
      ]);
    });

    await waitFor(() => {
      expect(screen.queryByText("测试声音")).toBeNull();
    });
    expect(screen.getAllByText("模型已删除（本地与 Fish Audio）。")[0]).toBeTruthy();
    expect(screen.queryByRole("button", { name: "删除模型 测试声音" })).toBeNull();
  });

test("克隆成功后刷新列表并清空表单", async () => {
  const created = { id: "voice-new", name: "新声音", state: "trained" };
  let stored: typeof created[] = [];
  fetchHandler = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/voices" && method === "GET") {
      return mockResponse({
        body: { voices: stored, warning: null },
      });
    }
    if (url === "/api/voices" && method === "POST") {
      stored = [created];
      return mockResponse({ status: 201, body: created });
    }
    return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
  };

  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("声音名称"), "新声音");
  await user.upload(
    screen.getByLabelText("音频文件"),
    new File(["audio"], "sample.mp3", { type: "audio/mpeg" }),
  );
  await user.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));

  await waitFor(() => {
    expect(calls).toContainEqual({ url: "/api/voices", method: "POST" });
  });
  expect(await screen.findByText("创建成功")).toBeTruthy();
  expect(screen.getByText("模型训练完成！")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "新声音" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "创建第一个模型" })).toBeNull();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("");
});

test("提交创建后在我的模型中显示创建进度", async () => {
  const created = { id: "voice-progress", name: "进度模型", state: "trained" };
  let stored: typeof created[] = [];
  let resolvePost: ((response: Response) => void) | null = null;
  fetchHandler = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/voices" && method === "GET") {
      return mockResponse({ body: { voices: stored, warning: null } });
    }
    if (url === "/api/voices" && method === "POST") {
      return new Promise<Response>((resolve) => {
        resolvePost = (response) => {
          stored = [created];
          resolve(response);
        };
      });
    }
    return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
  };

  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("声音名称"), "进度模型");
  await user.upload(
    screen.getByLabelText("音频文件"),
    new File(["audio"], "sample.mp3", { type: "audio/mpeg" }),
  );
  await user.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));

  expect(await screen.findByText("正在创建模型…")).toBeTruthy();
  expect(screen.getByText("模型创建进度")).toBeTruthy();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).disabled).toBe(true);

  await act(async () => {
    resolvePost?.(mockResponse({ status: 201, body: created }));
  });
  expect(await screen.findByText("创建成功")).toBeTruthy();
});

test("创建失败后可在进度中重试", async () => {
  const created = { id: "voice-retry", name: "重试模型", state: "trained" };
  let posts = 0;
  let stored: typeof created[] = [];
  fetchHandler = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/voices" && method === "GET") {
      return mockResponse({ body: { voices: stored, warning: null } });
    }
    if (url === "/api/voices" && method === "POST") {
      posts += 1;
      if (posts === 1) {
        return mockResponse({ status: 429, body: { detail: "上游明确拒绝" } });
      }
      stored = [created];
      return mockResponse({ status: 201, body: created });
    }
    return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
  };

  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("声音名称"), "重试模型");
  await user.upload(
    screen.getByLabelText("音频文件"),
    new File(["audio"], "sample.mp3", { type: "audio/mpeg" }),
  );
  await user.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));

  expect(await screen.findByText("创建失败")).toBeTruthy();
  expect(screen.getByText("上游明确拒绝")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "重试创建" }));

  expect(await screen.findByText("创建成功")).toBeTruthy();
  expect(posts).toBe(2);
});

test("输入数据库中已存在的模型名称时提醒修改", async () => {
  render(<VoiceStudio />);
  const user = userEvent.setup();

  await screen.findByRole("heading", { name: "测试声音" });
  await user.type(screen.getByLabelText("声音名称"), "测试声音");

  expect(await screen.findByText("已存在同名模型，请修改模型名称。")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));
  await waitFor(() => {
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

test("生成语音后创建 Blob URL 并设置下载链接", async () => {
  fetchHandler = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/voices" && method === "GET") {
      return mockResponse({
        body: {
          voices: [{ id: "voice-1", name: "测试声音", state: "trained" }],
          warning: null,
        },
      });
    }
    if (url === "/api/tts" && method === "POST") {
      return mockResponse({ contentType: "audio/mpeg", blobBody: "ID3-audio" });
    }
    return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
  };

  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "文本转语音" }));
  await screen.findByRole("combobox", { name: "选择声音" });
  await user.type(screen.getByLabelText("输入文本"), "你好");
  await user.click(screen.getByRole("button", { name: "生成语音" }));

  await waitFor(() => {
    expect(document.querySelector("audio")?.getAttribute("src")).toMatch(/^blob:/);
  });
  expect(screen.getByRole("link", { name: "下载 MP3" }).getAttribute("href")).toMatch(/^blob:/);
});

test("列表请求超时后显示明确提示", async () => {
  vi.useFakeTimers();
  fetchHandler = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });

  render(<VoiceStudio />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(screen.getAllByText("刷新声音超时，请检查服务是否正常运行。")[0]).toBeTruthy();
  vi.useRealTimers();
});

test("多文件和不支持的拖放会在提交前报错，切换工作区保留合法文件和名称", async () => {
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "测试声音" });
  const input = screen.getByLabelText("音频文件");
  const audio = new File(["audio"], "草稿.wav");
  fireEvent.drop(input, { dataTransfer: { files: [audio, audio] } });
  expect(screen.getByText("每次只能选择一个音频文件。")).toBeTruthy();
  fireEvent.drop(input, { dataTransfer: { files: [new File(["text"], "bad.txt")] } });
  expect(screen.getByText("仅支持 MP3 和 WAV 格式，请重新选择。")).toBeTruthy();
  fireEvent.drop(input, { dataTransfer: { files: [audio] } });
  await user.type(screen.getByLabelText("声音名称"), "草稿");
  await user.click(screen.getByRole("button", { name: "查看声音库" }));
  await user.click(screen.getByRole("button", { name: "克隆声音" }));
  expect(screen.getByText("草稿.wav")).toBeTruthy();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("草稿");
  expect(calls.filter(call => call.method === "GET")).toHaveLength(1);
});

test("刷新警告保留模型，删除失败后仍能选中该模型用于合成", async () => {
  fetchHandler = async (_url, init) => init?.method === "DELETE"
    ? mockResponse({ status: 502, body: { detail: "上游删除失败" } })
    : mockResponse({ body: { warning: "状态刷新失败。", voices: [{ id: "keep", name: "保留模型", state: "trained" }] } });
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "查看声音库" }));
  expect(await screen.findAllByText(/状态刷新失败/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "删除模型 保留模型" }));
  await screen.findByRole("alertdialog");
  await user.click(screen.getByRole("button", { name: "确认删除" }));
  expect(await screen.findAllByText("上游删除失败")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "用于文本转语音" }));
  expect(((await screen.findByLabelText("选择声音")) as HTMLSelectElement).value).toBe("keep");
});

test("克隆请求超时提示核查结果，隐藏重试入口并保留输入", async () => {
  const defaultHandler = fetchHandler;
  fetchHandler = (url, init) => init?.method === "POST"
    ? new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
    : defaultHandler(url, init);
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("声音名称"), "超时模型");
  await user.upload(screen.getByLabelText("音频文件"), new File(["audio"], "sample.mp3", { type: "audio/mpeg" }));
  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(200_000); });
  expect(screen.getByText(/创建结果可能未确认/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "重试创建" })).toBeNull();
  const submit = screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(screen.getByText("结果待核对")).toBeTruthy();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("超时模型");
  expect(screen.getByText("sample.mp3")).toBeTruthy();
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "已核对 Fish Audio，解除提交保护" }));
  expect(submit.disabled).toBe(false);
  expect(screen.getByText(/请确认声音库和 Fish Audio 中不存在该模型/)).toBeTruthy();
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
});

test.each([400, 429, 502, 500, 504, 409, 408])("HTTP %i 克隆错误按结果确定性展示重试", async (status) => {
  const original = fetchHandler;
  fetchHandler = async (url, init) => init?.method === "POST"
    ? mockResponse({ status, body: { detail: `服务返回 HTTP ${status}` } })
    : original(url, init);
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  await submitSample();
  const retryable = status === 400 || status === 429;
  expect(screen.getByText(retryable ? "创建失败" : "结果待核对")).toBeTruthy();
  expect(screen.getByText(new RegExp(`HTTP ${status}`))).toBeTruthy();
  expect(Boolean(screen.queryByRole("button", { name: "重试创建" }))).toBe(retryable);
});

test.each(["断网", "响应损坏", "页面恢复"])("%s 后保留核对提示，阻止表单重复提交", async (reason) => {
  const old = Promise.withResolvers<Response>();
  const original = fetchHandler;
  fetchHandler = async (url, init) => {
    if (init?.method !== "POST") return original(url, init);
    if (reason === "断网") throw new TypeError("network detail");
    if (reason === "响应损坏") return { ...mockResponse({ status: 201 }), json: async () => { throw new SyntaxError("unexpected payload"); } };
    return old.promise;
  };
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  await submitSample();
  if (reason === "页面恢复") {
    await restorePage();
    await act(async () => { old.resolve(mockResponse({ status: 201, body: { id: "old", name: "旧请求", state: "trained" } })); });
  }
  expect(screen.getByText("结果待核对")).toBeTruthy();
  expect(screen.queryByText(/unexpected payload|network detail/)).toBeNull();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("延迟读取");
  await act(async () => {
    fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [new File(["audio"], "other.wav")] } });
  });
  const submit = screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  await act(async () => { fireEvent.submit(submit.form!); });
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "重置本次输入" }));
  expect(submit.disabled).toBe(true);
  expect(screen.getByText(/避免重复克隆/)).toBeTruthy();
});

test("页面恢复后迟到的删除响应不能移除刷新后的声音", async () => {
  const old = Promise.withResolvers<Response>();
  const original = fetchHandler;
  fetchHandler = (url, init) => init?.method === "DELETE" ? old.promise : original(url, init);
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "删除模型 测试声音" }));
  await user.click(await screen.findByRole("button", { name: "确认删除" }));
  expect(calls.filter(call => call.method === "DELETE")).toHaveLength(1);
  await restorePage();
  await act(async () => { old.resolve(mockResponse({ status: 204 })); });
  expect(screen.getByRole("heading", { name: "测试声音" })).toBeTruthy();
});

test.each([204, 502])("删除返回 %i 后仍继续刷新其他训练中模型", async (status) => {
  let stored = [
    { id: "ready", name: "待删模型", state: "trained" },
    { id: "pending", name: "训练模型", state: "training" },
  ];
  fetchHandler = async (_url, init) => {
    if (init?.method === "DELETE") {
      if (status === 204) stored = stored.filter(voice => voice.id !== "ready");
      return mockResponse({ status, body: { detail: "上游删除失败" } });
    }
    return mockResponse({ body: { voices: stored, warning: null } });
  };
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "待删模型" });
  await user.click(screen.getByRole("button", { name: "删除模型 待删模型" }));
  await screen.findByRole("alertdialog");
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认删除" })); });
  expect(screen.getByText(status === 204 ? "模型已删除（本地与 Fish Audio）。" : "上游删除失败")).toBeTruthy();
  const gets = calls.filter(call => call.method === "GET").length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(calls.filter(call => call.method === "GET")).toHaveLength(gets + 1);
});

test("删除请求超时后保留记录、恢复操作且不自动重试删除", async () => {
  const original = fetchHandler;
  fetchHandler = (url, init) => init?.method === "DELETE"
    ? new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
    : original(url, init);
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "测试声音" });
  await user.click(screen.getByRole("button", { name: "删除模型 测试声音" }));
  await screen.findByRole("alertdialog");
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认删除" })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(200_000); });
  expect(screen.getByText(/删除请求超时，结果尚未确认/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "测试声音" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "删除模型 测试声音" }) as HTMLButtonElement).disabled).toBe(false);
  expect(calls.filter(call => call.method === "DELETE")).toHaveLength(1);
});

test("克隆明确拒绝后恢复已有训练中模型的轮询", async () => {
  fetchHandler = async (_url, init) => init?.method === "POST"
    ? mockResponse({ status: 429, body: { detail: "上游明确拒绝" } })
    : mockResponse({ body: { voices: [{ id: "pending", name: "训练模型", state: "training" }], warning: null } });
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "训练模型" });
  await user.type(screen.getByLabelText("声音名称"), "新模型");
  await user.upload(screen.getByLabelText("音频文件"), new File(["audio"], "sample.mp3", { type: "audio/mpeg" }));
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" })); });
  expect(screen.getByText("创建失败")).toBeTruthy();
  expect(screen.getByRole("button", { name: "重试创建" })).toBeTruthy();
  const gets = calls.filter(call => call.method === "GET").length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(calls.filter(call => call.method === "GET")).toHaveLength(gets + 1);
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
});

test("选择文件、立即提交和失败重试共用一次音频读取", async () => {
  const probe = Promise.withResolvers<number | null>();
  const audio = new File(["audio"], "sample.wav", { type: "audio/wav" });
  const read = vi.spyOn(audioDuration, "readAudioFileDuration").mockReturnValue(probe.promise);
  const originalFetchHandler = fetchHandler;
  fetchHandler = async (url, init) => init?.method === "POST"
    ? mockResponse({ status: 429, body: { detail: "上游明确拒绝" } })
    : originalFetchHandler(url, init);
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "测试声音" });
  await user.type(screen.getByLabelText("声音名称"), "读取一次");
  fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [audio] } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" })); });
  expect(read).toHaveBeenCalledOnce();
  expect(calls.filter(call => call.method === "POST")).toHaveLength(0);
  await act(async () => { probe.resolve(30); });
  await screen.findByText("创建失败");
  await user.click(screen.getByRole("button", { name: "重试创建" }));
  expect(calls.filter(call => call.method === "POST")).toHaveLength(2);
  expect(read).toHaveBeenCalledOnce();
});

async function restorePage() {
  fireEvent(window, new Event("pagehide"));
  const restored = new Event("pageshow");
  Object.defineProperty(restored, "persisted", { value: true });
  await act(async () => { fireEvent(window, restored); });
}

async function submitSample() {
  fireEvent.change(screen.getByLabelText("声音名称"), { target: { value: "延迟读取" } });
  fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [new File(["audio"], "sample.wav")] } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" })); });
}

test("提交等待时长期间锁定草稿，页面离开后不上传，恢复后允许重新提交", async () => {
  const probe = Promise.withResolvers<number | null>();
  vi.spyOn(audioDuration, "readAudioFileDuration").mockReturnValue(probe.promise);
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  await submitSample();
  const remove = screen.getByRole("button", { name: "移除文件" }) as HTMLButtonElement;
  const locked = remove.disabled && (screen.getByLabelText("声音名称") as HTMLInputElement).disabled;
  fireEvent.click(remove);
  await restorePage();
  await act(async () => { probe.resolve(30); });
  expect(calls.filter(call => call.method === "POST")).toHaveLength(0);
  expect(locked).toBe(true);
  expect(screen.getByText("sample.wav")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" })); });
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
});

test("页面恢复后迟到的合成响应不能替换音频或解除新请求的忙状态", async () => {
  const old = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  const original = fetchHandler;
  let started = 0;
  fetchHandler = (url, init) => url === "/api/tts"
    ? (++started === 1 ? old.promise : current.promise)
    : original(url, init);
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  fireEvent.click(screen.getByRole("button", { name: "文本转语音" }));
  fireEvent.change(await screen.findByLabelText("输入文本"), { target: { value: "模拟朗读" } });
  fireEvent.click(screen.getByRole("button", { name: "生成语音" }));
  await restorePage();
  fireEvent.click(screen.getByRole("button", { name: "生成语音" }));
  await act(async () => { old.resolve(mockResponse({ contentType: "audio/mpeg" })); });
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect((screen.getByLabelText("输入文本") as HTMLTextAreaElement).disabled).toBe(true);
  await act(async () => { current.resolve(mockResponse({ contentType: "audio/mpeg" })); });
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect((screen.getByLabelText("输入文本") as HTMLTextAreaElement).disabled).toBe(false);
});

test("等待音频解析期间卸载组件不会继续发起克隆请求", async () => {
  const probe = Promise.withResolvers<number | null>();
  const audio = new File(["audio"], "sample.wav", { type: "audio/wav" });
  vi.spyOn(audioDuration, "readAudioFileDuration").mockReturnValue(probe.promise);
  const { unmount } = render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "测试声音" });
  await user.type(screen.getByLabelText("声音名称"), "取消读取");
  fireEvent.drop(screen.getByLabelText("音频文件"), { dataTransfer: { files: [audio] } });
  fireEvent.click(screen.getByRole("button", { name: "提交并在 Fish Audio 创建" }));
  unmount();
  await act(async () => { probe.resolve(30); });
  expect(calls.filter(call => call.method === "POST")).toHaveLength(0);
});

test("声音按创建时间倒序排列，同时间及无效日期保留最新插入优先", async () => {
  fetchHandler = async () => mockResponse({ body: { voices: [
    { id: "old", name: "早期模型", state: "trained", createdAt: "2026-12-01T00:00:00Z" },
    { id: "same1", name: "同日先创建", state: "trained", createdAt: "2026-12-05T00:00:00Z" },
    { id: "same2", name: "同日后创建", state: "trained", createdAt: "2026-12-05T00:00:00Z" },
    { id: "missing", name: "缺少日期", state: "trained" },
    { id: "invalid", name: "无效日期", state: "trained", createdAt: "invalid" },
  ], warning: null } });
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "早期模型" });
  expect(screen.getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)).toEqual([
    "同日后创建", "同日先创建", "早期模型", "无效日期", "缺少日期",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "文本转语音" }));
  await screen.findByRole("combobox", { name: "选择声音" });
  expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual([
    "请选择已就绪的声音", "同日后创建", "同日先创建", "早期模型", "无效日期", "缺少日期",
  ]);
});

test("训练中模型每三秒刷新，二十次后暂停并允许手动恢复", async () => {
  vi.useFakeTimers();
  fetchHandler = async () => mockResponse({ body: { voices: [{ id: "pending", name: "训练模型", state: "training" }], warning: null } });
  await act(async () => { render(<VoiceStudio />); });
  expect(calls).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2999); });
  expect(calls).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(calls).toHaveLength(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(63_000); });
  expect(calls).toHaveLength(21);
  expect(screen.getAllByText(/已暂停自动刷新/)[0]).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "查看声音库" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "刷新声音" })); });
  expect(calls).toHaveLength(22);
});

test("从 bfcache 恢复时清除被中止的请求状态并重新加载声音", async () => {
  vi.useFakeTimers();
  fetchHandler = async (_url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET") {
      return mockResponse({ body: { voices: [{ id: "voice-1", name: "测试声音", state: "trained" }], warning: null } });
    }
    return new Promise<Response>(() => {});
  };
  await act(async () => { render(<VoiceStudio />); });

  fireEvent.click(screen.getByRole("button", { name: "文本转语音" }));
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("输入文本"), { target: { value: "你好" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "生成语音" })); });
  expect(screen.getByRole("button", { name: /正在生成/ })).toBeTruthy();

  fireEvent(window, new Event("pagehide"));
  const gets = calls.filter(call => call.method === "GET").length;
  const restored = new Event("pageshow");
  Object.defineProperty(restored, "persisted", { value: true });
  await act(async () => { fireEvent(window, restored); });

  expect(screen.getByRole("button", { name: "生成语音" })).toBeTruthy();
  expect((screen.getByLabelText("输入文本") as HTMLTextAreaElement).disabled).toBe(false);
  expect(screen.getByText("页面恢复前生成请求已中断，可重新生成。")).toBeTruthy();
  expect(calls.filter(call => call.method === "GET").length).toBe(gets + 1);
});

test("声音库支持按名称搜索、状态筛选与清除筛选", async () => {
  fetchHandler = async () => mockResponse({ body: { voices: [
    { id: "ready", name: "可用模型", state: "trained" },
    { id: "pending", name: "训练中的模型", state: "training" },
  ], warning: null } });
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "可用模型" });
  await user.type(screen.getByLabelText("搜索模型"), "训练");
  expect(screen.queryByRole("heading", { name: "可用模型" })).toBeNull();
  expect(screen.getByRole("heading", { name: "训练中的模型" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "清除搜索" }));
  await user.click(screen.getByRole("button", { name: "进行中" }));
  expect(screen.queryByRole("heading", { name: "可用模型" })).toBeNull();
  expect(screen.getByRole("heading", { name: "训练中的模型" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "全部" }));
  expect(screen.getByRole("heading", { name: "可用模型" })).toBeTruthy();
  await user.type(screen.getByLabelText("搜索模型"), "不存在");
  expect(await screen.findByText("没有找到匹配的模型。")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByRole("heading", { name: "可用模型" })).toBeTruthy();
  expect((screen.getByLabelText("搜索模型") as HTMLInputElement).value).toBe("");
});

test("移除已选文件时保留声音名称", async () => {
  render(<VoiceStudio />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "测试声音" });
  await user.type(screen.getByLabelText("声音名称"), "草稿");
  await user.upload(screen.getByLabelText("音频文件"), new File(["audio"], "sample.mp3", { type: "audio/mpeg" }));
  expect(screen.getByText("sample.mp3")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "移除文件" }));
  expect(screen.queryByText("sample.mp3")).toBeNull();
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("草稿");
});

test("声音库默认高亮用于合成的声音", async () => {
  render(<VoiceStudio />);
  await screen.findByRole("heading", { name: "测试声音" });
  expect(document.querySelector('li[data-selected="true"]')?.textContent).toContain("测试声音");
});
});
