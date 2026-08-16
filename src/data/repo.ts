import type { SqlDriver } from '../db/driver';
import type {
  ConstraintRow,
  ExerciseRow,
  ExerciseSummary,
  MediaKind,
  MediaOwnerType,
  MediaRow,
  NotificationRow,
  OccurrenceRow,
  OccurrenceStatus,
  OccurrenceWithReminder,
  ReminderRow,
  WorkoutDetailRow,
} from '../db/types';
import { generateOccurrences } from '../domain/recurrence';
import type { ReminderSpec } from '../domain/spec';
import { DAY_MS } from '../domain/time';

/**
 * Toàn bộ truy cập database đi qua đây. SQL viết tay, đồng bộ, không ORM —
 * đổi lại tầng này test được bằng `node:sqlite` ngay trên máy dev.
 */

export function newId(prefix = ''): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}

// ---------------------------------------------------------------------------
// Reminder
// ---------------------------------------------------------------------------

const REMINDER_COLUMNS = `
  id, title, notes, type, tags,
  frequency_kind AS frequencyKind,
  frequency_value AS frequencyValue,
  frequency_weekdays AS frequencyWeekdays,
  window_start AS windowStart,
  window_end AS windowEnd,
  scheduled_time AS scheduledTime,
  duration_min AS durationMin,
  timezone,
  start_date AS startDate,
  end_date AS endDate,
  is_active AS isActive,
  exercise_id AS exerciseId,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

/** Dạng thô SQLite trả về, trước khi parse JSON và ép boolean. */
type RawReminder = Omit<ReminderRow, 'tags' | 'frequencyWeekdays' | 'isActive'> & {
  tags: string;
  frequencyWeekdays: string | null;
  isActive: number;
};

function parseJsonArray<T>(raw: string | null): T[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function hydrateReminder(raw: RawReminder): ReminderRow {
  return {
    ...raw,
    tags: parseJsonArray<string>(raw.tags) ?? [],
    frequencyWeekdays: parseJsonArray<number>(raw.frequencyWeekdays),
    isActive: raw.isActive === 1,
  };
}

export interface CreateReminderInput {
  spec: ReminderSpec;
  /** Bộ thứ trong tuần người dùng đã duyệt. */
  weekdays: number[];
  /** Giờ người dùng đã duyệt. */
  scheduledTime: string;
  /** Các buổi solver đã sinh, epoch ms. */
  occurrences: number[];
  timezone: string;
}

export function createReminder(db: SqlDriver, input: CreateReminderInput): string {
  const { spec, weekdays, scheduledTime, occurrences, timezone } = input;
  const id = newId('r-');
  const now = Date.now();

  db.transaction(() => {
    db.run(
      `INSERT INTO reminders (
        id, title, notes, type, tags,
        frequency_kind, frequency_value, frequency_weekdays,
        window_start, window_end, scheduled_time, duration_min,
        timezone, start_date, end_date, is_active, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        spec.title,
        spec.notes ?? null,
        spec.type,
        JSON.stringify(spec.tags),
        spec.frequency.kind,
        spec.frequency.value ?? null,
        JSON.stringify(weekdays),
        spec.preferredWindow.start,
        spec.preferredWindow.end,
        scheduledTime,
        spec.durationMin,
        timezone,
        spec.startDate ?? new Date(now).toISOString().slice(0, 10),
        spec.endDate ?? null,
        1,
        now,
        now,
      ],
    );

    for (const c of spec.constraints) {
      db.run(`INSERT INTO constraints (id, reminder_id, kind, value) VALUES (?,?,?,?)`, [
        newId('c-'),
        id,
        c.kind,
        c.value,
      ]);
    }

    for (const at of occurrences) {
      db.run(
        `INSERT INTO occurrences (id, reminder_id, scheduled_at, status) VALUES (?,?,?,'pending')`,
        [newId('o-'), id, at],
      );
    }
  });

  return id;
}

export function listReminders(db: SqlDriver, includeInactive = false): ReminderRow[] {
  const where = includeInactive ? '' : 'WHERE is_active = 1';
  return db
    .all<RawReminder>(`SELECT ${REMINDER_COLUMNS} FROM reminders ${where} ORDER BY created_at DESC`)
    .map(hydrateReminder);
}

export function getReminder(db: SqlDriver, id: string): ReminderRow | null {
  const raw = db.get<RawReminder>(`SELECT ${REMINDER_COLUMNS} FROM reminders WHERE id = ?`, [id]);
  return raw ? hydrateReminder(raw) : null;
}

