/**
 * Kiểm tra tầng dữ liệu bằng SQLite thật (in-memory qua node:sqlite).
 * Chạy: npm run check:repo
 *
 * Bài quan trọng nhất là ca cuối: tạo "Tập tay" vào DB thật, rồi bắt solver xếp
 * "Tập chân" dựa trên dữ liệu đọc ra từ DB đó — đúng luồng app sẽ chạy.
 */
import { runMigrations } from '../src/db/migrate';
import { reminderSpecSchema } from '../src/domain/spec';
import { generateOccurrences } from '../src/domain/recurrence';
import { DAY_MS, formatWeekdays } from '../src/domain/time';
import { solve, toBusyBlocks } from '../src/services/solver';
import * as repo from '../src/data/repo';
import { createNodeDriver } from './node-driver';

let failures = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const db = createNodeDriver();
runMigrations(db);

console.log('\n── Migration ──');
const tables = db
  .all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
  .map((t) => t.name)
  .filter((n) => !n.startsWith('sqlite_'));
console.log(`  bảng: ${tables.join(', ')}`);
check('Tạo đủ 8 bảng', tables.length === 8, `có ${tables.length}`);
check(
  'user_version chạy tới migration 2',
  (db.get<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0) === 2,
);
check(
  'Migration 002 thêm được cột exercise_id vào bảng đã có',
  db
    .all<{ name: string }>(`PRAGMA table_info(reminders);`)
    .some((c) => c.name === 'exercise_id'),
);

// Chạy lại phải không đổi gì — migration idempotent. Đây là điều kiện sống còn:
// migration chạy mỗi lần mở app.
runMigrations(db);
check(
  'Chạy migration lần hai không hỏng',
  (db.get<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0) === 2,
);

// ---------------------------------------------------------------------------
console.log('\n── Tạo reminder ──');

const NOW = new Date(2026, 7, 17, 9, 0, 0); // T2 17/08/2026

const armsSpec = reminderSpecSchema.parse({
  title: 'Tập tay',
  type: 'workout',
  tags: ['arms'],
  frequency: { kind: 'weekly_count', value: 3 },
  preferredWindow: { start: '21:30', end: '22:30' },
  durationMin: 45,
  startDate: '2026-08-17',
  confidence: 0.9,
});

const armsWeekdays = [1, 3, 5];
const armsOccurrences = generateOccurrences(
  {
    frequencyKind: 'weekly_count',
    frequencyValue: 3,
    frequencyWeekdays: armsWeekdays,
    scheduledTime: '22:00',
    startDate: '2026-08-17',
    endDate: null,
  },
  NOW,
  new Date(NOW.getTime() + 28 * DAY_MS),
);

const armsId = repo.createReminder(db, {
  spec: armsSpec,
  weekdays: armsWeekdays,
  scheduledTime: '22:00',
  occurrences: armsOccurrences,
  timezone: 'Asia/Ho_Chi_Minh',
});

check('Trả về id reminder', Boolean(armsId));
const loaded = repo.getReminder(db, armsId);
check('Đọc lại được reminder', loaded !== null);
check('tags parse đúng từ JSON', JSON.stringify(loaded?.tags) === '["arms"]', JSON.stringify(loaded?.tags));
check('frequencyWeekdays parse đúng', JSON.stringify(loaded?.frequencyWeekdays) === '[1,3,5]');
check('isActive là boolean chứ không phải số', loaded?.isActive === true, typeof loaded?.isActive);
check('scheduledTime lưu đúng', loaded?.scheduledTime === '22:00', loaded?.scheduledTime);
check('Sinh được occurrence', armsOccurrences.length === 12, `${armsOccurrences.length}`);
check(
  'Occurrence lưu vào DB đủ',
  repo.listOccurrencesForReminder(db, armsId).length === armsOccurrences.length,
);

// ---------------------------------------------------------------------------
console.log('\n── Cửa sổ cuốn (rolling window) ──');

const until = NOW.getTime() + 60 * DAY_MS;
const added = repo.extendOccurrences(db, until);
const afterFirst = repo.listOccurrencesForReminder(db, armsId, 500).length;
console.log(`  thêm ${added} buổi, tổng ${afterFirst}`);
check('Nạp thêm được buổi mới', added > 0);

const addedAgain = repo.extendOccurrences(db, until);
const afterSecond = repo.listOccurrencesForReminder(db, armsId, 500).length;
check('Gọi lần hai không tạo trùng', addedAgain === 0 && afterSecond === afterFirst, `thêm ${addedAgain}`);

// ---------------------------------------------------------------------------
console.log('\n── Trạng thái buổi tập ──');

const upcoming = repo.listUpcoming(db, NOW.getTime(), 5);
check('listUpcoming trả về buổi sắp tới', upcoming.length === 5);
check('Kèm được title từ bảng reminders', upcoming[0]?.title === 'Tập tay');
check('Kèm được tags đã parse', Array.isArray(upcoming[0]?.tags) && upcoming[0].tags[0] === 'arms');

