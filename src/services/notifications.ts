import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { SqlDriver } from '../db/driver';
import * as repo from '../data/repo';
import { DAY_MS, MINUTE_MS, formatDateTime } from '../domain/time';
import {
  estimateCoverageDays,
  planNotifications,
  type PlannedNotification,
} from './notification-plan';

/**
 * ĐỘNG CƠ THÔNG BÁO — rủi ro số 1 của dự án.
 *
 * Hai bài toán phải giải, đã phân tích trong SPEC.md:
 *
 * 1. iOS chỉ giữ được 64 thông báo đang chờ. Mỗi buổi tốn 3 slot (1 chính +
 *    2 nhắc lại) nên chỉ chứa nổi ~1.4 tuần. Giải bằng CỬA SỔ CUỐN 10 ngày,
 *    nạp lại mỗi lần mở app và trong background task.
 *
 * 2. Local notification không tự biết người dùng đã làm xong hay chưa. Nên ta
 *    đăng ký sẵn cả 3 lần, và khi bấm "Hoàn thành" thì HỦY các lần còn lại.
 *    Chạy được cả khi offline.
 */

/**
 * Android KHÔNG cho sửa âm thanh/độ quan trọng của channel sau khi đã tạo — chỉ
 * người dùng đổi được trong cài đặt hệ thống. Muốn đổi thì phải tạo channel MỚI.
 * Vì vậy id có hậu tố phiên bản; tăng nó mỗi khi cần đổi thuộc tính channel.
 *
 * v2: v1 lỡ đặt `sound: 'default'`, bị hiểu là tên file tùy chỉnh và thành câm.
 */
export const CHANNEL_ID = 'reminders-v2';
const LEGACY_CHANNEL_IDS = ['reminders'];
export const CATEGORY_ID = 'reminder-actions';

/** Cửa sổ cuốn: chỉ đăng ký thông báo cho ngần này ngày tới. */
export const ROLLING_WINDOW_DAYS = 10;
/** Số lần nhắc lại nếu chưa bấm hoàn thành. */
export const RETRY_COUNT = 2;
export const RETRY_INTERVAL_MIN = 20;

/**
 * Ngân sách slot. iOS chặn cứng ở 64 — chừa vài slot cho thông báo cảnh báo
 * cuối cửa sổ và cho sai số. Android không có giới hạn này nên nới rộng.
 */
const SLOT_BUDGET = Platform.OS === 'ios' ? 58 : 200;

const SLOTS_PER_OCCURRENCE = 1 + RETRY_COUNT;

export const ACTION_DONE = 'done';
export const ACTION_SNOOZE = 'snooze';
export const SNOOZE_MINUTES = 10;

export interface NotificationPayload {
  occurrenceId: string;
  reminderId: string;
  seq: number;
}

// ---------------------------------------------------------------------------
// Thiết lập
// ---------------------------------------------------------------------------

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function configureNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Nhắc nhở',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      // KHÔNG truyền `sound: 'default'` — expo-notifications hiểu chuỗi là TÊN FILE
      // âm thanh tùy chỉnh và sẽ báo lỗi "Custom sound 'default' not found".
      // Bỏ trống thì channel dùng âm mặc định của hệ thống, đúng ý muốn.
    });

    // Dọn channel cũ để người dùng không thấy hai mục trùng nhau trong cài đặt.
    for (const legacy of LEGACY_CHANNEL_IDS) {
      try {
        await Notifications.deleteNotificationChannelAsync(legacy);
      } catch {
        // Chưa từng tồn tại thì thôi.
      }
    }
  }

  // Nút bấm ngay trên thông báo. "Hoàn thành" là thứ hủy các lần nhắc lại.
  await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
    {
      identifier: ACTION_DONE,
      buttonTitle: 'Hoàn thành',
      options: { opensAppToForeground: false },
    },
    {
      identifier: ACTION_SNOOZE,
      buttonTitle: `Hoãn ${SNOOZE_MINUTES} phút`,
      options: { opensAppToForeground: false },
    },
  ]);
}

export async function ensurePermissions(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;

  const asked = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  });
  return asked.granted;
}

// ---------------------------------------------------------------------------
// Đồng bộ cửa sổ cuốn
// ---------------------------------------------------------------------------

export interface SyncResult {
  markedMissed: number;
  occurrencesCreated: number;
  scheduled: number;
  cancelled: number;
  budgetExhausted: boolean;
  windowEndsAt: number;
}

/**
 * Nạp lại toàn bộ lịch thông báo. Gọi mỗi lần app lên foreground và trong
 * background task. Idempotent — chạy bao nhiêu lần cũng cho cùng kết quả.
 */
