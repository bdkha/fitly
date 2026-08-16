/**
 * Kiểm tra quy tắc tính streak.
 * Chạy: npm run check:stats
 *
 * Streak sai là kiểu lỗi âm thầm nhất: không crash, không báo gì, chỉ khiến
 * người dùng mất động lực vì con số vô lý.
 */
import { computeStreak, summarize, weeklyBuckets } from '../src/domain/stats';
import { DAY_MS } from '../src/domain/time';

let failures = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const NOW = new Date(2026, 7, 17, 12, 0, 0); // T2 17/08/2026, giữa trưa

/** Buổi tập cách hôm nay `daysAgo` ngày. */
function at(daysAgo: number, status: string) {
  return { scheduledAt: NOW.getTime() - daysAgo * DAY_MS, status };
}

console.log('\n── Streak cơ bản ──');

const simple = computeStreak([at(0, 'done'), at(1, 'done'), at(2, 'done')], NOW);
check('3 ngày liên tiếp đều xong → chuỗi 3', simple.current === 3, `${simple.current}`);

const broken = computeStreak([at(0, 'done'), at(1, 'missed'), at(2, 'done')], NOW);
check('Có ngày lỡ ở giữa → chuỗi chỉ tính tới đó', broken.current === 1, `${broken.current}`);

console.log('\n── Ngày nghỉ KHÔNG được làm đứt chuỗi ──');

// Lịch 3 buổi/tuần: T2, T4, T6 — các ngày khác trống hoàn toàn.
const restDays = computeStreak(
  [at(0, 'done'), at(2, 'done'), at(4, 'done'), at(7, 'done')],
  NOW,
);
console.log(`  lịch cách nhật, 4 buổi đều xong → chuỗi ${restDays.current}`);
check(
  'Ngày trống lịch không làm đứt chuỗi',
  restDays.current === 4,
  `${restDays.current} (nếu là 1 thì ngày nghỉ đang bị tính là đứt)`,
);

console.log('\n── Hôm nay chưa xong thì chưa tính là đứt ──');

const todayPending = computeStreak([at(0, 'pending'), at(1, 'done'), at(2, 'done')], NOW);
check('Vẫn giữ được chuỗi từ hôm qua', todayPending.current === 2, `${todayPending.current}`);
check('Có báo hôm nay còn việc đang chờ', todayPending.todayPending);

const todayMissed = computeStreak([at(0, 'missed'), at(1, 'done'), at(2, 'done')], NOW);
check('Nhưng hôm nay ĐÃ LỠ thì chuỗi đứt hẳn', todayMissed.current === 0, `${todayMissed.current}`);

console.log('\n── Buổi ở tương lai không ảnh hưởng ──');

const withFuture = computeStreak(
  [at(-3, 'pending'), at(-1, 'pending'), at(0, 'done'), at(1, 'done')],
  NOW,
);
check('Buổi tương lai đang chờ không làm đứt chuỗi', withFuture.current === 2, `${withFuture.current}`);

console.log('\n── Chuỗi dài nhất ──');

const best = computeStreak(
  [at(0, 'done'), at(1, 'missed'), at(2, 'done'), at(3, 'done'), at(4, 'done'), at(5, 'done')],
  NOW,
);
console.log(`  hiện tại ${best.current}, dài nhất ${best.best}`);
check('Nhớ được chuỗi dài nhất trong quá khứ', best.best === 4, `${best.best}`);
check('Chuỗi dài nhất không nhỏ hơn chuỗi hiện tại', best.best >= best.current);

console.log('\n── Không có dữ liệu ──');

const empty = computeStreak([], NOW);
check('Chuỗi bằng 0', empty.current === 0 && empty.best === 0);

console.log('\n── Tỷ lệ hoàn thành ──');

const stats = summarize([
  at(0, 'done'),
  at(1, 'done'),
  at(2, 'missed'),
  at(3, 'skipped'),
  { scheduledAt: NOW.getTime() + DAY_MS, status: 'pending' },
]);
console.log(`  ${stats.done} xong / ${stats.missed} lỡ / ${stats.skipped} bỏ qua / ${stats.pending} chờ`);
check('Đếm đúng từng trạng thái', stats.done === 2 && stats.missed === 1 && stats.skipped === 1);
check(
  'Tỷ lệ chỉ tính buổi đã tới lượt (2/3), không tính buổi tương lai và buổi bỏ qua',
  Math.abs(stats.completionRate - 2 / 3) < 0.001,
  stats.completionRate.toFixed(3),
);

const allPending = summarize([at(-1, 'pending'), at(-2, 'pending')]);
check('Chưa có buổi nào tới lượt → tỷ lệ 0, không chia cho 0', allPending.completionRate === 0);

console.log('\n── Chia theo tuần ──');

// NOW là thứ hai, nên 8 và 9 ngày trước rơi vào tuần cách đây HAI tuần
// (T7 08/08 và CN 09/08 đều thuộc tuần bắt đầu 03/08).
const buckets = weeklyBuckets([at(0, 'done'), at(8, 'done'), at(9, 'missed')], 3, NOW);
console.log(`  ${buckets.map((b) => `${b.done}/${b.total}`).join('  ')}`);
check('Trả về đúng 3 tuần, cũ nhất trước', buckets.length === 3);
check('Tuần hiện tại đếm đúng', buckets[2].done === 1 && buckets[2].total === 1);
check('Tuần cách đây 2 tuần gom đúng', buckets[0].done === 1 && buckets[0].total === 2);
check('Tuần ở giữa rỗng', buckets[1].total === 0);
check(
  'Các mốc tuần cách nhau đúng 7 ngày',
  buckets[1].weekStart - buckets[0].weekStart === 7 * DAY_MS &&
    buckets[2].weekStart - buckets[1].weekStart === 7 * DAY_MS,
);

console.log(failures === 0 ? '\n✅ Thống kê đạt toàn bộ kiểm tra\n' : `\n❌ ${failures} kiểm tra thất bại\n`);
process.exit(failures === 0 ? 0 : 1);