export function deleteReminder(db: SqlDriver, id: string): void {
  // ON DELETE CASCADE lo phần occurrences/constraints/media/notification_registry.
  db.run(`DELETE FROM reminders WHERE id = ?`, [id]);
}

export function setReminderActive(db: SqlDriver, id: string, active: boolean): void {
  db.run(`UPDATE reminders SET is_active = ?, updated_at = ? WHERE id = ?`, [
    active ? 1 : 0,
    Date.now(),
    id,
  ]);
}

export function updateReminderNotes(db: SqlDriver, id: string, notes: string | null): void {
  db.run(`UPDATE reminders SET notes = ?, updated_at = ? WHERE id = ?`, [notes, Date.now(), id]);
}

export function listConstraints(db: SqlDriver, reminderId: string): ConstraintRow[] {
  return db.all<ConstraintRow>(
    `SELECT id, reminder_id AS reminderId, kind, value FROM constraints WHERE reminder_id = ?`,
    [reminderId],
  );
}

// ---------------------------------------------------------------------------
// Occurrence
// ---------------------------------------------------------------------------

const OCCURRENCE_JOIN = `
  SELECT o.id, o.reminder_id AS reminderId, o.scheduled_at AS scheduledAt,
         o.status, o.completed_at AS completedAt, o.rescheduled_from AS rescheduledFrom,
         r.title, r.type, r.tags AS tagsJson, r.duration_min AS durationMin
  FROM occurrences o
  JOIN reminders r ON r.id = o.reminder_id
`;

type RawOccurrenceJoin = Omit<OccurrenceWithReminder, 'tags'> & { tagsJson: string };

function hydrateOccurrence(raw: RawOccurrenceJoin): OccurrenceWithReminder {
  const { tagsJson, ...rest } = raw;
  return { ...rest, tags: parseJsonArray<string>(tagsJson) ?? [] };
}

export function listOccurrencesBetween(
  db: SqlDriver,
  from: number,
  to: number,
  onlyActive = true,
): OccurrenceWithReminder[] {
  const activeClause = onlyActive ? 'AND r.is_active = 1' : '';
  return db
    .all<RawOccurrenceJoin>(
      `${OCCURRENCE_JOIN} WHERE o.scheduled_at BETWEEN ? AND ? ${activeClause} ORDER BY o.scheduled_at ASC`,
      [from, to],
    )
    .map(hydrateOccurrence);
}

export function listUpcoming(db: SqlDriver, from: number, limit = 50): OccurrenceWithReminder[] {
  return db
    .all<RawOccurrenceJoin>(
      `${OCCURRENCE_JOIN} WHERE o.scheduled_at >= ? AND o.status = 'pending' AND r.is_active = 1
       ORDER BY o.scheduled_at ASC LIMIT ?`,
      [from, limit],
    )
    .map(hydrateOccurrence);
}

export function listOccurrencesForReminder(
  db: SqlDriver,
  reminderId: string,
  limit = 100,
): OccurrenceRow[] {
  return db.all<OccurrenceRow>(
    `SELECT id, reminder_id AS reminderId, scheduled_at AS scheduledAt, status,
            completed_at AS completedAt, rescheduled_from AS rescheduledFrom
     FROM occurrences WHERE reminder_id = ? ORDER BY scheduled_at DESC LIMIT ?`,
    [reminderId, limit],
  );
}

export function setOccurrenceStatus(
  db: SqlDriver,
  occurrenceId: string,
  status: OccurrenceStatus,
): void {
  db.run(`UPDATE occurrences SET status = ?, completed_at = ? WHERE id = ?`, [
    status,
    status === 'done' ? Date.now() : null,
    occurrenceId,
  ]);
}

export function rescheduleOccurrence(db: SqlDriver, occurrenceId: string, newAt: number): void {
  const current = db.get<{ scheduledAt: number; rescheduledFrom: number | null }>(
    `SELECT scheduled_at AS scheduledAt, rescheduled_from AS rescheduledFrom FROM occurrences WHERE id = ?`,
    [occurrenceId],
  );
  if (!current) return;
  db.run(`UPDATE occurrences SET scheduled_at = ?, rescheduled_from = ? WHERE id = ?`, [
    newAt,
    current.rescheduledFrom ?? current.scheduledAt,
    occurrenceId,
  ]);
}

