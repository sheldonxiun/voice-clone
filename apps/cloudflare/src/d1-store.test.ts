import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import {
  D1VoiceStore,
  type D1DatabaseLike,
  type D1ResultLike,
  type D1StatementLike,
} from "./d1-store";
import { AppError } from "@voice-clone/shared/errors";
import type { Voice } from "@voice-clone/shared/types";
import { voiceNameKey } from "@voice-clone/shared/voice-name";

/** Execute the production SQL against SQLite, with D1's atomic batch contract. */
class SqliteD1 implements D1DatabaseLike {
  readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    this.sqlite.exec(readFileSync("deploy/migrations/0001_cloud.sql", "utf8"));
  }

  prepare(sql: string): D1StatementLike {
    const execute = (values: unknown[]) => {
      const query = this.sqlite.prepare(sql);
      const params = values as SQLInputValue[];
      const before = Number(this.sqlite.prepare("SELECT total_changes() AS n").get()?.n);
      const results = query.columns().length > 0 ? query.all(...params) : [];
      if (query.columns().length === 0) query.run(...params);
      const after = Number(this.sqlite.prepare("SELECT total_changes() AS n").get()?.n);
      return { success: true, results, meta: { changes: after - before } };
    };
    const statement = (values: unknown[]): D1StatementLike => ({
      bind: (...bound) => statement(bound),
      all: async <T>() => execute(values) as D1ResultLike<T>,
      first: async <T>() => (execute(values).results[0] as T | undefined) ?? null,
      run: async () => execute(values),
    });
    return statement([]);
  }

  async batch(statements: D1StatementLike[]): Promise<D1ResultLike[]> {
    this.sqlite.exec("BEGIN");
    try {
      const results: D1ResultLike[] = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

let db: SqliteD1;
let store: D1VoiceStore;
const voice = (id = "v1", name = "声音甲"): Voice => ({
  id, name, state: "created", createdAt: "2026-12-07T00:00:00.000Z",
});

beforeEach(() => {
  db = new SqliteD1();
  store = new D1VoiceStore(db);
});

afterEach(() => {
  db.sqlite.close();
  vi.restoreAllMocks();
});

it("完成持久化 CRUD，覆盖保留创建时间，更新不存在记录不追加", async () => {
  expect(await store.list()).toEqual([]);
  expect(await store.get("missing")).toBeNull();
  await store.insert(voice());
  await store.insert({ ...voice(), state: "training", createdAt: "2030-01-01" });
  expect(await store.get("v1")).toEqual({ ...voice(), state: "training" });
  expect(await store.update({ ...voice(), state: "trained" })).toBe(true);
  expect(await store.delete("v1")).toBe(true);
  expect(await store.update(voice())).toBe(false);
  expect(await store.delete("v1")).toBe(false);
  expect(await store.list()).toEqual([]);
});

it("不同实例并发申请规范化同名，只有一个拥有占位", async () => {
  const second = new D1VoiceStore(db);
  const claims = await Promise.all([store.claimName("  Ａ   Voice "), second.claimName("a voice")]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  await store.releaseClaim("a voice", "wrong-owner");
  expect(await store.claimName("a voice")).toBeNull();
  await store.releaseClaim("a voice", claims.find(Boolean)!);
  expect(await second.claimName("a voice")).toEqual(expect.any(String));
});

it("已有声音唯一名称键阻止重新占位与不同 ID 插入", async () => {
  await store.insert(voice("v1", "Ａ Voice"));
  expect(await store.claimName("a voice")).toBeNull();
  await expect(store.insert(voice("v2", "a voice"))).rejects.toBeInstanceOf(AppError);
  expect(await store.list()).toHaveLength(1);
});

it("开始创建后占位不会自动过期，错误 owner 无法开始或保存", async () => {
  const key = voiceNameKey(voice().name);
  const owner = (await store.claimName(voice().name))!;
  await expect(store.markCreating(key, "wrong")).rejects.toMatchObject({ status: 409 });
  await expect(store.saveClaimed(voice(), key, owner)).rejects.toMatchObject({ status: 409 });
  await store.markCreating(key, owner);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86_400_000);
  expect(await new D1VoiceStore(db).claimName(voice().name)).toBeNull();
  await expect(store.saveClaimed(voice(), key, "wrong")).rejects.toMatchObject({ status: 409 });
  await store.saveClaimed(voice(), key, owner);
  expect(await store.get("v1")).toEqual(voice());
  expect(db.sqlite.prepare("SELECT * FROM create_claims").all()).toHaveLength(0);
});

it("保存声音与释放占位在一个批次，第二条失败时插入回滚", async () => {
  const key = voiceNameKey(voice().name);
  const owner = (await store.claimName(voice().name))!;
  await store.markCreating(key, owner);
  db.sqlite.exec(`CREATE TRIGGER block_claim_delete BEFORE DELETE ON create_claims
    BEGIN SELECT RAISE(ABORT, 'private database details'); END`);
  await expect(store.saveClaimed(voice(), key, owner)).rejects.toMatchObject({
    status: 500, message: "无法保存云端声音记录，请稍后重试。",
  });
  expect(await store.list()).toEqual([]);
  expect(db.sqlite.prepare("SELECT * FROM create_claims").all()).toHaveLength(1);
});

it("刷新租约跨实例排他，持久化游标且旧 owner 无法释放新租约", async () => {
  const first = (await store.acquireRefresh())!;
  expect(first.cursor).toBeNull();
  const second = new D1VoiceStore(db);
  expect(await second.acquireRefresh()).toBeNull();
  await store.releaseRefresh("wrong", "bad-cursor");
  expect(await second.acquireRefresh()).toBeNull();
  await store.releaseRefresh(first.owner, "v2");
  const next = (await second.acquireRefresh())!;
  expect(next.cursor).toBe("v2");
  await store.releaseRefresh(first.owner, "stale");
  expect(await store.acquireRefresh()).toBeNull();
  db.sqlite.prepare("UPDATE refresh_control SET expires_at = 0").run();
  const renewed = (await store.acquireRefresh())!;
  await second.releaseRefresh(next.owner, "stale-again");
  expect(await second.acquireRefresh()).toBeNull();
  await store.releaseRefresh(renewed.owner, null);
  expect((await second.acquireRefresh())?.cursor).toBeNull();
});

it("刷新租约精确在 30 秒后可重新申请", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const lease = (await store.acquireRefresh())!;
  now.mockReturnValue(1_029_999);
  expect(await store.acquireRefresh()).toBeNull();
  now.mockReturnValue(1_030_000);
  const renewed = (await store.acquireRefresh())!;
  expect(renewed.owner).not.toBe(lease.owner);
  await store.releaseRefresh(lease.owner, "stale");
  expect(await store.acquireRefresh()).toBeNull();
});

it("保存名称与占位键不匹配时不消费占位或插入记录", async () => {
  const owner = (await store.claimName(voice().name))!;
  const key = voiceNameKey(voice().name);
  await store.markCreating(key, owner);
  await expect(store.saveClaimed(voice("v1", "其他声音"), key, owner))
    .rejects.toMatchObject({ status: 409 });
  expect(await store.list()).toEqual([]);
  expect(await store.claimName(voice().name)).toBeNull();
  await store.saveClaimed(voice(), key, owner);
  expect(await store.get("v1")).toEqual(voice());
});

it("读取错误不会回显数据库异常内容", async () => {
  db.sqlite.exec("DROP TABLE voices");
  await expect(store.list()).rejects.toMatchObject({ status: 500, message: "无法读取云端声音记录，请稍后重试。" });
  await expect(store.get("v1")).rejects.toMatchObject({ status: 500, message: "无法读取云端声音记录，请稍后重试。" });
});
