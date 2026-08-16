import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { SqlDriver, SqlParam } from './driver';
import { runMigrations } from './migrate';

const DB_NAME = 'fitly.db';

/** Bọc expo-sqlite thành SqlDriver. */
export function createExpoDriver(database: SQLiteDatabase): SqlDriver {
  return {
    exec: (sql) => database.execSync(sql),
    all: <T,>(sql: string, params: SqlParam[] = []) => database.getAllSync<T>(sql, params),
    get: <T,>(sql: string, params: SqlParam[] = []) => database.getFirstSync<T>(sql, params) ?? null,
    run: (sql, params = []) => {
      database.runSync(sql, params);
    },
    transaction: (fn) => database.withTransactionSync(fn),
  };
}

let cached: SqlDriver | null = null;

/** Mở database và chạy migration ở lần gọi đầu tiên. An toàn khi gọi nhiều lần. */
export function getDb(): SqlDriver {
  if (!cached) {
    const driver = createExpoDriver(openDatabaseSync(DB_NAME));
    runMigrations(driver);
    cached = driver;
  }
  return cached;
}

export { runMigrations };
