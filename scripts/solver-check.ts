/**
 * Kiểm tra solver bằng chính câu ví dụ gốc trong SPEC.md.
 * Chạy: npm run check:solver
 *
 * Đây là bài test có giá trị nhất của dự án — nếu nó hỏng thì phần "AI" của app
 * vô dụng, bất kể UI đẹp thế nào.
 */
import { solve, toBusyBlocks } from '../src/services/solver';
import { reminderSpecSchema } from '../src/domain/spec';
import { formatDateTime, formatWeekdays } from '../src/domain/time';

let failures = 0;

function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/** Thứ hai gần nhất kể từ mốc cố định, để test không phụ thuộc ngày chạy. */
const NOW = new Date(2026, 7, 17, 9, 0, 0); // T2 17/08/2026 09:00

function armDayAt(weekday: number, hhmm: string) {
  // Sinh 4 tuần buổi "Tập tay" vào thứ đã cho.
  const out: { scheduledAt: number; reminderId: string; title: string; tags: string[]; durationMin: number }[] = [];
  for (let week = 0; week < 4; week++) {
    const d = new Date(NOW);
    const delta = (weekday - NOW.getDay() + 7) % 7;
    d.setDate(d.getDate() + delta + week * 7);
    const [h, m] = hhmm.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    out.push({
      scheduledAt: d.getTime(),
      reminderId: 'r-arms',
      title: 'Tập tay',
      tags: ['workout', 'arms'],
      durationMin: 45,
    });
  }
  return out;
}

console.log('\n── Câu ví dụ gốc ──');
console.log('"tập chân 3 lần 1 tuần vào khoảng 22h và tránh các nhắc nhở tập tay có sẵn"\n');

const spec = reminderSpecSchema.parse({
  title: 'Tập chân',
  type: 'workout',
  tags: ['legs'],
  frequency: { kind: 'weekly_count', value: 3 },
  preferredWindow: { start: '21:30', end: '22:30' },
  durationMin: 45,
  constraints: [{ kind: 'avoid_same_day_tag', value: 'arms' }],
  confidence: 0.9,
  missing: [],
});

// Lịch tập tay có sẵn: T2 / T4 / T6 lúc 22:00
const busyRows = [...armDayAt(1, '22:00'), ...armDayAt(3, '22:00'), ...armDayAt(5, '22:00')];
const busy = toBusyBlocks(busyRows);

const result = solve({ spec, busy, now: NOW, horizonDays: 28 });

for (const opt of result.options) {
  console.log(`  [${opt.id}] ${opt.label}`);
  console.log(`        ${opt.reason}`);
  console.log(`        ${opt.occurrences.length} buổi, đầu tiên: ${formatDateTime(opt.occurrences[0])}`);
}
console.log('');

check('Sinh được ít nhất 2 phương án', result.options.length >= 2, `chỉ có ${result.options.length}`);

const best = result.options[0];
check(
  'Phương án tốt nhất né hết ngày tập tay (T2/T4/T6)',
  best && ![1, 3, 5].some((d) => best.weekdays.includes(d)),
  best ? `chọn ${formatWeekdays(best.weekdays)}` : 'không có phương án',
);
check('Phương án tốt nhất đúng 3 buổi/tuần', best?.weekdays.length === 3, `${best?.weekdays.length} ngày`);
check(
  'Giờ nằm trong khung 21:30–22:30',
  best && best.timeOfDay >= '21:30' && best.timeOfDay <= '22:30',
  best?.timeOfDay,
);
check('Phương án tốt nhất không có cảnh báo', best?.warnings.length === 0, best?.warnings.join('; '));
check('Có nêu rõ đã né được gì', (best?.avoided.length ?? 0) > 0);
check(
  'Các phương án khác nhau về bộ thứ trong tuần',
  new Set(result.options.map((o) => o.weekdays.join(','))).size === result.options.length,
);
check('Không xếp buổi nào vào quá khứ', result.options.every((o) => o.occurrences.every((t) => t >= NOW.getTime())));

// ---------------------------------------------------------------------------
console.log('\n── Trường hợp bất khả thi: 6 buổi/tuần nhưng phải né 3 ngày ──\n');

const hardSpec = reminderSpecSchema.parse({
  ...spec,
  frequency: { kind: 'weekly_count', value: 6 },
});
const hard = solve({ spec: hardSpec, busy, now: NOW, horizonDays: 28 });
console.log(`  problem: ${hard.problem ?? '(không có)'}\n`);
check('Nói rõ vướng ở đâu thay vì im lặng trả kết quả sai', Boolean(hard.problem));
check('Vẫn đưa ra phương án tốt nhất có thể', hard.options.length > 0);

// ---------------------------------------------------------------------------
console.log('\n── Không có gì để né ──\n');

const empty = solve({ spec, busy: [], now: NOW, horizonDays: 28 });
console.log(`  [${empty.options[0]?.id}] ${empty.options[0]?.label}`);
console.log(`        ${empty.options[0]?.reason}\n`);
check('Vẫn xếp được lịch khi chưa có nhắc nhở nào', empty.options.length >= 2);
check(
  'Nói rõ là chưa có gì để né, không im lặng',
  empty.options[0]?.avoided.some((a) => a.includes('Chưa có')) ?? false,
);

// ---------------------------------------------------------------------------
console.log(failures === 0 ? '\n✅ Solver đạt toàn bộ kiểm tra\n' : `\n❌ ${failures} kiểm tra thất bại\n`);
process.exit(failures === 0 ? 0 : 1);
