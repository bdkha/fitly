/**
 * Migration runner tự viết, dựa trên `PRAGMA user_version`.
 *
 * Cố ý KHÔNG dùng drizzle-kit migrations: cách đó cần babel-plugin-inline-import
 * + cấu hình metro cho file .sql, thêm một mặt phẳng lỗi mà app local-only này
 * không cần. DDL ở đây là nguồn sự thật cho database; `schema.ts` mô tả cùng
 * cấu trúc đó cho tầng query có kiểu.
 *
 * Quy tắc: CHỈ THÊM migration mới vào cuối mảng, không bao giờ sửa migration cũ.
 */

export const MIGRATIONS: string[] = [
  // 001 — schema khởi tạo
  `
  CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    notes TEXT,
    type TEXT NOT NULL DEFAULT 'generic',
    tags TEXT NOT NULL DEFAULT '[]',
    frequency_kind TEXT NOT NULL,
    frequency_value INTEGER,
    frequency_weekdays TEXT,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    -- Giờ đã CHỐT sau khi người dùng chọn phương án. window_start/end giữ lại
    -- mong muốn ban đầu để sau này còn xếp lại được.
    scheduled_time TEXT NOT NULL DEFAULT '09:00',
    duration_min INTEGER NOT NULL DEFAULT 30,
    timezone TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS constraints (
    id TEXT PRIMARY KEY NOT NULL,
    reminder_id TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    value TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_constraints_reminder ON constraints(reminder_id);

  CREATE TABLE IF NOT EXISTS occurrences (
    id TEXT PRIMARY KEY NOT NULL,
    reminder_id TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    scheduled_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    completed_at INTEGER,
    rescheduled_from INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_occurrences_reminder ON occurrences(reminder_id);
  CREATE INDEX IF NOT EXISTS idx_occurrences_scheduled ON occurrences(scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_occurrences_status ON occurrences(status);

  CREATE TABLE IF NOT EXISTS workout_details (
    reminder_id TEXT PRIMARY KEY NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    muscle_group TEXT,
    sets INTEGER,
    reps INTEGER,
    weight_kg REAL
  );

  CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY NOT NULL,
    owner_type TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    local_uri TEXT NOT NULL,
    thumb_uri TEXT,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    bytes INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_media_owner ON media(owner_type, owner_id);

  CREATE TABLE IF NOT EXISTS notification_registry (
    id TEXT PRIMARY KEY NOT NULL,
    occurrence_id TEXT NOT NULL REFERENCES occurrences(id) ON DELETE CASCADE,
    notification_id TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    fire_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notif_occurrence ON notification_registry(occurrence_id);
  CREATE INDEX IF NOT EXISTS idx_notif_fire_at ON notification_registry(fire_at);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,

  // 002 — thư viện bài tập dùng lại
  //
  // Reminder LIÊN KẾT tới bài tập chứ không sao chép: sửa video minh họa một lần
  // là mọi nhắc nhở dùng bài tập đó đều cập nhật theo.
  `
  CREATE TABLE IF NOT EXISTS exercises (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    muscle_group TEXT,
    notes TEXT,
    default_sets INTEGER,
    default_reps INTEGER,
    default_weight_kg REAL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_exercises_muscle ON exercises(muscle_group);

  -- ON DELETE SET NULL: xóa bài tập khỏi thư viện thì nhắc nhở vẫn còn, chỉ mất
  -- phần minh họa. Xóa cả nhắc nhở theo là quá tay.
  ALTER TABLE reminders ADD COLUMN exercise_id TEXT REFERENCES exercises(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS idx_reminders_exercise ON reminders(exercise_id);
  `,
];
