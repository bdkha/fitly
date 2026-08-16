/**
 * Tiện ích thời gian. Toàn bộ app làm việc theo GIỜ ĐỊA PHƯƠNG của thiết bị —
 * nhắc nhở "22h" nghĩa là 22h ở nơi người dùng đang đứng, kể cả khi họ đi du lịch.
 * Timezone lúc tạo vẫn được lưu lại để sau này chẩn đoán nếu cần.
 */

export const WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;
export const WEEKDAY_LABELS_LONG = [
  'Chủ nhật',
  'Thứ hai',
  'Thứ ba',
  'Thứ tư',
  'Thứ năm',
  'Thứ sáu',
  'Thứ bảy',
] as const;

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Ho_Chi_Minh';
  } catch {
    return 'Asia/Ho_Chi_Minh';
  }
}

/** "22:30" → 1350 (số phút tính từ nửa đêm) */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** 1350 → "22:30". Tự bọc vòng qua 24h nếu tràn. */
export function minutesToHhmm(total: number): string {
  const wrapped = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Date → "YYYY-MM-DD" theo giờ địa phương (KHÔNG dùng toISOString — nó là UTC). */
export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** "2026-08-17" + "22:00" → Date theo giờ địa phương */
export function dateKeyAt(dateKey: string, hhmm: string): Date {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** "T2/T4/T6" */
export function formatWeekdays(days: readonly number[]): string {
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_LABELS[d])
    .join('/');
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "T4 20/08 lúc 22:00" */
export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${WEEKDAY_LABELS[d.getDay()]} ${day}/${month} lúc ${formatTime(ts)}`;
}

/**
 * Khoảng cách vòng tròn giữa các thứ trong tuần — dùng để chấm điểm độ "rải đều".
 * [1,3,5] → [2,2,3]; [1,2,3] → [1,1,5] (dồn cục, điểm kém).
 */
export function circularGaps(days: readonly number[]): number[] {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  if (sorted.length === 1) return [7];
  const gaps: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length];
    const gap = i === sorted.length - 1 ? next + 7 - sorted[i] : next - sorted[i];
    gaps.push(gap);
  }
  return gaps;
}

/** Điểm rải đều: 0 là hoàn hảo, càng lớn càng dồn cục. */
export function spreadPenalty(days: readonly number[]): number {
  const gaps = circularGaps(days);
  if (gaps.length <= 1) return 0;
  return Math.max(...gaps) - Math.min(...gaps);
}

export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}
