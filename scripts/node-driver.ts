/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';

import type { SqlDriver, SqlParam } from '../src/db/driver';

/**
 * SqlDriver chạy trên `node:sqlite` — chỉ dùng cho test trên máy dev.
 * Nhờ nó mà toàn bộ tầng dữ liệu kiểm chứng được trước khi có thiết bị thật.
 */
export function createNodeDriver(path = ':memory:'): SqlDriver {
  const database = new DatabaseSync(path);

  return {
    exec: (sql) => database.exec(sql),
    all: <T,>(sql: string, params: SqlParam[] = []) =>
      database.prepare(sql).all(...params) as T[],
    get: <T,>(sql: string, params: SqlParam[] = []) =>
      (database.prepare(sql).get(...params) as T | undefined) ?? null,
    run: (sql, params = []) => {
      database.prepare(sql).run(...params);
    },
    transaction: (fn) => {
      database.exec('BEGIN');
      try {
        fn();
        database.exec('COMMIT');
      } catch (err) {
        database.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
