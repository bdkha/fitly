import type { ReminderRow } from '../db/types';
import { addDays, dateKeyAt, startOfDay, toDateKey } from './time';

/**
 * Sinh các buổi (occurrence) từ QUY TẮC của một reminder.
 *
 * Dùng ở hai chỗ: lúc tạo reminder, và lúc cửa sổ cuốn (rolling window) cần nạp
 * thêm buổi mới. Vì cùng một hàm nên lịch không bao giờ lệch giữa hai đường.
 *
 * Reminder đã được "vật chất hóa" khi tạo: `frequencyWeekdays` và `scheduledTime`
 * chứa lựa chọn cụ thể người dùng đã duyệt, nên việc sinh lại luôn cho kết quả
 * ổn định.
 */

export interface RecurrenceSource {
  frequencyKind: ReminderRow['frequencyKind'];
  frequencyValue: number | null;
  frequencyWeekdays: number[] | null;
  scheduledTime: string;
  startDate: string;
  endDate: string | null;
}

/** Trả về các mốc epoch ms trong khoảng [from, until]. */
export function generateOccurrences(
  rule: RecurrenceSource,
  from: Date,
  until: Date,
): number[] {
  const out: number[] = [];
  const startBound = dateKeyAt(rule.startDate, '00:00').getTime();
  const endBound = rule.endDate ? dateKeyAt(rule.endDate, '23:59').getTime() : Infinity;
  const fromMs = from.getTime();
  const untilMs = until.getTime();

  const push = (ts: number) => {
    if (ts < startBound || ts > endBound) return;
    if (ts < fromMs || ts > untilMs) return;
    out.push(ts);
  };

  if (rule.frequencyKind === 'once') {
    push(dateKeyAt(rule.startDate, rule.scheduledTime).getTime());
    return out;
  }

  if (rule.frequencyKind === 'interval_days') {
    const every = Math.max(rule.frequencyValue ?? 1, 1);
    const anchor = startOfDay(dateKeyAt(rule.startDate, '00:00'));
    // Nhảy thẳng tới chu kỳ đầu tiên nằm trong khoảng, thay vì lặp từ đầu —
    // reminder tạo từ một năm trước vẫn nhanh.
    const daysFromAnchor = Math.floor((startOfDay(from).getTime() - anchor.getTime()) / 86_400_000);
    const firstStep = Math.max(Math.ceil(daysFromAnchor / every), 0);
    for (let step = firstStep; ; step++) {
      const day = addDays(anchor, step * every);
      const ts = dateKeyAt(toDateKey(day), rule.scheduledTime).getTime();
      if (ts > untilMs || ts > endBound) break;
      push(ts);
    }
    return out;
  }

  // daily | weekly_days | weekly_count — tất cả đều đã quy về một bộ thứ trong tuần.
  const weekdays =
    rule.frequencyKind === 'daily'
      ? [0, 1, 2, 3, 4, 5, 6]
      : (rule.frequencyWeekdays ?? []);
  if (weekdays.length === 0) return out;

  const cursor = startOfDay(from);
  const totalDays = Math.ceil((untilMs - cursor.getTime()) / 86_400_000) + 1;
  for (let i = 0; i <= totalDays; i++) {
    const day = addDays(cursor, i);
    if (!weekdays.includes(day.getDay())) continue;
    push(dateKeyAt(toDateKey(day), rule.scheduledTime).getTime());
  }
  return out;
}

/** Mô tả quy tắc lặp bằng tiếng Việt, để hiện trên danh sách. */
export function describeRecurrence(rule: RecurrenceSource): string {
  const time = rule.scheduledTime;
  switch (rule.frequencyKind) {
    case 'once':
      return `Một lần, ${rule.startDate} lúc ${time}`;
    case 'daily':
      return `Hằng ngày lúc ${time}`;
    case 'interval_days':
      return `Cách ${rule.frequencyValue ?? 1} ngày, lúc ${time}`;
    case 'weekly_count':
    case 'weekly_days': {
      const days = rule.frequencyWeekdays ?? [];
      const labels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
      const list = [...days].sort((a, b) => a - b).map((d) => labels[d]).join('/');
      return `${list} lúc ${time}`;
    }
  }
}