repo.setOccurrenceStatus(db, upcoming[0].id, 'done');
const afterDone = repo.listOccurrencesForReminder(db, armsId, 500).find((o) => o.id === upcoming[0].id);
check('Đánh dấu hoàn thành', afterDone?.status === 'done');
check('Ghi lại thời điểm hoàn thành', typeof afterDone?.completedAt === 'number');

const missed = repo.markOverdueAsMissed(db, NOW.getTime() + 10 * DAY_MS);
check('Đánh dấu buổi quá hạn là missed', missed > 0, `${missed}`);

// ---------------------------------------------------------------------------
console.log('\n── Sổ đăng ký thông báo ──');

const target = repo.listUpcoming(db, NOW.getTime() + 20 * DAY_MS, 1)[0];
const needing = repo.occurrencesNeedingNotifications(db, target.scheduledAt - 1, target.scheduledAt + 1);
check('Tìm được buổi chưa có thông báo', needing.length === 1);

repo.recordNotification(db, target.id, 'notif-main', 0, target.scheduledAt);
repo.recordNotification(db, target.id, 'notif-retry-1', 1, target.scheduledAt + 900_000);
repo.recordNotification(db, target.id, 'notif-retry-2', 2, target.scheduledAt + 1_800_000);
check('Lưu 3 thông báo cho một buổi', repo.notificationsForOccurrence(db, target.id).length === 3);
check(
  'Buổi đã có thông báo thì không bị chọn lại',
  repo.occurrencesNeedingNotifications(db, target.scheduledAt - 1, target.scheduledAt + 1).length === 0,
);

repo.clearNotificationsForOccurrence(db, target.id);
check('Hủy hết thông báo của buổi đó', repo.notificationsForOccurrence(db, target.id).length === 0);

// ---------------------------------------------------------------------------
console.log('\n── Media ──');

const mediaId = repo.addMedia(db, {
  ownerType: 'reminder',
  ownerId: armsId,
  kind: 'video',
  localUri: 'file:///sandbox/curl.mp4',
  thumbUri: 'file:///sandbox/curl-thumb.jpg',
  durationMs: 45_000,
  bytes: 12_000_000,
});
repo.addMedia(db, {
  ownerType: 'reminder',
  ownerId: armsId,
  kind: 'image',
  localUri: 'file:///sandbox/form.jpg',
  bytes: 400_000,
});
const mediaList = repo.listMedia(db, 'reminder', armsId);
check('Lưu và đọc lại media', mediaList.length === 2);
check('sort_order tăng dần', mediaList[0].sortOrder === 0 && mediaList[1].sortOrder === 1);
check('Tổng dung lượng đúng', repo.totalMediaBytes(db) === 12_400_000, `${repo.totalMediaBytes(db)}`);
repo.deleteMedia(db, mediaId);
check('Xóa được media', repo.listMedia(db, 'reminder', armsId).length === 1);

// ---------------------------------------------------------------------------
console.log('\n── Luồng thật: solver đọc dữ liệu từ DB ──\n');

const legsSpec = reminderSpecSchema.parse({
  title: 'Tập chân',
  type: 'workout',
  tags: ['legs'],
  frequency: { kind: 'weekly_count', value: 3 },
  preferredWindow: { start: '21:30', end: '22:30' },
  durationMin: 45,
  constraints: [{ kind: 'avoid_same_day_tag', value: 'arms' }],
  startDate: '2026-08-17',
  confidence: 0.9,
});

// Đúng như app sẽ làm: đọc khoảng bận từ DB rồi đưa vào solver.
const busy = toBusyBlocks(repo.busyRowsBetween(db, NOW.getTime(), NOW.getTime() + 28 * DAY_MS));
const solved = solve({ spec: legsSpec, busy, now: NOW, horizonDays: 28 });

console.log(`  [${solved.options[0]?.id}] ${solved.options[0]?.label}`);
console.log(`        ${solved.options[0]?.reason}\n`);

check('Đọc được khoảng bận từ DB', busy.length > 0, `${busy.length} khối`);
check('Solver ra phương án từ dữ liệu DB thật', solved.options.length >= 2);
check(
  'Né đúng ngày tập tay đã lưu trong DB (T2/T4/T6)',
  ![1, 3, 5].some((d) => solved.options[0].weekdays.includes(d)),
  formatWeekdays(solved.options[0]?.weekdays ?? []),
);

// Lưu luôn phương án đã chọn, khép kín vòng.
const legsId = repo.createReminder(db, {
  spec: legsSpec,
  weekdays: solved.options[0].weekdays,
  scheduledTime: solved.options[0].timeOfDay,
  occurrences: solved.options[0].occurrences,
  timezone: 'Asia/Ho_Chi_Minh',
});
check('Lưu được phương án đã duyệt', repo.getReminder(db, legsId) !== null);
check('Ràng buộc được lưu kèm', repo.listConstraints(db, legsId).length === 1);
check('Danh sách có 2 nhắc nhở', repo.listReminders(db).length === 2);

