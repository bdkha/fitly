/**
 * Phần TÍNH TOÁN thuần của động cơ thông báo — cố ý không import expo-notifications
 * để test được trên máy dev.
 *
 * Đây là chỗ dễ sai và hậu quả nặng nhất: tính sai ngân sách thì iOS lặng lẽ
 * bỏ qua các thông báo vượt 64, và app im ru mà không báo lỗi gì.
 */

export interface PlannableOccurrence {
  id: string;
  scheduledAt: number;
}

export interface PlannedNotification {
  occurrenceId: string;
  seq: number;
  fireAt: number;
}

export interface PlanInput {
  occurrences: PlannableOccurrence[];
  now: number;
  /** Số slot còn trống. */
  budget: number;
  retryCount: number;
  retryIntervalMin: number;
}

export interface PlanOutput {
  planned: PlannedNotification[];
  /** Có buổi nào phải bỏ vì hết slot không — UI cần biết để cảnh báo. */
  budgetExhausted: boolean;
  /** Số buổi bị bỏ lại. */
  skippedOccurrences: number;
}

const MINUTE_MS = 60_000;

export function planNotifications(input: PlanInput): PlanOutput {
  const { occurrences, now, budget, retryCount, retryIntervalMin } = input;
  const planned: PlannedNotification[] = [];
  let remaining = budget;
  let skippedOccurrences = 0;
  let budgetExhausted = false;

  // Theo thứ tự thời gian: buổi gần nhất được ưu tiên slot.
  const sorted = [...occurrences].sort((a, b) => a.scheduledAt - b.scheduledAt);

  for (const occurrence of sorted) {
    // Các mốc còn ở tương lai của buổi này.
    const fireTimes: number[] = [];
    for (let seq = 0; seq <= retryCount; seq++) {
      const fireAt = occurrence.scheduledAt + seq * retryIntervalMin * MINUTE_MS;
      if (fireAt > now) fireTimes.push(fireAt);
    }

    if (fireTimes.length === 0) continue; // đã trôi qua hoàn toàn

    // Đặt nguyên cụm hoặc không đặt gì: đặt được lần nhắc lại mà thiếu lần
    // chính thì vô nghĩa.
    if (fireTimes.length > remaining) {
      budgetExhausted = true;
      skippedOccurrences++;
      continue;
    }

    fireTimes.forEach((fireAt, index) => {
      planned.push({
        occurrenceId: occurrence.id,
        // seq giữ đúng ý nghĩa gốc: 0 là chính, 1..n là nhắc lại. Nếu lần chính
        // đã trôi qua thì lần nhắc lại đầu tiên vẫn mang seq của chính nó.
        seq: retryCount + 1 - fireTimes.length + index,
        fireAt,
      });
    });
    remaining -= fireTimes.length;
  }

  return { planned, budgetExhausted, skippedOccurrences };
}

/** Bao nhiêu ngày lịch thông báo phủ được với ngân sách hiện có. */
export function estimateCoverageDays(
  occurrencesPerWeek: number,
  budget: number,
  retryCount: number,
): number {
  const slotsPerOccurrence = 1 + retryCount;
  if (occurrencesPerWeek <= 0 || slotsPerOccurrence <= 0) return Infinity;
  const occurrencesAffordable = Math.floor(budget / slotsPerOccurrence);
  return (occurrencesAffordable / occurrencesPerWeek) * 7;
}