export async function syncNotifications(db: SqlDriver): Promise<SyncResult> {
  const now = Date.now();
  const windowEnd = now + ROLLING_WINDOW_DAYS * DAY_MS;

  // 1. Buổi đã trôi qua mà chưa xác nhận → missed.
  const markedMissed = repo.markOverdueAsMissed(db, now);

  // 2. Sinh thêm buổi cho tới hết cửa sổ (dùng chung hàm với lúc tạo reminder).
  const occurrencesCreated = repo.extendOccurrences(db, windowEnd);

  // 3. Dọn các thông báo mồ côi: buổi đã xong/lỡ/bị xóa nhưng thông báo còn treo.
  const cancelled = await cancelStaleNotifications(db);

  // 4. Đăng ký thông báo cho các buổi chưa có, theo thứ tự thời gian.
  const pending = repo.occurrencesNeedingNotifications(db, now, windowEnd);
  const alreadyUsed = repo.allRegisteredNotifications(db).length;
  const budget = Math.max(SLOT_BUDGET - alreadyUsed, 0);

  const plan = planNotifications({
    occurrences: pending.map((o) => ({ id: o.id, scheduledAt: o.scheduledAt })),
    now,
    budget,
    retryCount: RETRY_COUNT,
    retryIntervalMin: RETRY_INTERVAL_MIN,
  });

  const byOccurrence = new Map<string, PlannedNotification[]>();
  for (const item of plan.planned) {
    const list = byOccurrence.get(item.occurrenceId) ?? [];
    list.push(item);
    byOccurrence.set(item.occurrenceId, list);
  }

  let scheduled = 0;
  for (const occurrence of pending) {
    const items = byOccurrence.get(occurrence.id);
    if (!items) continue;
    scheduled += await scheduleForOccurrence(db, occurrence, items);
  }
  const budgetExhausted = plan.budgetExhausted;

  // 5. Thông báo cảnh báo cuối cửa sổ — nếu người dùng không mở app 10 ngày
  //    liền thì đây là thứ duy nhất kéo họ quay lại. Giới hạn của iOS, không lách được.
  await scheduleWindowWarning(windowEnd);

  return { markedMissed, occurrencesCreated, scheduled, cancelled, budgetExhausted, windowEndsAt: windowEnd };
}

/** Đăng ký các thông báo đã được lập kế hoạch cho một buổi. Trả về số slot đã dùng. */
async function scheduleForOccurrence(
  db: SqlDriver,
  occurrence: repo.OccurrenceForNotification,
  items: PlannedNotification[],
): Promise<number> {
  let used = 0;

  for (const item of items) {
    const body =
      item.seq === 0
        ? bodyForOccurrence(occurrence)
        : `Bạn chưa xác nhận "${occurrence.title}". Nhắc lại lần ${item.seq}.`;

    const notificationId = await scheduleOne({
      title: occurrence.title,
      body,
      date: new Date(item.fireAt),
      payload: { occurrenceId: occurrence.id, reminderId: occurrence.reminderId, seq: item.seq },
      thumbUri: occurrence.thumbUri,
    });

    if (notificationId) {
      repo.recordNotification(db, occurrence.id, notificationId, item.seq, item.fireAt);
      used++;
    }
  }
  return used;
}

function bodyForOccurrence(o: repo.OccurrenceForNotification): string {
  const parts: string[] = [];
  if (o.durationMin) parts.push(`${o.durationMin} phút`);
  if (o.type === 'workout') parts.push('Tới giờ tập rồi');
  return parts.length > 0 ? parts.join(' · ') : 'Tới giờ rồi';
}

interface ScheduleOneInput {
  title: string;
  body: string;
  date: Date;
  payload: NotificationPayload;
  thumbUri?: string | null;
}

/**
 * Đặt một thông báo.
 *
 * Phần đính ảnh CHƯA kiểm chứng được trên máy thật (xem SPEC.md — expo-notifications
 * không expose BigPictureStyle của Android). Nên nếu đính ảnh làm hỏng việc đặt
 * lịch thì thử lại KHÔNG kèm ảnh — thà mất ảnh còn hơn mất thông báo.
 */