/** Đánh dấu các buổi đã trôi qua mà chưa xác nhận là 'missed'. */
export function markOverdueAsMissed(db: SqlDriver, before: number): number {
  const stale = db.all<{ id: string }>(
    `SELECT id FROM occurrences WHERE status = 'pending' AND scheduled_at < ?`,
    [before],
  );
  if (stale.length > 0) {
    db.run(`UPDATE occurrences SET status = 'missed' WHERE status = 'pending' AND scheduled_at < ?`, [
      before,
    ]);
  }
  return stale.length;
}

/**
 * Bổ sung buổi mới cho tới `until`, sinh lại từ chính quy tắc của reminder.
 * Trái tim của cửa sổ cuốn — gọi mỗi lần mở app và trong background task.
 */
export function extendOccurrences(db: SqlDriver, until: number): number {
  const reminders = listReminders(db);
  const now = Date.now();
  let created = 0;

  db.transaction(() => {
    for (const r of reminders) {
      const last = db.get<{ maxAt: number | null }>(
        `SELECT MAX(scheduled_at) AS maxAt FROM occurrences WHERE reminder_id = ?`,
        [r.id],
      );
      const from = new Date(Math.max(last?.maxAt ? last.maxAt + 60_000 : now, now));
      if (from.getTime() >= until) continue;

      const generated = generateOccurrences(
        {
          frequencyKind: r.frequencyKind,
          frequencyValue: r.frequencyValue,
          frequencyWeekdays: r.frequencyWeekdays,
          scheduledTime: r.scheduledTime,
          startDate: r.startDate,
          endDate: r.endDate,
        },
        from,
        new Date(until),
      );

      for (const at of generated) {
        // Chống trùng: cùng reminder, cùng mốc thời gian thì bỏ qua.
        const existing = db.get<{ id: string }>(
          `SELECT id FROM occurrences WHERE reminder_id = ? AND scheduled_at = ?`,
          [r.id, at],
        );
        if (existing) continue;
        db.run(
          `INSERT INTO occurrences (id, reminder_id, scheduled_at, status) VALUES (?,?,?,'pending')`,
          [newId('o-'), r.id, at],
        );
        created++;
      }
    }
  });

  return created;
}

// ---------------------------------------------------------------------------
// Dữ liệu đầu vào cho solver và cho AI
// ---------------------------------------------------------------------------

/** Các khoảng đã bị chiếm, đưa thẳng vào solver. */
export function busyRowsBetween(db: SqlDriver, from: number, to: number) {
  return listOccurrencesBetween(db, from, to).map((o) => ({
    scheduledAt: o.scheduledAt,
    reminderId: o.reminderId,
    title: o.title,
    tags: o.tags,
    durationMin: o.durationMin,
  }));
}

/** Tóm tắt nhắc nhở đang có, gửi kèm cho Gemini để nó hiểu cần né cái gì. */
export function existingContext(db: SqlDriver) {
  return listReminders(db).map((r) => ({
    title: r.title,
    tags: r.tags,
    weekdays: r.frequencyWeekdays ?? [],
    timeOfDay: r.scheduledTime,
  }));
}

// ---------------------------------------------------------------------------
// Workout detail
// ---------------------------------------------------------------------------

export function getWorkoutDetail(db: SqlDriver, reminderId: string): WorkoutDetailRow | null {
  return db.get<WorkoutDetailRow>(
    `SELECT reminder_id AS reminderId, muscle_group AS muscleGroup, sets, reps, weight_kg AS weightKg
     FROM workout_details WHERE reminder_id = ?`,
    [reminderId],
  );
}

