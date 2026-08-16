import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { getDb } from '../db/client';
import type { SqlDriver } from '../db/driver';
import { registerBackgroundSync, type BackgroundSyncState } from '../services/background';
import { cleanupOrphans } from '../services/media';
import {
  configureNotifications,
  ensurePermissions,
  registerActionHandler,
  syncNotifications,
  type SyncResult,
} from '../services/notifications';

/**
 * Trạng thái dùng chung của app.
 *
 * Hai việc quan trọng xảy ra ở đây:
 * 1. Khởi tạo một lần: migration, quyền thông báo, task nền, listener nút bấm.
 * 2. NẠP LẠI LỊCH mỗi lần app lên foreground — đây là đường chính giữ cho cửa
 *    sổ cuốn không bao giờ cạn, vì task nền của iOS không đảm bảo chạy.
 */

interface AppStateValue {
  db: SqlDriver;
  /** Tăng lên mỗi khi dữ liệu đổi — màn hình dùng nó làm dependency để đọc lại. */
  dataVersion: number;
  refresh: () => void;
  ready: boolean;
  permissionGranted: boolean;
  backgroundSync: BackgroundSyncState | null;
  lastSync: SyncResult | null;
  requestPermission: () => Promise<void>;
}

const AppDataContext = createContext<AppStateValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const db = useMemo(() => getDb(), []);
  const [dataVersion, setDataVersion] = useState(0);
  const [ready, setReady] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [backgroundSync, setBackgroundSync] = useState<BackgroundSyncState | null>(null);
  const [lastSync, setLastSync] = useState<SyncResult | null>(null);
  const syncing = useRef(false);

  const refresh = useCallback(() => setDataVersion((v) => v + 1), []);

  const runSync = useCallback(async () => {
    // Không cho hai lần đồng bộ chồng lên nhau — sẽ đăng ký trùng thông báo.
    if (syncing.current) return;
    syncing.current = true;
    try {
      const result = await syncNotifications(db);
      setLastSync(result);
      if (result.markedMissed > 0 || result.occurrencesCreated > 0 || result.scheduled > 0) {
        refresh();
      }
    } finally {
      syncing.current = false;
    }
  }, [db, refresh]);

  const requestPermission = useCallback(async () => {
    const granted = await ensurePermissions();
    setPermissionGranted(granted);
    if (granted) await runSync();
  }, [runSync]);

  // Khởi tạo một lần.
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      // Xóa reminder chỉ xóa bản ghi media, file trên đĩa vẫn nằm đó — dọn ở đây.
      cleanupOrphans(db);

      await configureNotifications();
      const granted = await ensurePermissions();
      if (cancelled) return;
      setPermissionGranted(granted);

      if (granted) {
        await runSync();
        setBackgroundSync(await registerBackgroundSync());
      }
      if (!cancelled) setReady(true);
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [runSync, db]);

  // Nút "Hoàn thành" / "Hoãn" ngay trên thông báo.
  useEffect(() => registerActionHandler(db, refresh), [db, refresh]);

  // Nạp lại lịch mỗi lần app quay lại foreground.
  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      if (next === 'active') {
        void runSync();
        refresh();
      }
    };
    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, [runSync, refresh]);

  const value = useMemo<AppStateValue>(
    () => ({
      db,
      dataVersion,
      refresh,
      ready,
      permissionGranted,
      backgroundSync,
      lastSync,
      requestPermission,
    }),
    [db, dataVersion, refresh, ready, permissionGranted, backgroundSync, lastSync, requestPermission],
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppState(): AppStateValue {
  const value = useContext(AppDataContext);
  if (!value) throw new Error('useAppState phải nằm trong AppStateProvider');
  return value;
}
