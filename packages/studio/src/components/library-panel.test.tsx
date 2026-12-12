// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LibraryPanel } from "./library-panel";
import type { Voice } from "@voice-clone/shared/types";

const voices: Voice[] = Array.from({ length: 7 }, (_, index) => ({
  id: `v${index}`, name: `声音 ${index}`, state: index === 6 ? "failed" : "trained",
}));
function props() {
  return { voices, listing: false, busy: false, voiceStatus: null, selectedId: "v0",
    onRefresh: vi.fn(), onUse: vi.fn(), onDelete: vi.fn(), onClone: vi.fn() };
}

test("分页显示六个模型，搜索和状态筛选重置页码，记录减少时页码不越界", () => {
  const current = props();
  const { rerender } = render(<LibraryPanel {...current} />);
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(6);
  expect((screen.getByRole("button", { name: "上一页" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByText("第 2 / 2 页")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "声音 6" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索模型"), { target: { value: "声音 0" } });
  expect(screen.getByRole("heading", { name: "声音 0" })).toBeTruthy();
  expect(screen.queryByRole("navigation", { name: "声音库分页" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "清除搜索" }));
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  fireEvent.click(screen.getByRole("button", { name: "可用" }));
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(6);
  fireEvent.click(screen.getByRole("button", { name: "全部" }));
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  rerender(<LibraryPanel {...current} voices={voices.slice(0, 1)} />);
  expect(screen.getByRole("heading", { name: "声音 0" })).toBeTruthy();
});

test("取消删除不会触发删除，模型仍然可用", async () => {
  const current = props();
  render(<LibraryPanel {...current} />);
  const button = screen.getByRole("button", { name: "删除模型 声音 0" });
  button.focus();
  fireEvent.click(button);
  await screen.findByRole("alertdialog");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(current.onDelete).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "声音 0" })).toBeTruthy();
});

test("首次加载显示骨架与状态，忙时禁止刷新、使用与删除", () => {
  const current = props();
  const { rerender } = render(<LibraryPanel {...current} voices={[]} listing />);
  expect(screen.getByRole("status").textContent).toContain("正在加载声音");
  expect(screen.queryByText("声音库中还没有模型。")).toBeNull();
  rerender(<LibraryPanel {...current} busy />);
  expect((screen.getByRole("button", { name: "刷新声音" }) as HTMLButtonElement).disabled).toBe(true);
  for (const button of screen.getAllByRole("button", { name: "用于文本转语音" })) expect((button as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "删除模型 声音 0" }) as HTMLButtonElement).disabled).toBe(true);
});
