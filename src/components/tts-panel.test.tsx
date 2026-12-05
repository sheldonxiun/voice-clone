// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TtsPanel } from "./tts-panel";

function panelProps(): ComponentProps<typeof TtsPanel> {
  return {
    voices: [], selectedId: "", text: "你好", audioUrl: null,
    speechStatus: null, voiceStatus: null, generating: false, busy: false, listing: false,
    onText: vi.fn(), onSelect: vi.fn(), onSubmit: vi.fn(), onLibrary: vi.fn(), onClone: vi.fn(),
  };
}

test("空库可前往克隆，库中只有训练模型时可前往声音库", () => {
  const props = panelProps();
  const { rerender } = render(<TtsPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "前往克隆声音" }));
  expect(props.onClone).toHaveBeenCalledOnce();
  rerender(<TtsPanel {...props} voices={[{ id: "v1", name: "正在训练的声音", state: "training" }]} />);
  expect(screen.queryByRole("option", { name: "正在训练的声音" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "前往声音库" }));
  expect(props.onLibrary).toHaveBeenCalledOnce();
  expect((screen.getByRole("button", { name: "生成语音" }) as HTMLButtonElement).disabled).toBe(true);
});

test("合成错误和既有音频可以同时访问", () => {
  const props = panelProps();
  render(<TtsPanel {...props} audioUrl="blob:previous"
    speechStatus={{ text: "本次合成失败", error: true }} />);
  expect(screen.getByRole("alert").textContent).toBe("本次合成失败");
  expect(screen.getByLabelText("试听生成的语音").getAttribute("src")).toBe("blob:previous");
  expect(screen.getByRole("link", { name: "下载 MP3" }).getAttribute("href")).toBe("blob:previous");
});

test("播放控件同步播放暂停、时间、进度和音量", async () => {
  render(<TtsPanel {...panelProps()} audioUrl="blob:audio" />);
  const audio = screen.getByLabelText("试听生成的语音") as HTMLAudioElement;
  let paused = true;
  Object.defineProperty(audio, "paused", { get: () => paused });
  Object.defineProperty(audio, "duration", { value: 75, configurable: true });
  const play = vi.spyOn(audio, "play").mockImplementation(async () => {
    paused = false;
    fireEvent.play(audio);
  });
  const pause = vi.spyOn(audio, "pause").mockImplementation(() => {
    paused = true;
    fireEvent.pause(audio);
  });
  fireEvent.durationChange(audio);
  expect(audio.controls).toBe(false);
  expect(screen.getByText("1:15")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "播放语音" }));
  expect(play).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "暂停语音" }));
  expect(pause).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole("slider", { name: "播放进度" }), { target: { value: "32" } });
  expect(audio.currentTime).toBe(32);
  expect(screen.getByText("0:32")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "静音" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "取消静音" })).toBeTruthy());
  expect(audio.muted).toBe(true);
  fireEvent.change(screen.getByRole("slider", { name: "音量" }), { target: { value: "0.35" } });
  await waitFor(() => expect((screen.getByRole("slider", { name: "音量" }) as HTMLInputElement).value).toBe("0.35"));
  expect(audio.muted).toBe(false);
  expect(audio.volume).toBe(.35);
  fireEvent.ended(audio);
  expect(screen.getByRole("button", { name: "播放语音" })).toBeTruthy();
});

test("播放失败显示可重试提示，换音频后重置进度与错误", async () => {
  const props = panelProps();
  const { rerender } = render(<TtsPanel {...props} audioUrl="blob:first" />);
  const audio = screen.getByLabelText("试听生成的语音") as HTMLAudioElement;
  vi.spyOn(audio, "play").mockRejectedValue(new DOMException("unsupported", "NotSupportedError"));
  fireEvent.click(screen.getByRole("button", { name: "播放语音" }));
  expect((await screen.findByRole("alert")).textContent).toContain("音频无法播放");
  expect(screen.getByRole("link", { name: "下载 MP3" }).getAttribute("href")).toBe("blob:first");
  rerender(<TtsPanel {...props} audioUrl="blob:second" />);
  expect(screen.queryByRole("alert")).toBeNull();
  const progress = screen.getByRole("slider", { name: "播放进度" }) as HTMLInputElement;
  expect(progress.value).toBe("0");
  expect(progress.disabled).toBe(true);
});

test("Ctrl/⌘+Enter 提交生成并可清空文本", () => {
  const props = panelProps();
  props.voices = [{ id: "v1", name: "可用声音", state: "trained" }];
  props.selectedId = "v1";
  render(<TtsPanel {...props} />);
  fireEvent.keyDown(screen.getByLabelText("输入文本"), { key: "Enter", ctrlKey: true });
  expect(props.onSubmit).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "清空文本" }));
  expect(props.onText).toHaveBeenCalledWith("");
});

test("生成中显示合成占位，已有音频时继续展示旧音频", () => {
  const props = panelProps();
  const { rerender } = render(<TtsPanel {...props} generating />);
  expect(screen.getByText("正在合成朗读音频…")).toBeTruthy();
  rerender(<TtsPanel {...props} generating audioUrl="blob:previous" />);
  expect(screen.getByLabelText("试听生成的语音").getAttribute("src")).toBe("blob:previous");
});
