import {
  BACKUP_TABLES,
  BACKUP_VERSION,
  type Backup,
  type BackupTable,
} from '../domain/backup-format';
import type { SqlDriver, SqlParam } from '../db/driver';

/**
 * Đọc/ghi toàn bộ database cho chức năng sao lưu.
 *
 * Không phụ thuộc expo nên test được bằng node:sqlite — quan trọng, vì lỗi ở
 * đây chỉ lộ ra đúng lúc người dùng cần khôi phục nhất.
 */

export function schemaVersion(db: SqlDriver): number {
  return db.get<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0;
}

/** Tên cột thật của bảng — dùng để lọc, không bao giờ tin dữ liệu trong file. */
function columnsOf(db: SqlDriver, table: string): Set<string> {
  return new Set(
    db.all<{ name: string }>(`PRAGMA table_info(${table});`).map((column) => column.name),
  );
}

export function dumpTables(db: SqlDriver): Backup['tables'] {
  const out = {} as Backup['tables'];
  for (const table of BACKUP_TABLES) {
    out[table] = db.all<Record<string, unknown>>(`SELECT * FROM ${table}`);
  }
  return out;
}

export function buildBackup(db: SqlDriver, mediaFiles: Record<string, string>): Backup {
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    app: 'fitly',
    schemaVersion: schemaVersion(db),
    tables: dumpTables(db),
    mediaFiles,
  };
}

export interface RestoreResult {
  inserted: Record<string, number>;
  skipped: number;
}

/**
 * Khôi phục bằng cách THAY THẾ TOÀN BỘ, không gộp.
 *
 * Gộp nghe có vẻ tử tế hơn nhưng thực tế sinh ra nhắc nhở trùng, buổi trùng và
 * không có cách nào đoán đúng ý người dùng. Thay thế toàn bộ thì hành vi rõ ràng
 * và người dùng đã được cảnh báo trước.
 */
export function restoreBackup(db: SqlDriver, backup: Backup): RestoreResult {
  const inserted: Record<string, number> = {};
  let skipped = 0;

  // PRAGMA foreign_keys không đổi được khi đang trong transaction, phải tắt ở ngoài.
  db.exec('PRAGMA foreign_keys = OFF;');

  try {
    db.transaction(() => {
      // Xóa theo thứ tự ngược để dễ hiểu, dù đã tắt kiểm tra khóa ngoại.
      for (const table of [...BACKUP_TABLES].reverse()) {
        db.run(`DELETE FROM ${table}`);
      }
      // Sổ đăng ký thông báo KHÔNG nằm trong bản sao lưu và phải sạch sau khi
      // khôi phục — id thông báo cũ vô nghĩa với hệ điều hành hiện tại.
      db.run(`DELETE FROM notification_registry`);

      for (const table of BACKUP_TABLES) {
        const valid = columnsOf(db, table);
        const rows = backup.tables[table as BackupTable] ?? [];
        let count = 0;

        for (const row of rows) {
          // Chỉ nhận những cột thật sự tồn tại — bản sao lưu cũ có thể thiếu
          // cột mới, bản lạ có thể thừa cột.
          const keys = Object.keys(row).filter((key) => valid.has(key));
          if (keys.length === 0) {
            skipped++;
            continue;
          }

          const placeholders = keys.map(() => '?').join(',');
          const values = keys.map((key) => normalizeValue(row[key]));

          try {
            db.run(
              `INSERT OR REPLACE INTO ${table} (${keys.join(',')}) VALUES (${placeholders})`,
              values,
            );
            count++;
          } catch {
            skipped++;
          }
        }
        inserted[table] = count;
      }
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return { inserted, skipped };
}

/** SQLite chỉ nhận string/number/null — ép mọi thứ khác về dạng an toàn. */
function normalizeValue(value: unknown): SqlParam {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return JSON.stringify(value);
}

/** Dọn các dòng media trỏ tới file không có trong gói khôi phục. */
export function pruneMissingMedia(db: SqlDriver, availableIds: Set<string>): number {
  const all = db.all<{ id: string }>(`SELECT id FROM media`);
  let removed = 0;
  for (const row of all) {
    if (!availableIds.has(row.id)) {
      db.run(`DELETE FROM media WHERE id = ?`, [row.id]);
      removed++;
    }
  }
  return removed;
}
