import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { getDb } from '../db/client';
import { syncNotifications } from './notifications';

/**
 * Nạp lại lịch thông báo khi app không được mở.
 *
 * Đây là lưới an toàn cho cửa sổ cuốn. iOS KHÔNG đảm bảo task nền chạy đúng
 * hẹn — hệ thống tự quyết dựa trên thói quen dùng app. Vì vậy đường chính vẫn
 * là nạp lại mỗi lần app lên foreground; cái này chỉ để đỡ thêm.
 */

export const SYNC_TASK_NAME = 'fitly-sync';

/** Khoảng cách tối thiểu giữa hai lần chạy, tính bằng PHÚT. */
const MINIMUM_INTERVAL_MINUTES = 60 * 6;

TaskManager.defineTask(SYNC_TASK_NAME, async () => {
  try {
    await syncNotifications(getDb());
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export type BackgroundSyncState = 'registered' | 'restricted' | 'error';

export async function registerBackgroundSync(): Promise<BackgroundSyncState> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) {
      // Người dùng đã tắt làm mới nền, hoặc máy đang tiết kiệm pin.
      return 'restricted';
    }

    const registered = await TaskManager.isTaskRegisteredAsync(SYNC_TASK_NAME);
    if (!registered) {
      await BackgroundTask.registerTaskAsync(SYNC_TASK_NAME, {
        minimumInterval: MINIMUM_INTERVAL_MINUTES,
      });
    }
    return 'registered';
  } catch {
    return 'error';
  }
}

export async function unregisterBackgroundSync(): Promise<void> {
  try {
    if (await TaskManager.isTaskRegisteredAsync(SYNC_TASK_NAME)) {
      await BackgroundTask.unregisterTaskAsync(SYNC_TASK_NAME);
    }
  } catch {
    // không sao
  }
}
