import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { AppError } from "@voice-clone/shared/errors";
import { normalizeState, type Voice } from "@voice-clone/shared/types";

const DEFAULT_DATA_DIR = "./data";
const DATABASE_FILENAME = "voices.db";
const BUSY_TIMEOUT_MS = 5000;

const OPEN_ERROR = "无法打开声音数据库，请检查数据目录权限。";
const READ_ERROR = "无法读取声音记录，请检查数据目录权限。";
const WRITE_ERROR = "无法保存声音记录，请检查数据目录权限和磁盘空间。";

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS voices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`;

/** 解析数据库位置：显式路径优先，否则使用 DATA_DIR（绝对或相对项目根）下的 voices.db。 */
function resolveDatabasePath(dbPath?: string): string {
  if (dbPath !== undefined) {
    return dbPath === ":memory:" ? dbPath : path.resolve(dbPath);
  }
  const configured = process.env.DATA_DIR?.trim() || DEFAULT_DATA_DIR;
  return path.join(path.resolve(/* turbopackIgnore: true */ process.cwd(), configured), DATABASE_FILENAME);
}

function asText(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function rowToVoice(row: Record<string, unknown>): Voice {
  const createdAt = asText(row.created_at, "");
  return {
    id: asText(row.id, ""),
    name: asText(row.name, ""),
    state: normalizeState(row.state),
    ...(createdAt ? { createdAt } : {}),
  };
}

/**
 * 基于 node:sqlite (DatabaseSync) 的声音记录存储。
 * 同步访问，适合 Next.js 服务端单进程场景；调用方无需额外加锁。
 */
export class VoiceStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath?: string) {
    const target = resolveDatabasePath(dbPath);
    let database: DatabaseSync | null = null;
    try {
      if (target !== ":memory:") {
        mkdirSync(path.dirname(target), { recursive: true });
      }
      database = new DatabaseSync(target, { timeout: BUSY_TIMEOUT_MS });
      database.exec("PRAGMA journal_mode = WAL");
      database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      database.exec("PRAGMA synchronous = NORMAL");
      database.exec(CREATE_TABLE_SQL);
      this.db = database;
    } catch {
      try {
        database?.close();
      } catch {
        // 打开失败时忽略关闭异常，保留原始错误提示。
      }
      throw new AppError(500, OPEN_ERROR);
    }
  }

  /** 按插入顺序稳定返回全部声音。 */
  list(): Voice[] {
    try {
      const rows = this.db
        .prepare("SELECT id, name, state, created_at FROM voices ORDER BY rowid")
        .all();
      return rows.map(rowToVoice);
    } catch {
      throw new AppError(500, READ_ERROR);
    }
  }

  get(id: string): Voice | null {
    try {
      const row = this.db
        .prepare("SELECT id, name, state, created_at FROM voices WHERE id = ?")
        .get(id);
      return row === undefined ? null : rowToVoice(row);
    } catch {
      throw new AppError(500, READ_ERROR);
    }
  }

  /** 插入或覆盖同 ID 记录；覆盖时保留原有 created_at 与顺序。 */
  insert(voice: Voice): void {
    try {
      this.db
        .prepare(
          `INSERT INTO voices (id, name, state, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             state = excluded.state`,
        )
        .run(
          voice.id,
          voice.name,
          normalizeState(voice.state),
          voice.createdAt ?? new Date().toISOString(),
        );
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  /** 只更新已存在记录；不存在时返回 false，绝不追加。 */
  update(voice: Voice): boolean {
    try {
      const result = this.db
        .prepare("UPDATE voices SET name = ?, state = ? WHERE id = ?")
        .run(voice.name, normalizeState(voice.state), voice.id);
      return Number(result.changes) > 0;
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  /** 删除记录，返回是否实际删除。 */
  delete(id: string): boolean {
    try {
      const result = this.db
        .prepare("DELETE FROM voices WHERE id = ?")
        .run(id);
      return Number(result.changes) > 0;
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  /** 幂等关闭；重复调用不会抛出。 */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // 关闭失败不影响后续流程。
    }
  }
}

let singleton: VoiceStore | null = null;

/** 懒加载进程内单例，使用默认 DATA_DIR/voices.db。 */
export function getVoiceStore(): VoiceStore {
  if (singleton === null) {
    singleton = new VoiceStore();
  }
  return singleton;
}

/** 关闭并清空单例，测试用。 */
export function resetVoiceStoreForTests(): void {
  if (singleton !== null) {
    singleton.close();
    singleton = null;
  }
}
