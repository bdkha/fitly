import type { SqlDriver } from './driver';
import { MIGRATIONS } from './migrations';

/**
 * Cố ý tách khỏi `client.ts`: file này KHÔNG import expo-sqlite, nhờ đó test
 * chạy được trên Node với `node:sqlite`.
 */
export function runMigrations(db: SqlDriver): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  const row = db.get<{ user_version: number }>('PRAGMA user_version;');
  const current = row?.user_version ?? 0;

  for (let version = current; version < MIGRATIONS.length; version++) {
    db.exec(MIGRATIONS[version]);
    // PRAGMA không nhận tham số bind nên phải nội suy — giá trị là chỉ số vòng
    // lặp, không phải dữ liệu người dùng.
    db.exec(`PRAGMA user_version = ${version + 1};`);
  }
}