const ctx = repo.existingContext(db);
check('Dựng được context cho AI', ctx.length === 2 && ctx.every((c) => c.weekdays.length === 3));

// ---------------------------------------------------------------------------
console.log('\n── Xóa dây chuyền ──');

repo.addMedia(db, {
  ownerType: 'reminder',
  ownerId: legsId,
  kind: 'image',
  localUri: 'file:///sandbox/squat.jpg',
  bytes: 100,
});
const beforeDelete = repo.listOccurrencesForReminder(db, legsId, 500).length;
repo.deleteReminder(db, legsId);
check('Reminder biến mất', repo.getReminder(db, legsId) === null);
check(
  'Occurrence bị xóa theo',
  repo.listOccurrencesForReminder(db, legsId, 500).length === 0,
  `trước đó có ${beforeDelete}`,
);
check('Ràng buộc bị xóa theo', repo.listConstraints(db, legsId).length === 0);
check('Media thành mồ côi, phát hiện được để dọn file', repo.orphanedMedia(db).length === 1);

// ---------------------------------------------------------------------------
console.log('\n── Thư viện bài tập ──');

const exerciseId = repo.upsertExercise(db, {
  name: 'Squat',
  muscleGroup: 'legs',
  notes: 'Lưng thẳng, gối không vượt mũi chân',
  defaultSets: 4,
  defaultReps: 8,
});
check('Tạo được bài tập', repo.getExercise(db, exerciseId)?.name === 'Squat');

repo.upsertExercise(db, { id: exerciseId, name: 'Back Squat', muscleGroup: 'legs', defaultSets: 5 });
const updated = repo.getExercise(db, exerciseId);
check('Sửa được bài tập qua cùng một hàm', updated?.name === 'Back Squat' && updated?.defaultSets === 5);

// Video minh họa gắn vào BÀI TẬP, không gắn vào nhắc nhở.
repo.addMedia(db, {
  ownerType: 'exercise',
  ownerId: exerciseId,
  kind: 'video',
  localUri: 'file:///sandbox/squat.mp4',
  thumbUri: 'file:///sandbox/squat-thumb.jpg',
  bytes: 5_000_000,
});

repo.linkExercise(db, armsId, exerciseId);
check('Liên kết bài tập vào nhắc nhở', repo.getReminder(db, armsId)?.exerciseId === exerciseId);
check('Truy được nhắc nhở nào đang dùng bài tập', repo.remindersUsingExercise(db, exerciseId).length === 1);

const merged = repo.mediaForReminder(db, armsId);
console.log(`  media hiển thị cho nhắc nhở: ${merged.map((m) => m.ownerType).join(', ')}`);
check(
  'Nhắc nhở thấy được cả media riêng lẫn media của bài tập',
  merged.length === 2 && merged.some((m) => m.ownerType === 'exercise'),
  `${merged.length} media`,
);
check('Media của chính nhắc nhở xếp trước', merged[0].ownerType === 'reminder');

const summary = repo.listExercises(db)[0];
check('Danh sách thư viện đếm đúng số media', summary.mediaCount === 1);
check('Danh sách thư viện có ảnh đại diện', summary.thumbUri !== null);
check('Danh sách thư viện đếm đúng số nhắc nhở đang dùng', summary.usedByCount === 1);

// Thông báo phải lấy được thumbnail từ bài tập liên kết.
const notifTarget = repo.listUpcoming(db, NOW.getTime() + 20 * DAY_MS, 1)[0];
const notifData = repo.occurrenceForNotification(db, notifTarget.id);
check(
  'Thông báo lấy được ảnh minh họa từ bài tập liên kết',
  notifData?.thumbUri !== null && notifData?.thumbUri !== undefined,
  String(notifData?.thumbUri),
);

// Xóa bài tập KHÔNG được xóa nhắc nhở theo.
repo.deleteExercise(db, exerciseId);
check('Xóa bài tập không làm mất nhắc nhở', repo.getReminder(db, armsId) !== null);
check('Liên kết được gỡ về null', repo.getReminder(db, armsId)?.exerciseId === null);
check(
  'Media của bài tập đã xóa thành mồ côi, phát hiện được',
  repo.orphanedMedia(db).some((m) => m.ownerType === 'exercise'),
);

// ---------------------------------------------------------------------------
const stats = repo.completionStats(db, 90);
console.log(`\n  thống kê 90 ngày: ${stats.done} xong / ${stats.missed} lỡ / ${stats.total} tổng`);

console.log(failures === 0 ? '\n✅ Tầng dữ liệu đạt toàn bộ kiểm tra\n' : `\n❌ ${failures} kiểm tra thất bại\n`);
process.exit(failures === 0 ? 0 : 1);
