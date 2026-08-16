import { z } from 'zod';

/**
 * Định dạng file sao lưu.
 *
 * Cố ý tách khỏi phần đọc/ghi file để test được trên máy dev: nếu chỗ này sai,
 * người dùng đổi điện thoại là mất sạch dữ liệu mà chẳng có cách nào biết trước.
 *
 * `version` bắt buộc phải có — không có nó thì bản sao lưu cũ sẽ vô dụng ngay
 * lần đầu đổi schema.
 */

export const BACKUP_VERSION = 1;
export const BACKUP_FILE_NAME = 'fitly-backup.json';
export const MEDIA_FOLDER = 'media/';

const rowSchema = z.record(z.string(), z.unknown());

export const backupSchema = z.object({
  version: z.number().int().positive(),
  exportedAt: z.number().int().positive(),
  app: z.literal('fitly'),
  /** Số migration của database lúc xuất — để phát hiện bản sao lưu quá mới. */
  schemaVersion: z.number().int().nonnegative(),
  tables: z.object({
    reminders: z.array(rowSchema),
    constraints: z.array(rowSchema),
    occurrences: z.array(rowSchema),
    workout_details: z.array(rowSchema),
    media: z.array(rowSchema),
    exercises: z.array(rowSchema),
    settings: z.array(rowSchema),
  }),
  /** Tên file media có trong gói zip, ánh xạ theo id của bảng media. */
  mediaFiles: z.record(z.string(), z.string()),
});

export type Backup = z.infer<typeof backupSchema>;

/** Các bảng được sao lưu, theo THỨ TỰ chèn lại an toàn với khóa ngoại. */
export const BACKUP_TABLES = [
  'exercises',
  'reminders',
  'constraints',
  'occurrences',
  'workout_details',
  'media',
  'settings',
] as const;

export type BackupTable = (typeof BACKUP_TABLES)[number];

/**
 * `notification_registry` CỐ Ý không được sao lưu: id thông báo chỉ có ý nghĩa
 * với hệ điều hành đã cấp nó. Khôi phục sang máy khác rồi giữ lại đống id đó thì
 * app sẽ tưởng thông báo đã đặt trong khi thực tế chưa có gì.
 */
export const EXCLUDED_TABLES = ['notification_registry'] as const;

export type ParseResult =
  | { ok: true; backup: Backup }
  | { ok: false; message: string };

export function parseBackup(raw: unknown): ParseResult {
  const result = backupSchema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      message: 'File không đúng định dạng sao lưu của Fitly.',
    };
  }
  if (result.data.version > BACKUP_VERSION) {
    return {
      ok: false,
      message: `Bản sao lưu này tạo bởi phiên bản app mới hơn (v${result.data.version}). Cập nhật app rồi thử lại.`,
    };
  }
  return { ok: true, backup: result.data };
}

/** Mô tả ngắn gọn nội dung bản sao lưu, để người dùng xác nhận trước khi ghi đè. */
export function describeBackup(backup: Backup): string {
  const { reminders, occurrences, exercises, media } = backup.tables;
  const date = new Date(backup.exportedAt);
  const stamp = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
  const parts = [
    `${reminders.length} nhắc nhở`,
    `${occurrences.length} buổi`,
  ];
  if (exercises.length > 0) parts.push(`${exercises.length} bài tập`);
  if (media.length > 0) parts.push(`${media.length} ảnh/video`);
  return `Sao lưu ngày ${stamp} · ${parts.join(' · ')}`;
}
