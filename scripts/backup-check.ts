/**
 * Kiểm tra sao lưu / khôi phục bằng hai database SQLite thật.
 * Chạy: npm run check:backup
 *
 * Đây là bài test có hậu quả cao nhất: nếu sai, người dùng chỉ phát hiện đúng
 * lúc họ cần dữ liệu nhất — sau khi đã đổi điện thoại.
 */
import { buildBackup, restoreBackup, schemaVersion } from '../src/data/backup-repo';
import * as repo from '../src/data/repo';
import { describeBackup, parseBackup, BACKUP_VERSION } from '../src/domain/backup-format';
import { runMigrations } from '../src/db/migrate';
import { generateOccurrences } from '../src/domain/recurrence';
import { reminderSpecSchema } from '../src/domain/spec';
import { DAY_MS } from '../src/domain/time';
import { createNodeDriver } from './node-driver';

let failures = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const NOW = new Date(2026, 7, 17, 9, 0, 0);

// ── Máy cũ: dựng dữ liệu thật ───────────────────────────────────────────────
const source = createNodeDriver();
runMigrations(source);

const spec = reminderSpecSchema.parse({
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

const occurrences = generateOccurrences(
  {
    frequencyKind: 'weekly_count',
    frequencyValue: 3,
    frequencyWeekdays: [2, 4, 6],
    scheduledTime: '22:00',
    startDate: '2026-08-17',
    endDate: null,
  },
  NOW,
  new Date(NOW.getTime() + 28 * DAY_MS),
);

const reminderId = repo.createReminder(source, {
  spec,
  weekdays: [2, 4, 6],
  scheduledTime: '22:00',
  occurrences,
  timezone: 'Asia/Ho_Chi_Minh',
});

const exerciseId = repo.upsertExercise(source, {
  name: 'Squat',
  muscleGroup: 'legs',
  defaultSets: 4,
  defaultReps: 8,
  notes: 'Lưng thẳng',
});
repo.linkExercise(source, reminderId, exerciseId);

const mediaId = repo.addMedia(source, {
  ownerType: 'exercise',
  ownerId: exerciseId,
  kind: 'video',
  localUri: 'file:///old-phone/squat.mp4',
  thumbUri: 'file:///old-phone/squat.jpg',
  bytes: 4_000_000,
});

repo.setSetting(source, 'onboarded', 'true');
const firstOccurrence = repo.listOccurrencesForReminder(source, reminderId)[0];
repo.setOccurrenceStatus(source, firstOccurrence.id, 'done');

// Sổ đăng ký thông báo — CỐ TÌNH tạo để kiểm tra nó KHÔNG được mang sang.
repo.recordNotification(source, firstOccurrence.id, 'os-notif-123', 0, Date.now());

console.log('\n── Xuất dữ liệu ──');

const backup = buildBackup(source, { [mediaId]: 'media/squat.mp4' });
console.log(`  ${describeBackup(backup)}`);

check('Ghi đúng phiên bản định dạng', backup.version === BACKUP_VERSION);
check('Ghi lại số migration của database', backup.schemaVersion === schemaVersion(source));
check('Có nhắc nhở', backup.tables.reminders.length === 1);
check('Có bài tập', backup.tables.exercises.length === 1);
check('Có media', backup.tables.media.length === 1);
check('Có cài đặt', backup.tables.settings.length === 1);
check('Có đủ buổi', backup.tables.occurrences.length === occurrences.length);
check('Có ràng buộc', backup.tables.constraints.length === 1);

// Đi qua JSON đúng như file thật.
const roundTripped = JSON.parse(JSON.stringify(backup));
const parsed = parseBackup(roundTripped);
check('Đọc lại được sau khi qua JSON', parsed.ok);

console.log('\n── Khôi phục sang máy mới ──');

const target = createNodeDriver();
runMigrations(target);

// Máy mới đã có sẵn dữ liệu rác — phải bị thay thế hoàn toàn.
repo.createReminder(target, {
  spec: reminderSpecSchema.parse({
    title: 'Rác cần bị xóa',
    type: 'generic',
    tags: [],
    frequency: { kind: 'daily' },
    preferredWindow: { start: '08:00', end: '08:00' },
    durationMin: 10,
    confidence: 1,
  }),
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  scheduledTime: '08:00',
  occurrences: [NOW.getTime() + DAY_MS],
  timezone: 'Asia/Ho_Chi_Minh',
});
check('Máy mới có sẵn 1 nhắc nhở rác', repo.listReminders(target).length === 1);

if (!parsed.ok) throw new Error('không parse được bản sao lưu');
const result = restoreBackup(target, parsed.backup);

console.log(`  chèn: ${Object.entries(result.inserted).map(([t, n]) => `${t}=${n}`).join(' ')}`);
check('Không có dòng nào bị bỏ', result.skipped === 0, `${result.skipped} dòng bị bỏ`);

const restored = repo.listReminders(target);
check('Dữ liệu rác đã bị thay thế hoàn toàn', restored.length === 1);
check('Nhắc nhở đúng là bản đã sao lưu', restored[0].title === 'Tập chân');
check('tags giữ nguyên', JSON.stringify(restored[0].tags) === '["legs"]');
check('frequencyWeekdays giữ nguyên', JSON.stringify(restored[0].frequencyWeekdays) === '[2,4,6]');
check('isActive vẫn là boolean sau khôi phục', restored[0].isActive === true);
check('Liên kết bài tập giữ nguyên', restored[0].exerciseId === exerciseId);

check(
  'Buổi tập giữ nguyên số lượng',
  repo.listOccurrencesForReminder(target, reminderId, 500).length === occurrences.length,
);
check(
  'Trạng thái đã hoàn thành giữ nguyên',
  repo.listOccurrencesForReminder(target, reminderId, 500).some((o) => o.status === 'done'),
);
check('Ràng buộc giữ nguyên', repo.listConstraints(target, reminderId).length === 1);
check('Bài tập giữ nguyên', repo.getExercise(target, exerciseId)?.name === 'Squat');
check('Media giữ nguyên', repo.listMedia(target, 'exercise', exerciseId).length === 1);
check('Cài đặt giữ nguyên', repo.getSetting(target, 'onboarded') === 'true');

console.log('\n── Sổ đăng ký thông báo phải sạch ──');

check(
  'KHÔNG mang id thông báo cũ sang máy mới',
  repo.allRegisteredNotifications(target).length === 0,
  `còn ${repo.allRegisteredNotifications(target).length} bản ghi`,
);
check(
  'Buổi tập được coi là chưa đặt thông báo, sẽ đặt lại',
  repo.occurrencesNeedingNotifications(target, NOW.getTime(), NOW.getTime() + 28 * DAY_MS).length > 0,
);

console.log('\n── File hỏng và file lạ ──');

check('Từ chối file không phải JSON hợp lệ', !parseBackup({ foo: 'bar' }).ok);
check('Từ chối file của app khác', !parseBackup({ ...roundTripped, app: 'app-khac' }).ok);

const tooNew = parseBackup({ ...roundTripped, version: BACKUP_VERSION + 1 });
check('Từ chối bản sao lưu của phiên bản app mới hơn', !tooNew.ok);
if (!tooNew.ok) {
  console.log(`  thông báo: ${tooNew.message}`);
  check('Nói rõ lý do thay vì báo lỗi chung chung', tooNew.message.includes('mới hơn'));
}

console.log('\n── Bản sao lưu cũ thiếu cột mới ──');

// Giả lập bản sao lưu tạo trước khi có migration 002 (chưa có exercise_id).
const legacy = JSON.parse(JSON.stringify(roundTripped));
legacy.tables.exercises = [];
legacy.tables.reminders = legacy.tables.reminders.map((row: Record<string, unknown>) => {
  const { exercise_id, ...rest } = row;
  return rest;
});

const legacyTarget = createNodeDriver();
runMigrations(legacyTarget);
const legacyParsed = parseBackup(legacy);
check('Chấp nhận bản sao lưu cũ', legacyParsed.ok);
if (legacyParsed.ok) {
  const legacyResult = restoreBackup(legacyTarget, legacyParsed.backup);
  check('Khôi phục được, không bỏ dòng nào', legacyResult.skipped === 0);
  const row = repo.listReminders(legacyTarget)[0];
  check('Nhắc nhở khôi phục đúng', row?.title === 'Tập chân');
  check('Cột mới nhận giá trị null, không làm hỏng khôi phục', row?.exerciseId === null);
}

console.log(failures === 0 ? '\n✅ Sao lưu / khôi phục đạt toàn bộ kiểm tra\n' : `\n❌ ${failures} kiểm tra thất bại\n`);
process.exit(failures === 0 ? 0 : 1);
