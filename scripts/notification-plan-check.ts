/**
 * Kiểm tra phần toán ngân sách thông báo.
 * Chạy: npm run check:notifications
 *
 * Sai ở đây thì iOS lặng lẽ bỏ qua thông báo vượt 64 và app im ru — không có
 * lỗi nào để đọc. Nên phải test bằng số cụ thể.
 */
import { estimateCoverageDays, planNotifications } from '../src/services/notification-plan';

let failures = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const NOW = new Date(2026, 7, 17, 9, 0, 0).getTime();
const HOUR = 3_600_000;
const RETRY_COUNT = 2;
const RETRY_MIN = 20;

function makeOccurrences(count: number, startOffsetHours = 1) {
  return Array.from({ length: count }, (_, i) => ({
    id: `o-${i}`,
    scheduledAt: NOW + (startOffsetHours + i * 24) * HOUR,
  }));
}

console.log('\n── Trường hợp thường ──');

const normal = planNotifications({
  occurrences: makeOccurrences(5),
  now: NOW,
  budget: 58,
  retryCount: RETRY_COUNT,
  retryIntervalMin: RETRY_MIN,
});
check('5 buổi → 15 thông báo', normal.planned.length === 15, `${normal.planned.length}`);
check('Không cạn ngân sách', !normal.budgetExhausted);
check('Không bỏ buổi nào', normal.skippedOccurrences === 0);
check(
  'Mỗi buổi có đúng 1 lần chính (seq 0)',
  normal.planned.filter((p) => p.seq === 0).length === 5,
);
check(
  'Nhắc lại cách nhau đúng 20 phút',
  normal.planned[1].fireAt - normal.planned[0].fireAt === RETRY_MIN * 60_000,
);

console.log('\n── Cạn ngân sách (đây là bài toán 64 slot của iOS) ──');

const tight = planNotifications({
  occurrences: makeOccurrences(30),
  now: NOW,
  budget: 58,
  retryCount: RETRY_COUNT,
  retryIntervalMin: RETRY_MIN,
});
const scheduledOccurrences = new Set(tight.planned.map((p) => p.occurrenceId)).size;
console.log(`  30 buổi, ngân sách 58 → xếp được ${scheduledOccurrences} buổi (${tight.planned.length} slot)`);

check('Không vượt ngân sách', tight.planned.length <= 58, `${tight.planned.length}`);
check('Báo đúng là đã cạn', tight.budgetExhausted);
check('Xếp được 19 buổi (58 ÷ 3)', scheduledOccurrences === 19, `${scheduledOccurrences}`);
check('Đếm đúng số buổi bị bỏ', tight.skippedOccurrences === 11, `${tight.skippedOccurrences}`);

// Quy tắc quan trọng: đặt nguyên cụm hoặc không đặt gì.
const countsPerOccurrence = new Map<string, number>();
for (const p of tight.planned) {
  countsPerOccurrence.set(p.occurrenceId, (countsPerOccurrence.get(p.occurrenceId) ?? 0) + 1);
}
check(
  'Không có buổi nào bị xếp dở dang',
  [...countsPerOccurrence.values()].every((n) => n === 3),
  [...countsPerOccurrence.values()].filter((n) => n !== 3).join(','),
);
check(
  'Ưu tiên buổi gần nhất trước',
  tight.planned[0].occurrenceId === 'o-0' && !tight.planned.some((p) => p.occurrenceId === 'o-29'),
);

console.log('\n── Buổi đã trôi qua ──');

const past = planNotifications({
  occurrences: [
    { id: 'past', scheduledAt: NOW - 5 * HOUR },
    { id: 'future', scheduledAt: NOW + 5 * HOUR },
  ],
  now: NOW,
  budget: 58,
  retryCount: RETRY_COUNT,
  retryIntervalMin: RETRY_MIN,
});
check('Bỏ hẳn buổi đã trôi qua', !past.planned.some((p) => p.occurrenceId === 'past'));
check('Vẫn xếp buổi tương lai', past.planned.filter((p) => p.occurrenceId === 'future').length === 3);

console.log('\n── Buổi vừa mới qua, nhắc lại còn kịp ──');

// Buổi diễn ra 10 phút trước: lần chính đã lỡ, nhưng 2 lần nhắc lại (20p, 40p)
// vẫn còn ở tương lai — phải đặt được, và seq phải giữ đúng ý nghĩa.
const partial = planNotifications({
  occurrences: [{ id: 'just-passed', scheduledAt: NOW - 10 * 60_000 }],
  now: NOW,
  budget: 58,
  retryCount: RETRY_COUNT,
  retryIntervalMin: RETRY_MIN,
});
console.log(`  seq đặt được: ${partial.planned.map((p) => p.seq).join(', ')}`);
check('Vẫn đặt được 2 lần nhắc lại', partial.planned.length === 2, `${partial.planned.length}`);
check(
  'seq giữ đúng ý nghĩa (1 và 2, không tụt về 0)',
  partial.planned.map((p) => p.seq).join(',') === '1,2',
  partial.planned.map((p) => p.seq).join(','),
);

console.log('\n── Ngân sách bằng 0 ──');

const zero = planNotifications({
  occurrences: makeOccurrences(3),
  now: NOW,
  budget: 0,
  retryCount: RETRY_COUNT,
  retryIntervalMin: RETRY_MIN,
});
check('Không đặt gì', zero.planned.length === 0);
check('Báo cạn ngân sách', zero.budgetExhausted);

console.log('\n── Lịch thông báo phủ được bao nhiêu ngày ──\n');

for (const perWeek of [3, 7, 15, 21]) {
  const ios = estimateCoverageDays(perWeek, 58, RETRY_COUNT);
  const android = estimateCoverageDays(perWeek, 200, RETRY_COUNT);
  console.log(
    `  ${String(perWeek).padStart(2)} buổi/tuần → iOS ${ios.toFixed(1)} ngày, Android ${android.toFixed(1)} ngày`,
  );
}
console.log('');

check('1 nhắc nhở 3 buổi/tuần phủ quá 10 ngày trên iOS', estimateCoverageDays(3, 58, RETRY_COUNT) > 10);
check(
  'Tải nặng (15 buổi/tuần) KHÔNG phủ nổi 10 ngày trên iOS — cần cảnh báo người dùng',
  estimateCoverageDays(15, 58, RETRY_COUNT) < 10,
  `${estimateCoverageDays(15, 58, RETRY_COUNT).toFixed(1)} ngày`,
);

console.log(failures === 0 ? '✅ Toán ngân sách thông báo đạt toàn bộ kiểm tra\n' : `❌ ${failures} kiểm tra thất bại\n`);
process.exit(failures === 0 ? 0 : 1);
