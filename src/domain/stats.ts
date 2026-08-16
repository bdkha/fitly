import { DAY_MS, startOfDay, toDateKey } from './time';

/**
 * Thống kê và streak. Hàm thuần, không chạm database — nhờ vậy test được và
 * quy tắc tính streak nằm ở một chỗ duy nhất.
 */

export interface StatOccurrence {
  scheduledAt: number;
  status: string;
}

export interface StreakResult {
  /** Số ngày liên tiếp đang giữ được. */
  current: number;
  /** Chuỗi dài nhất từng đạt. */
  best: number;
  /** Hôm nay còn việc chưa xác nhận — chuỗi chưa bị tính là đứt. */
  todayPending: boolean;
}

/**
 * Quy tắc tính streak, chọn có chủ đích:
 *
 * - Ngày KHÔNG có buổi nào được xếp là ngày nghỉ → không cộng, cũng KHÔNG làm
 *   đứt chuỗi. Lịch "3 buổi/tuần" mà 4 ngày trống lại tính đứt thì vô lý.
 * - Ngày có buổi và làm xong ít nhất một buổi → cộng 1.
 * - Ngày có buổi mà không xong buổi nào → đứt chuỗi.
 * - HÔM NAY chưa xong nhưng vẫn còn buổi đang chờ → chưa tính là đứt, vì ngày
 *   chưa kết thúc.
 */
export function computeStreak(occurrences: StatOccurrence[], now = new Date()): StreakResult {
  const byDay = new Map<string, StatOccurrence[]>();
  for (const o of occurrences) {
    const key = toDateKey(new Date(o.scheduledAt));
    const list = byDay.get(key) ?? [];
    list.push(o);
    byDay.set(key, list);
  }

  const todayKey = toDateKey(now);
  const todayItems = byDay.get(todayKey) ?? [];
  const todayPending =
    todayItems.length > 0 &&
    !todayItems.some((o) => o.status === 'done') &&
    todayItems.some((o) => o.status === 'pending');

  // Chuỗi hiện tại: đếm ngược từ hôm nay.
  let current = 0;
  let cursor = startOfDay(now);
  if (todayPending) cursor = new Date(cursor.getTime() - DAY_MS); // ngày chưa xong thì xét từ hôm qua

  for (let step = 0; step < 400; step++) {
    const key = toDateKey(cursor);
    const items = byDay.get(key);
    if (items && items.length > 0) {
      if (items.some((o) => o.status === 'done')) current++;
      else break;
    }
    // Không có buổi nào → ngày nghỉ, đi tiếp.
    cursor = new Date(cursor.getTime() - DAY_MS);
  }

  // Chuỗi dài nhất: quét toàn bộ các ngày CÓ buổi, theo thứ tự thời gian.
  const activeDays = [...byDay.entries()]
    .filter(([, items]) => items.length > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));

  let best = 0;
  let run = 0;
  for (const [, items] of activeDays) {
    if (items.some((o) => o.status === 'done')) {
      run++;
      best = Math.max(best, run);
    } else if (items.some((o) => o.status === 'pending')) {
      // Buổi ở tương lai chưa tới lượt — không tính, cũng không làm đứt.
      continue;
    } else {
      run = 0;
    }
  }

  return { current, best: Math.max(best, current), todayPending };
}

export interface PeriodStats {
  total: number;
  done: number;
  missed: number;
  skipped: number;
  pending: number;
  /** Tỷ lệ hoàn thành trên các buổi ĐÃ tới lượt (không tính buổi tương lai). */
  completionRate: number;
}

export function summarize(occurrences: StatOccurrence[]): PeriodStats {
  const done = occurrences.filter((o) => o.status === 'done').length;
  const missed = occurrences.filter((o) => o.status === 'missed').length;
  const skipped = occurrences.filter((o) => o.status === 'skipped').length;
  const pending = occurrences.filter((o) => o.status === 'pending').length;

  // Mẫu số cố tình bỏ buổi tương lai và buổi bỏ qua có chủ đích — nếu tính vào
  // thì con số luôn xấu một cách vô nghĩa.
  const settled = done + missed;

  return {
    total: occurrences.length,
    done,
    missed,
    skipped,
    pending,
    completionRate: settled === 0 ? 0 : done / settled,
  };
}

/** Chia theo tuần để vẽ biểu đồ cột đơn giản. */
export function weeklyBuckets(
  occurrences: StatOccurrence[],
  weeks: number,
  now = new Date(),
): { weekStart: number; done: number; total: number }[] {
  const buckets: { weekStart: number; done: number; total: number }[] = [];
  const today = startOfDay(now);
  const offset = (today.getDay() + 6) % 7;
  const currentWeekStart = today.getTime() - offset * DAY_MS;

  for (let index = weeks - 1; index >= 0; index--) {
    const start = currentWeekStart - index * 7 * DAY_MS;
    const end = start + 7 * DAY_MS;
    const items = occurrences.filter((o) => o.scheduledAt >= start && o.scheduledAt < end);
    buckets.push({
      weekStart: start,
      done: items.filter((o) => o.status === 'done').length,
      total: items.filter((o) => o.status !== 'pending').length,
    });
  }
  return buckets;
}