export function upsertWorkoutDetail(
  db: SqlDriver,
  detail: Partial<WorkoutDetailRow> & { reminderId: string },
): void {
  db.run(
    `INSERT INTO workout_details (reminder_id, muscle_group, sets, reps, weight_kg)
     VALUES (?,?,?,?,?)
     ON CONFLICT(reminder_id) DO UPDATE SET
       muscle_group = excluded.muscle_group,
       sets = excluded.sets,
       reps = excluded.reps,
       weight_kg = excluded.weight_kg`,
    [
      detail.reminderId,
      detail.muscleGroup ?? null,
      detail.sets ?? null,
      detail.reps ?? null,
      detail.weightKg ?? null,
    ],
  );
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export interface AddMediaInput {
  ownerType: MediaOwnerType;
  ownerId: string;
  kind: MediaKind;
  localUri: string;
  thumbUri?: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  bytes?: number | null;
}

export function addMedia(db: SqlDriver, input: AddMediaInput): string {
  const id = newId('m-');
  const next = db.get<{ maxOrder: number | null }>(
    `SELECT MAX(sort_order) AS maxOrder FROM media WHERE owner_type = ? AND owner_id = ?`,
    [input.ownerType, input.ownerId],
  );
  db.run(
    `INSERT INTO media (id, owner_type, owner_id, kind, local_uri, thumb_uri,
                        width, height, duration_ms, bytes, sort_order, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      input.ownerType,
      input.ownerId,
      input.kind,
      input.localUri,
      input.thumbUri ?? null,
      input.width ?? null,
      input.height ?? null,
      input.durationMs ?? null,
      input.bytes ?? null,
      (next?.maxOrder ?? -1) + 1,
      Date.now(),
    ],
  );
  return id;
}

export function listMedia(
  db: SqlDriver,
  ownerType: MediaOwnerType,
  ownerId: string,
): MediaRow[] {
  return db.all<MediaRow>(
    `SELECT id, owner_type AS ownerType, owner_id AS ownerId, kind,
            local_uri AS localUri, thumb_uri AS thumbUri, width, height,
            duration_ms AS durationMs, bytes, sort_order AS sortOrder, created_at AS createdAt
     FROM media WHERE owner_type = ? AND owner_id = ? ORDER BY sort_order ASC`,
    [ownerType, ownerId],
  );
}

export function getMedia(db: SqlDriver, id: string): MediaRow | null {
  return db.get<MediaRow>(
    `SELECT id, owner_type AS ownerType, owner_id AS ownerId, kind,
            local_uri AS localUri, thumb_uri AS thumbUri, width, height,
            duration_ms AS durationMs, bytes, sort_order AS sortOrder, created_at AS createdAt
     FROM media WHERE id = ?`,
    [id],
  );
}

export function deleteMedia(db: SqlDriver, id: string): void {
  db.run(`DELETE FROM media WHERE id = ?`, [id]);
}

/** Tổng dung lượng media, cho màn quản lý dung lượng. */
export function totalMediaBytes(db: SqlDriver): number {
  const row = db.get<{ total: number | null }>(`SELECT SUM(bytes) AS total FROM media`);
  return row?.total ?? 0;
}

/** Media trỏ tới owner không còn tồn tại — cần xóa file kèm theo. */
export function orphanedMedia(db: SqlDriver): MediaRow[] {
  return db.all<MediaRow>(
    `SELECT m.id, m.owner_type AS ownerType, m.owner_id AS ownerId, m.kind,
            m.local_uri AS localUri, m.thumb_uri AS thumbUri, m.width, m.height,
            m.duration_ms AS durationMs, m.bytes, m.sort_order AS sortOrder, m.created_at AS createdAt
     FROM media m
     WHERE (m.owner_type = 'reminder'
              AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.id = m.owner_id))
        OR (m.owner_type = 'exercise'
              AND NOT EXISTS (SELECT 1 FROM exercises e WHERE e.id = m.owner_id))`,
  );
}

// ---------------------------------------------------------------------------
// Sổ đăng ký thông báo — để hủy ĐÚNG các lần nhắc lại khi bấm Hoàn thành
// ---------------------------------------------------------------------------

export function recordNotification(
  db: SqlDriver,
  occurrenceId: string,
  notificationId: string,
  seq: number,
  fireAt: number,
): void {
  db.run(
    `INSERT INTO notification_registry (id, occurrence_id, notification_id, seq, fire_at)
     VALUES (?,?,?,?,?)`,
    [newId('n-'), occurrenceId, notificationId, seq, fireAt],
  );
}

export function notificationsForOccurrence(db: SqlDriver, occurrenceId: string): NotificationRow[] {
  return db.all<NotificationRow>(
    `SELECT id, occurrence_id AS occurrenceId, notification_id AS notificationId, seq, fire_at AS fireAt
     FROM notification_registry WHERE occurrence_id = ? ORDER BY seq ASC`,
    [occurrenceId],
  );
}

export function clearNotificationsForOccurrence(db: SqlDriver, occurrenceId: string): void {
  db.run(`DELETE FROM notification_registry WHERE occurrence_id = ?`, [occurrenceId]);
}

export function allRegisteredNotifications(db: SqlDriver): NotificationRow[] {
  return db.all<NotificationRow>(
    `SELECT id, occurrence_id AS occurrenceId, notification_id AS notificationId, seq, fire_at AS fireAt
     FROM notification_registry ORDER BY fire_at ASC`,
  );
}

export function clearAllNotifications(db: SqlDriver): void {
  db.run(`DELETE FROM notification_registry`);
}

/**
 * Occurrence kèm đủ thứ cần để dựng một thông báo, gồm cả ảnh đại diện.
 * Với video thì `thumbUri` là thumbnail — iOS hiện được video nhưng Android thì
 * không, nên luôn dùng thumbnail cho cả hai để nhất quán.
 */
export interface OccurrenceForNotification {
  id: string;
  reminderId: string;
  scheduledAt: number;
  title: string;
  type: string;
  durationMin: number;
  thumbUri: string | null;
}

const NOTIFICATION_OCCURRENCE_SELECT = `
  SELECT o.id, o.reminder_id AS reminderId, o.scheduled_at AS scheduledAt,
         r.title, r.type, r.duration_min AS durationMin,
         (SELECT COALESCE(m.thumb_uri, m.local_uri) FROM media m
           WHERE (m.owner_type = 'reminder' AND m.owner_id = r.id)
              OR (m.owner_type = 'exercise' AND m.owner_id = r.exercise_id)
           ORDER BY m.owner_type DESC, m.sort_order ASC LIMIT 1) AS thumbUri
  FROM occurrences o
  JOIN reminders r ON r.id = o.reminder_id
`;

/** Occurrence cần đặt thông báo: đang chờ, trong cửa sổ, chưa có bản ghi nào. */
export function occurrencesNeedingNotifications(
  db: SqlDriver,
  from: number,
  to: number,
): OccurrenceForNotification[] {
  return db.all<OccurrenceForNotification>(
    `${NOTIFICATION_OCCURRENCE_SELECT}
     WHERE o.status = 'pending' AND r.is_active = 1
       AND o.scheduled_at BETWEEN ? AND ?
       AND NOT EXISTS (SELECT 1 FROM notification_registry n WHERE n.occurrence_id = o.id)
     ORDER BY o.scheduled_at ASC`,
    [from, to],
  );
}

export function occurrenceForNotification(
  db: SqlDriver,
  occurrenceId: string,
): OccurrenceForNotification | null {
  return db.get<OccurrenceForNotification>(
    `${NOTIFICATION_OCCURRENCE_SELECT} WHERE o.id = ?`,
    [occurrenceId],
  );
}

/**
 * Buổi còn thông báo treo nhưng lẽ ra không nên: đã xong, đã bỏ qua, đã lỡ,
 * hoặc reminder đã bị tắt. Thông báo của chúng phải bị hủy.
 */
export function staleNotificationOccurrences(db: SqlDriver): string[] {
  return db
    .all<{ occurrenceId: string }>(
      `SELECT DISTINCT n.occurrence_id AS occurrenceId
       FROM notification_registry n
       JOIN occurrences o ON o.id = n.occurrence_id
       JOIN reminders r ON r.id = o.reminder_id
       WHERE o.status <> 'pending' OR r.is_active = 0`,
    )
    .map((row) => row.occurrenceId);
}

// ---------------------------------------------------------------------------
// Thư viện bài tập
// ---------------------------------------------------------------------------

const EXERCISE_COLUMNS = `
  id, name,
  muscle_group AS muscleGroup,
  notes,
  default_sets AS defaultSets,
  default_reps AS defaultReps,
  default_weight_kg AS defaultWeightKg,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

export interface UpsertExerciseInput {
  id?: string;
  name: string;
  muscleGroup?: string | null;
  notes?: string | null;
  defaultSets?: number | null;
  defaultReps?: number | null;
  defaultWeightKg?: number | null;
}

export function upsertExercise(db: SqlDriver, input: UpsertExerciseInput): string {
  const now = Date.now();
  if (input.id) {
    db.run(
      `UPDATE exercises SET name = ?, muscle_group = ?, notes = ?,
         default_sets = ?, default_reps = ?, default_weight_kg = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.name,
        input.muscleGroup ?? null,
        input.notes ?? null,
        input.defaultSets ?? null,
        input.defaultReps ?? null,
        input.defaultWeightKg ?? null,
        now,
        input.id,
      ],
    );
    return input.id;
  }

  const id = newId('e-');
  db.run(
    `INSERT INTO exercises (id, name, muscle_group, notes, default_sets, default_reps,
                            default_weight_kg, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      id,
      input.name,
      input.muscleGroup ?? null,
      input.notes ?? null,
      input.defaultSets ?? null,
      input.defaultReps ?? null,
      input.defaultWeightKg ?? null,
      now,
      now,
    ],
  );
  return id;
}

export function getExercise(db: SqlDriver, id: string): ExerciseRow | null {
  return db.get<ExerciseRow>(`SELECT ${EXERCISE_COLUMNS} FROM exercises WHERE id = ?`, [id]);
}

/** Danh sách thư viện, kèm ảnh đại diện và số nhắc nhở đang dùng. */
export function listExercises(db: SqlDriver): ExerciseSummary[] {
  return db.all<ExerciseSummary>(
    `SELECT ${EXERCISE_COLUMNS},
       (SELECT COUNT(*) FROM media m
         WHERE m.owner_type = 'exercise' AND m.owner_id = exercises.id) AS mediaCount,
       (SELECT COALESCE(m.thumb_uri, m.local_uri) FROM media m
         WHERE m.owner_type = 'exercise' AND m.owner_id = exercises.id
         ORDER BY m.sort_order ASC LIMIT 1) AS thumbUri,
       (SELECT COUNT(*) FROM reminders r WHERE r.exercise_id = exercises.id) AS usedByCount
     FROM exercises ORDER BY name COLLATE NOCASE ASC`,
  );
}

export function deleteExercise(db: SqlDriver, id: string): void {
  // ON DELETE SET NULL trên reminders.exercise_id: nhắc nhở vẫn còn, chỉ mất
  // phần minh họa.
  db.run(`DELETE FROM exercises WHERE id = ?`, [id]);
}

export function linkExercise(db: SqlDriver, reminderId: string, exerciseId: string | null): void {
  db.run(`UPDATE reminders SET exercise_id = ?, updated_at = ? WHERE id = ?`, [
    exerciseId,
    Date.now(),
    reminderId,
  ]);
}

export function remindersUsingExercise(db: SqlDriver, exerciseId: string): ReminderRow[] {
  return db
    .all<RawReminder>(`SELECT ${REMINDER_COLUMNS} FROM reminders WHERE exercise_id = ?`, [exerciseId])
    .map(hydrateReminder);
}

/**
 * Media hiển thị cho một nhắc nhở: media của chính nó, cộng media của bài tập
 * được liên kết. Nhờ vậy gắn video một lần ở thư viện là mọi nhắc nhở dùng bài
 * tập đó đều có.
 */
export function mediaForReminder(db: SqlDriver, reminderId: string): MediaRow[] {
  return db.all<MediaRow>(
    `SELECT m.id, m.owner_type AS ownerType, m.owner_id AS ownerId, m.kind,
            m.local_uri AS localUri, m.thumb_uri AS thumbUri, m.width, m.height,
            m.duration_ms AS durationMs, m.bytes, m.sort_order AS sortOrder,
            m.created_at AS createdAt
     FROM media m
     WHERE (m.owner_type = 'reminder' AND m.owner_id = ?)
        OR (m.owner_type = 'exercise'
            AND m.owner_id = (SELECT exercise_id FROM reminders WHERE id = ?))
     ORDER BY m.owner_type DESC, m.sort_order ASC`,
    [reminderId, reminderId],
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function getSetting(db: SqlDriver, key: string): string | null {
  return db.get<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, [key])?.value ?? null;
}

export function setSetting(db: SqlDriver, key: string, value: string): void {
  db.run(
    `INSERT INTO settings (key, value) VALUES (?,?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

// ---------------------------------------------------------------------------
// Thống kê (Giai đoạn 2, nhưng query rẻ nên để sẵn)
// ---------------------------------------------------------------------------

/** Dữ liệu thô cho streak và biểu đồ. Nhẹ, chỉ lấy 2 cột cần dùng. */
export function occurrencesForStats(
  db: SqlDriver,
  sinceDays = 180,
): { scheduledAt: number; status: string }[] {
  const since = Date.now() - sinceDays * DAY_MS;
  return db.all<{ scheduledAt: number; status: string }>(
    `SELECT scheduled_at AS scheduledAt, status FROM occurrences
     WHERE scheduled_at >= ? ORDER BY scheduled_at ASC`,
    [since],
  );
}

export function completionStats(db: SqlDriver, sinceDays = 30) {
  const since = Date.now() - sinceDays * DAY_MS;
  const row = db.get<{ done: number; missed: number; total: number }>(
    `SELECT
       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
       SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END) AS missed,
       COUNT(*) AS total
     FROM occurrences WHERE scheduled_at >= ? AND scheduled_at <= ?`,
    [since, Date.now()],
  );
  return { done: row?.done ?? 0, missed: row?.missed ?? 0, total: row?.total ?? 0 };
}
