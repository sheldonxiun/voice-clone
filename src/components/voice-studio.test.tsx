// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoiceStudio } from "./voice-studio";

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

  it("渲染工作台标签并加载声音列表", async () => {
    render(<VoiceStudio />);
    const user = userEvent.setup();

    expect(screen.getByRole("heading", { level: 1, name: /创造属于你的\s*专属声音/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "声音克隆" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "文本转语音" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "克隆新声音" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "我的声音模型" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "开始克隆" })).toBeTruthy();
    expect(await screen.findByText("测试声音")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "文本转语音" }));
    expect((await screen.findByRole("combobox", { name: "选择声音" })).textContent).toContain("测试声音 (已就绪)");
    expect(screen.getByRole("button", { name: "生成语音" })).toBeTruthy();
    expect(calls).toContainEqual({ url: "/api/voices", method: "GET" });
  });

  it("确认删除后发送 DELETE，正确处理 204 并从列表移除", async () => {
    const user = userEvent.setup();
    render(<VoiceStudio />);

    await screen.findByText("测试声音");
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
    expect(screen.getByText("模型已删除（本地与 Fish Audio）。")).toBeTruthy();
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
  await user.click(screen.getByRole("button", { name: "开始克隆" }));

  await waitFor(() => {
    expect(calls).toContainEqual({ url: "/api/voices", method: "POST" });
  });
  expect(await screen.findByText("创建成功")).toBeTruthy();
  expect(screen.getByText("模型训练完成！")).toBeTruthy();
  expect(screen.getByText("新声音")).toBeTruthy();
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
  await user.click(screen.getByRole("button", { name: "开始克隆" }));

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
        return mockResponse({ status: 502, body: { detail: "上游暂时不可用" } });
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
  await user.click(screen.getByRole("button", { name: "开始克隆" }));

  expect(await screen.findByText("创建失败")).toBeTruthy();
  expect(screen.getByText("上游暂时不可用")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "重试创建" }));

  expect(await screen.findByText("创建成功")).toBeTruthy();
  expect(posts).toBe(2);
});

test("输入数据库中已存在的模型名称时提醒修改", async () => {
  render(<VoiceStudio />);
  const user = userEvent.setup();

  await screen.findByText("测试声音");
  await user.type(screen.getByLabelText("声音名称"), "测试声音");

  expect(await screen.findByText("已存在同名模型，请修改模型名称。")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "开始克隆" }));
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
  expect(screen.getByText("刷新声音超时，请检查服务是否正常运行。")).toBeTruthy();
  vi.useRealTimers();
});
});
