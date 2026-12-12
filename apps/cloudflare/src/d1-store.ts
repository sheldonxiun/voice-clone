import { AppError } from "@voice-clone/shared/errors";
import { normalizeState, type Voice } from "@voice-clone/shared/types";
import { voiceNameKey } from "@voice-clone/shared/voice-name";

type Row = Record<string, unknown>;

export interface D1ResultLike<T = Row> {
  success: boolean;
  results: T[];
  meta: { changes: number };
}

export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  all<T = Row>(): Promise<D1ResultLike<T>>;
  first<T = Row>(): Promise<T | null>;
  run(): Promise<D1ResultLike>;
}

/** Structural binding contract; the local Node build needs no Workers type package. */
export interface D1DatabaseLike {
  prepare(sql: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<D1ResultLike[]>;
}

const READ_ERROR = "无法读取云端声音记录，请稍后重试。";
const WRITE_ERROR = "无法保存云端声音记录，请稍后重试。";
const CLAIM_ERROR = "声音创建占位已失效，请先核对 Fish Audio，避免重复克隆。";
const REFRESH_LEASE_MS = 30_000;

function rowToVoice(row: Row): Voice {
  return {
    id: String(row.id),
    name: String(row.name),
    state: normalizeState(row.state),
    createdAt: String(row.created_at),
  };
}

export class D1VoiceStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async list(): Promise<Voice[]> {
    try {
      const result = await this.db.prepare(
        "SELECT id, name, state, created_at FROM voices ORDER BY rowid",
      ).all();
      return result.results.map(rowToVoice);
    } catch {
      throw new AppError(500, READ_ERROR);
    }
  }

  async get(id: string): Promise<Voice | null> {
    try {
      const row = await this.db.prepare(
        "SELECT id, name, state, created_at FROM voices WHERE id = ?",
      ).bind(id).first();
      return row === null ? null : rowToVoice(row);
    } catch {
      throw new AppError(500, READ_ERROR);
    }
  }

  async insert(voice: Voice): Promise<void> {
    try {
      await this.db.prepare(
        `INSERT INTO voices (id, name, name_key, state, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, name_key = excluded.name_key, state = excluded.state`,
      ).bind(...this.values(voice)).run();
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async update(voice: Voice): Promise<boolean> {
    try {
      const result = await this.db.prepare(
        "UPDATE voices SET name = ?, name_key = ?, state = ? WHERE id = ?",
      ).bind(voice.name, voiceNameKey(voice.name), normalizeState(voice.state), voice.id).run();
      return result.meta.changes > 0;
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const result = await this.db.prepare("DELETE FROM voices WHERE id = ?").bind(id).run();
      return result.meta.changes > 0;
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async claimName(name: string): Promise<string | null> {
    const owner = crypto.randomUUID();
    try {
      const key = voiceNameKey(name);
      const result = await this.db.prepare(
        `INSERT INTO create_claims (name_key, owner, phase, created_at)
         SELECT ?, ?, 'reserved', ?
         WHERE NOT EXISTS (SELECT 1 FROM voices WHERE name_key = ?)
         ON CONFLICT(name_key) DO NOTHING`,
      ).bind(key, owner, new Date().toISOString(), key).run();
      return result.meta.changes > 0 ? owner : null;
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async markCreating(key: string, owner: string): Promise<void> {
    try {
      const result = await this.db.prepare(
        "UPDATE create_claims SET phase = 'creating' WHERE name_key = ? AND owner = ? AND phase = 'reserved'",
      ).bind(key, owner).run();
      if (result.meta.changes !== 1) throw new AppError(409, CLAIM_ERROR);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, WRITE_ERROR);
    }
  }

  /** Caller must retain claims when an upstream create has an uncertain result. */
  async releaseClaim(key: string, owner: string): Promise<void> {
    try {
      await this.db.prepare(
        "DELETE FROM create_claims WHERE name_key = ? AND owner = ?",
      ).bind(key, owner).run();
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async saveClaimed(voice: Voice, key: string, owner: string): Promise<void> {
    if (key !== voiceNameKey(voice.name)) throw new AppError(409, CLAIM_ERROR);
    try {
      const results = await this.db.batch([
        this.db.prepare(
          `INSERT INTO voices (id, name, name_key, state, created_at)
           SELECT ?, ?, ?, ?, ? WHERE EXISTS (
             SELECT 1 FROM create_claims WHERE name_key = ? AND owner = ? AND phase = 'creating'
           )`,
        ).bind(...this.values(voice), key, owner),
        this.db.prepare(
          `DELETE FROM create_claims WHERE name_key = ? AND owner = ? AND phase = 'creating'
           AND EXISTS (SELECT 1 FROM voices WHERE id = ? AND name_key = ?)`,
        ).bind(key, owner, voice.id, key),
      ]);
      if (results[0]?.meta.changes !== 1 || results[1]?.meta.changes !== 1) {
        throw new AppError(409, CLAIM_ERROR);
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async acquireRefresh(): Promise<{ owner: string; cursor: string | null } | null> {
    const owner = crypto.randomUUID();
    const now = Date.now();
    try {
      const row = await this.db.prepare(
        `UPDATE refresh_control SET owner = ?, expires_at = ?
         WHERE id = 1 AND (owner IS NULL OR expires_at <= ?)
         RETURNING cursor`,
      ).bind(owner, now + REFRESH_LEASE_MS, now).first<{ cursor: string | null }>();
      return row === null ? null : { owner, cursor: row.cursor };
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  async releaseRefresh(owner: string, cursor: string | null): Promise<void> {
    try {
      await this.db.prepare(
        "UPDATE refresh_control SET owner = NULL, expires_at = 0, cursor = ? WHERE id = 1 AND owner = ?",
      ).bind(cursor, owner).run();
    } catch {
      throw new AppError(500, WRITE_ERROR);
    }
  }

  private values(voice: Voice): [string, string, string, string, string] {
    return [voice.id, voice.name, voiceNameKey(voice.name), normalizeState(voice.state),
      voice.createdAt ?? new Date().toISOString()];
  }
}