async function scheduleOne(input: ScheduleOneInput): Promise<string | null> {
  const content: Notifications.NotificationContentInput = {
    title: input.title,
    body: input.body,
    data: input.payload as unknown as Record<string, unknown>,
    categoryIdentifier: CATEGORY_ID,
    // `true` = âm mặc định hệ thống. Chuỗi ở đây bị hiểu là tên file tùy chỉnh.
    sound: true,
  };

  const trigger: Notifications.DateTriggerInput = {
    type: Notifications.SchedulableTriggerInputTypes.DATE,
    date: input.date,
    ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
  };

  // Chỉ iOS đọc `attachments`. Android cần BigPictureStyle mà expo-notifications
  // chưa expose — xem mục rủi ro trong SPEC.md.
  if (input.thumbUri && Platform.OS === 'ios') {
    try {
      return await Notifications.scheduleNotificationAsync({
        content: {
          ...content,
          attachments: [
            {
              identifier: `${input.payload.occurrenceId}-${input.payload.seq}`,
              url: input.thumbUri,
              type: 'public.jpeg',
            },
          ],
        },
        trigger,
      });
    } catch {
      // Ảnh hỏng thì thà mất ảnh còn hơn mất thông báo — đặt lại không kèm ảnh.
    }
  }

  try {
    return await Notifications.scheduleNotificationAsync({ content, trigger });
  } catch {
    return null;
  }
}

const WINDOW_WARNING_ID_KEY = 'window-warning-id';

/** Nhắc mở app trước khi lịch thông báo cạn. */
async function scheduleWindowWarning(windowEnd: number): Promise<void> {
  const fireAt = windowEnd - DAY_MS;
  if (fireAt <= Date.now()) return;

  try {
    await Notifications.scheduleNotificationAsync({
      identifier: WINDOW_WARNING_ID_KEY,
      content: {
        title: 'Mở app để cập nhật lịch nhắc',
        body: 'Lịch thông báo sắp hết. Mở app một lần là tự nạp tiếp.',
        sound: true,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(fireAt),
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
    });
  } catch {
    // không đặt được thì thôi, đây chỉ là lưới an toàn
  }
}

/** Hủy thông báo của các buổi không còn ở trạng thái chờ. */
async function cancelStaleNotifications(db: SqlDriver): Promise<number> {
  const stale = repo.staleNotificationOccurrences(db);
  let cancelled = 0;

  for (const occurrenceId of stale) {
    cancelled += await cancelForOccurrence(db, occurrenceId);
  }
  return cancelled;
}

/** Hủy mọi thông báo còn treo của một buổi. Đây là cơ chế "bấm xong thì im". */
export async function cancelForOccurrence(db: SqlDriver, occurrenceId: string): Promise<number> {
  const records = repo.notificationsForOccurrence(db, occurrenceId);
  for (const record of records) {
    try {
      await Notifications.cancelScheduledNotificationAsync(record.notificationId);
    } catch {
      // Thông báo đã kêu hoặc đã bị hủy — không sao.
    }
  }
  repo.clearNotificationsForOccurrence(db, occurrenceId);
  return records.length;
}

// ---------------------------------------------------------------------------
// Hành động của người dùng
// ---------------------------------------------------------------------------

/** Đánh dấu hoàn thành VÀ hủy các lần nhắc lại còn treo. */
export async function completeOccurrence(db: SqlDriver, occurrenceId: string): Promise<void> {
  repo.setOccurrenceStatus(db, occurrenceId, 'done');
  await cancelForOccurrence(db, occurrenceId);
}

/**
 * Xóa reminder KÈM hủy thông báo.
 *
 * Bắt buộc phải hủy trước khi xóa: cascade của SQLite dọn được bảng
 * notification_registry, nhưng thông báo đã đăng ký với hệ điều hành thì không —
 * chúng vẫn kêu cho một nhắc nhở không còn tồn tại.
 */
export async function deleteReminderWithNotifications(
  db: SqlDriver,
  reminderId: string,
): Promise<void> {
  for (const occurrence of repo.listOccurrencesForReminder(db, reminderId, 1000)) {
    await cancelForOccurrence(db, occurrence.id);
  }
  repo.deleteReminder(db, reminderId);
}

export async function skipOccurrence(db: SqlDriver, occurrenceId: string): Promise<void> {
  repo.setOccurrenceStatus(db, occurrenceId, 'skipped');
  await cancelForOccurrence(db, occurrenceId);
}

/** Hoãn: dời buổi và đặt lại toàn bộ thông báo cho nó. */
export async function snoozeOccurrence(
  db: SqlDriver,
  occurrenceId: string,
  minutes = SNOOZE_MINUTES,
): Promise<void> {
  await moveOccurrence(db, occurrenceId, Date.now() + minutes * MINUTE_MS);
}

/**
 * Dời một buổi sang thời điểm khác và đặt lại thông báo cho nó.
 *
 * Chỉ dời ĐÚNG buổi này, không đụng tới quy tắc lặp — các buổi khác giữ nguyên.
 * `rescheduled_from` giữ lại mốc gốc để sau còn truy được.
 */
export async function moveOccurrence(
  db: SqlDriver,
  occurrenceId: string,
  newTimestamp: number,
): Promise<void> {
  await cancelForOccurrence(db, occurrenceId);
  repo.rescheduleOccurrence(db, occurrenceId, newTimestamp);
  repo.setOccurrenceStatus(db, occurrenceId, 'pending');

  const occurrence = repo.occurrenceForNotification(db, occurrenceId);
  if (!occurrence) return;

  const plan = planNotifications({
    occurrences: [{ id: occurrence.id, scheduledAt: occurrence.scheduledAt }],
    now: Date.now(),
    budget: SLOTS_PER_OCCURRENCE,
    retryCount: RETRY_COUNT,
    retryIntervalMin: RETRY_INTERVAL_MIN,
  });
  await scheduleForOccurrence(db, occurrence, plan.planned);
}

/**
 * Nối các nút trên thông báo với hành động thật.
 * Trả về hàm gỡ listener.
 */
export function registerActionHandler(db: SqlDriver, onChange?: () => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as unknown as NotificationPayload;
    if (!data?.occurrenceId) return;

    const run = async () => {
      switch (response.actionIdentifier) {
        case ACTION_DONE:
          await completeOccurrence(db, data.occurrenceId);
          break;
        case ACTION_SNOOZE:
          await snoozeOccurrence(db, data.occurrenceId);
          break;
        default:
          return; // chạm vào thân thông báo → chỉ mở app
      }
      onChange?.();
    };

    void run();
  });

  return () => subscription.remove();
}

