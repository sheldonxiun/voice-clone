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

  it("渲染标题、两张卡片并加载声音列表", async () => {
    render(<VoiceStudio />);

    expect(screen.getByRole("heading", { level: 1, name: "声音克隆与文本转语音" })).toBeTruthy();
    expect(screen.getByText("声音克隆")).toBeTruthy();
    expect(screen.getByText("文本转语音")).toBeTruthy();
    expect(screen.getByRole("button", { name: "克隆声音" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "生成语音" })).toBeTruthy();

    expect(await screen.findByText("测试声音（可用）")).toBeTruthy();
    expect(calls).toContainEqual({ url: "/api/voices", method: "GET" });
  });

  it("确认删除后发送 DELETE，正确处理 204 并从列表移除", async () => {
    const user = userEvent.setup();
    render(<VoiceStudio />);

    await screen.findByText("测试声音（可用）");
    const deleteButton = screen.getByRole("button", { name: "删除本地记录" });
    await waitFor(() => expect((deleteButton as HTMLButtonElement).disabled).toBe(false));

    await user.click(deleteButton);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Fish Audio 上的私有声音仍然保留");

    await user.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(calls.filter((call) => call.method === "DELETE")).toEqual([
        { url: "/api/voices/voice-1", method: "DELETE" },
      ]);
    });

    await waitFor(() => {
      expect(screen.queryByText("测试声音（可用）")).toBeNull();
    });
    expect(screen.getByText("本地记录已删除；Fish Audio 上的私有声音未删除。")).toBeTruthy();
    expect((screen.getByRole("button", { name: "删除本地记录" }) as HTMLButtonElement).disabled).toBe(true);
  });

test("克隆成功后刷新列表并清空表单", async () => {
  const created = { id: "voice-new", name: "新声音", state: "trained" };
  fetchHandler = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/voices" && method === "GET") {
      return mockResponse({
        body: { voices: [created], warning: null },
      });
    }
    if (url === "/api/voices" && method === "POST") {
      return mockResponse({ status: 201, body: created });
    }
    return mockResponse({ status: 500, body: { detail: "未预期的请求" } });
  };

  render(<VoiceStudio />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("声音名称"), "新声音");
  await user.upload(
    screen.getByLabelText("参考音频"),
    new File(["audio"], "sample.mp3", { type: "audio/mpeg" }),
  );
  await user.click(screen.getByRole("button", { name: "克隆声音" }));

  await waitFor(() => {
    expect(calls).toContainEqual({ url: "/api/voices", method: "POST" });
  });
  await waitFor(() => {
    expect(screen.getByText("新声音（可用）")).toBeTruthy();
  });
  expect((screen.getByLabelText("声音名称") as HTMLInputElement).value).toBe("");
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
  await screen.findByText("测试声音（可用）");
  await user.type(screen.getByLabelText("朗读文本"), "你好");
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
