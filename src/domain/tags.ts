/**
 * Danh mục tag CỐ ĐỊNH.
 *
 * AI chỉ được chọn trong danh sách này, không được bịa tag mới. Đây là điều kiện
 * để ràng buộc kiểu "tránh các nhắc nhở tập tay" hoạt động được — nếu AI tự do
 * đặt tên tag thì "tay"/"arm"/"biceps" sẽ thành 3 tag khác nhau và không match.
 */

export const WORKOUT_TAGS = [
  'legs',
  'arms',
  'chest',
  'back',
  'shoulders',
  'core',
  'cardio',
  'fullbody',
] as const;

export const GENERIC_TAGS = [
  'health',
  'study',
  'work',
  'home',
  'personal',
] as const;

export const ALL_TAGS = [...WORKOUT_TAGS, ...GENERIC_TAGS] as const;

export type WorkoutTag = (typeof WORKOUT_TAGS)[number];
export type GenericTag = (typeof GENERIC_TAGS)[number];
export type Tag = (typeof ALL_TAGS)[number];

/** Nhãn tiếng Việt để hiển thị trên UI và trong lý do của solver. */
export const TAG_LABELS: Record<Tag, string> = {
  legs: 'Chân',
  arms: 'Tay',
  chest: 'Ngực',
  back: 'Lưng',
  shoulders: 'Vai',
  core: 'Bụng',
  cardio: 'Cardio',
  fullbody: 'Toàn thân',
  health: 'Sức khỏe',
  study: 'Học tập',
  work: 'Công việc',
  home: 'Việc nhà',
  personal: 'Cá nhân',
};

export function tagLabel(tag: string): string {
  return TAG_LABELS[tag as Tag] ?? tag;
}

export function isWorkoutTag(tag: string): tag is WorkoutTag {
  return (WORKOUT_TAGS as readonly string[]).includes(tag);
}
