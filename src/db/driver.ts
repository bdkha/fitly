/**
 * Lớp bọc mỏng quanh SQLite.
 *
 * Tồn tại để tầng dữ liệu KHÔNG phụ thuộc vào expo-sqlite, nhờ đó test được bằng
 * `node:sqlite` ngay trên máy dev thay vì phải cắm điện thoại mới biết đúng sai.
 * Toàn bộ API là đồng bộ — SQLite local nhanh, và code đồng bộ đơn giản hơn nhiều.
 */

export type SqlParam = string | number | null;

export interface SqlDriver {
  /** Chạy nhiều câu lệnh, không nhận tham số bind. Dùng cho DDL. */
  exec(sql: string): void;
  all<T>(sql: string, params?: SqlParam[]): T[];
  get<T>(sql: string, params?: SqlParam[]): T | null;
  run(sql: string, params?: SqlParam[]): void;
  transaction(fn: () => void): void;
}
