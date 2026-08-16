/**
 * Kiểu của các dòng dữ liệu, dạng camelCase như code app dùng.
 * DDL trong `migrations.ts` là nguồn sự thật cho database (snake_case);
 * repository chịu trách nhiệm đổi tên khi SELECT.
 */

export type ReminderType = 'generic' | 'workout';
export type FrequencyKind =
  | 'once'
  | 'daily'
  | 'weekly_count'
  | 'weekly_days'
  | 'interval_days';
export type OccurrenceStatus = 'pending' | 'done' | 'skipped' | 'missed';
export type MediaKind = 'image' | 'video';
export type MediaOwnerType = 'reminder' | 'exercise';

export interface ReminderRow {
  id: string;
  title: string;
  notes: string | null;
  type: ReminderType;
  /** Đã parse từ cột JSON `tags` */
  tags: string[];
  frequencyKind: FrequencyKind;
  frequencyValue: number | null;
  /** Đã parse từ cột JSON `frequency_weekdays` */
  frequencyWeekdays: number[] | null;
  windowStart: string;
  windowEnd: string;
  /** Giờ đã chốt sau khi người dùng duyệt phương án. */
  scheduledTime: string;
  durationMin: number;
  timezone: string;
  startDate: string;
  endDate: string | null;
  isActive: boolean;
  /** Liên kết tới bài tập trong thư viện, nếu có. */
  exerciseId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ExerciseRow {
  id: string;
  name: string;
  muscleGroup: string | null;
  notes: string | null;
  defaultSets: number | null;
  defaultReps: number | null;
  defaultWeightKg: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Bài tập kèm số liệu để hiển thị trên danh sách thư viện. */
export interface ExerciseSummary extends ExerciseRow {
  mediaCount: number;
  thumbUri: string | null;
  usedByCount: number;
}

export interface ConstraintRow {
  id: string;
  reminderId: string;
  kind: string;
  value: string;
}

export interface OccurrenceRow {
  id: string;
  reminderId: string;
  scheduledAt: number;
  status: OccurrenceStatus;
  completedAt: number | null;
  rescheduledFrom: number | null;
}

/** Occurrence kèm thông tin reminder — dạng dùng cho danh sách và cho solver. */
export interface OccurrenceWithReminder extends OccurrenceRow {
  title: string;
  type: ReminderType;
  tags: string[];
  durationMin: number;
}

export interface WorkoutDetailRow {
  reminderId: string;
  muscleGroup: string | null;
  sets: number | null;
  reps: number | null;
  weightKg: number | null;
}

export interface MediaRow {
  id: string;
  ownerType: MediaOwnerType;
  ownerId: string;
  kind: MediaKind;
  localUri: string;
  thumbUri: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  bytes: number | null;
  sortOrder: number;
  createdAt: number;
}

export interface NotificationRow {
  id: string;
  occurrenceId: string;
  notificationId: string;
  seq: number;
  fireAt: number;
}