// ---------------------------------------------------------------------------
// Chẩn đoán — hiện trên màn Cài đặt
// ---------------------------------------------------------------------------

/**
 * Gửi một thông báo thử sau vài giây, qua ĐÚNG channel mà nhắc nhở thật dùng.
 *
 * Có mặt vì lý do rất thực tế: nhắc nhở thật có thể còn cách cả ngày, nên không
 * có cách nào biết âm thanh, rung hay giao diện có đúng không mà không phải chờ.
 * Trên các ROM hay can thiệp như MIUI, đây là cách duy nhất thử nhanh.
 *
 * Cố ý KHÔNG gắn categoryIdentifier: thông báo thử không có buổi tập thật nào
 * phía sau, nút "Hoàn thành" sẽ không làm được gì.
 */
export async function sendTestNotification(delaySeconds = 5): Promise<boolean> {
  const fireAt = new Date(Date.now() + delaySeconds * 1000);

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Thử thông báo Fitly',
        body: 'Nghe thấy tiếng và thấy rung nghĩa là mọi thứ đang hoạt động.',
        sound: true,
        vibrate: [0, 250, 250, 250],
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireAt,
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

export interface NotificationDiagnostics {
  permissionGranted: boolean;
  osScheduledCount: number;
  registeredCount: number;
  slotBudget: number;
  nextFireAt: number | null;
  nextFireLabel: string | null;
  windowDays: number;
  occurrencesPerWeek: number;
  /** Với tải hiện tại, lịch thông báo phủ được bao nhiêu ngày. */
  coverageDays: number;
  /** Tải đã vượt quá cửa sổ — cần nói thẳng với người dùng. */
  coverageShort: boolean;
}

export async function diagnostics(db: SqlDriver): Promise<NotificationDiagnostics> {
  const permission = await Notifications.getPermissionsAsync();
  const osScheduled = await Notifications.getAllScheduledNotificationsAsync();
  const registered = repo.allRegisteredNotifications(db);
  const next = registered.length > 0 ? registered[0].fireAt : null;

  const now = Date.now();
  const occurrencesPerWeek = repo.listOccurrencesBetween(db, now, now + 7 * DAY_MS).length;
  const coverageDays = estimateCoverageDays(occurrencesPerWeek, SLOT_BUDGET, RETRY_COUNT);

  return {
    permissionGranted: permission.granted,
    osScheduledCount: osScheduled.length,
    registeredCount: registered.length,
    slotBudget: SLOT_BUDGET,
    nextFireAt: next,
    nextFireLabel: next ? formatDateTime(next) : null,
    windowDays: ROLLING_WINDOW_DAYS,
    occurrencesPerWeek,
    coverageDays: Number.isFinite(coverageDays) ? Math.round(coverageDays * 10) / 10 : Infinity,
    coverageShort: coverageDays < ROLLING_WINDOW_DAYS,
  };
}

/** Dùng khi khôi phục dữ liệu hoặc khi lịch bị lệch — xóa sạch rồi nạp lại. */
export async function resetAllNotifications(db: SqlDriver): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  repo.clearAllNotifications(db);
  await syncNotifications(db);
}
