/// <reference types="vitest/globals" />

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { VoiceStore, getVoiceStore, resetVoiceStoreForTests } from "@/server/db";
import { AppError } from "@voice-clone/shared/errors";
import type { Voice } from "@voice-clone/shared/types";

const originalDataDir = process.env.DATA_DIR;
const tempDirs: string[] = [];
const stores: VoiceStore[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "voice-store-"));
  tempDirs.push(dir);
  return dir;
}

function makeStore(dbPath?: string): VoiceStore {
  const store = new VoiceStore(dbPath);
  stores.push(store);
  return store;
}

function voice(
  id: string,
  name: string,
  state: Voice["state"] = "created",
): Voice {
  return { id, name, state };
}

function withoutCreatedAt(value: Voice): Voice {
  return { id: value.id, name: value.name, state: value.state };
}

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.close();
  }
  resetVoiceStoreForTests();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  if (originalDataDir === undefined) {
    delete process.env.DATA_DIR;
  } else {
    process.env.DATA_DIR = originalDataDir;
  }
});

describe("VoiceStore CRUD", () => {
  it("在内存数据库中按插入顺序完成新增与查询", () => {
    const store = makeStore(":memory:");
    expect(store.list()).toEqual([]);

    store.insert(voice("v1", "甲"));
    store.insert(voice("v2", "乙", "training"));

    expect(store.list().map(withoutCreatedAt)).toEqual([
      voice("v1", "甲"),
      voice("v2", "乙", "training"),
    ]);
    expect(store.get("v1")).toMatchObject(voice("v1", "甲"));
    expect(store.get("missing")).toBeNull();
  });

  it("覆盖同 ID 时不重复也不打乱插入顺序", () => {
    const store = makeStore(":memory:");
    store.insert(voice("v1", "旧"));
    store.insert(voice("v2", "乙"));
    store.insert(voice("v1", "新", "trained"));

    expect(store.list().map(withoutCreatedAt)).toEqual([
      voice("v1", "新", "trained"),
      voice("v2", "乙"),
    ]);
  });

  it("update 只修改已存在记录，缺失时返回 false 且不追加", () => {
    const store = makeStore(":memory:");
    store.insert(voice("v1", "旧"));

    expect(store.update(voice("v1", "新", "trained"))).toBe(true);
    expect(store.get("v1")).toMatchObject(voice("v1", "新", "trained"));

    expect(store.update(voice("ghost", "幽灵"))).toBe(false);
    expect(store.list()).toHaveLength(1);
    expect(store.get("ghost")).toBeNull();
  });

  it("delete 返回是否真的删除", () => {
    const store = makeStore(":memory:");
    store.insert(voice("v1", "甲"));

    expect(store.delete("v1")).toBe(true);
    expect(store.get("v1")).toBeNull();
    expect(store.delete("v1")).toBe(false);
    expect(store.delete("never")).toBe(false);
  });
});

describe("VoiceStore 持久化与归一化", () => {
  it("文件数据库在重建实例后仍然保留数据", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "nested", "voices.db");

    const first = makeStore(dbPath);
    first.insert(voice("v1", "持久", "trained"));
    first.insert(voice("v2", "乙"));
    first.close();

    const second = makeStore(dbPath);
    expect(second.list().map(withoutCreatedAt)).toEqual([
      voice("v1", "持久", "trained"),
      voice("v2", "乙"),
    ]);
    expect(existsSync(dbPath)).toBe(true);
  });

  it("写入和读取都会把未知状态归一化为 created", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "voices.db");

    const store = makeStore(dbPath);
    store.insert({
      ...voice("raw", "写入"),
      state: "paused" as unknown as Voice["state"],
    });
    expect(store.get("raw")?.state).toBe("created");
    store.close();

    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE voices SET state = ? WHERE id = ?").run("mystery", "raw");
    raw.close();

    const reopened = makeStore(dbPath);
    expect(reopened.get("raw")?.state).toBe("created");
  });
});

describe("VoiceStore 单例与错误处理", () => {
  it("单例按 DATA_DIR 懒加载，reset 后可重建并保留数据", () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    resetVoiceStoreForTests();

    const first = getVoiceStore();
    first.insert(voice("v1", "单例", "trained"));
    expect(getVoiceStore()).toBe(first);
    expect(existsSync(path.join(dir, "voices.db"))).toBe(true);

    resetVoiceStoreForTests();
    const second = getVoiceStore();
    expect(second).not.toBe(first);
    expect(second.get("v1")).toMatchObject(voice("v1", "单例", "trained"));
  });

  it("打开失败抛出 AppError 500，消息不泄露底层路径", () => {
    const dir = makeTempDir();
    const blocker = path.join(dir, "blocker");
    writeFileSync(blocker, "not a directory");

    let caught: unknown;
    try {
      new VoiceStore(path.join(blocker, "voices.db"));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AppError);
    const appError = caught as AppError;
    expect(appError.status).toBe(500);
    expect(appError.message).toContain("数据库");
    expect(appError.message).not.toContain(dir);
  });

  it("关闭后读写抛出 AppError，close 可重复调用", () => {
    const store = makeStore(":memory:");
    store.close();
    store.close();

    expect(() => store.list()).toThrow(AppError);
    expect(() => store.insert(voice("v1", "甲"))).toThrow(AppError);
  });
});
