import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { Banner, Button, Card, Chip, Divider, SectionHeader, Txt } from '@/components/ui';
import { estimateBackupSize, exportBackup, importBackup, shareBackup } from '@/services/backup';
import { DEFAULT_MODEL } from '@/services/gemini';
import { formatBytes } from '@/services/media';
import {
  diagnostics,
  resetAllNotifications,
  sendTestNotification,
  type NotificationDiagnostics,
} from '@/services/notifications';
import { getApiKey, getModel, maskKey, setApiKey, setModel } from '@/services/secrets';
import { useAppState } from '@/state/app-state';
import { radius, spacing, useTheme } from '@/theme';

/**
 * Mở thẳng màn "Báo thức & nhắc nhở" của hệ thống.
 *
 * Vì sao cần: expo-notifications ÂM THẦM hạ cấp sang báo thức không chính xác khi
 * thiếu quyền SCHEDULE_EXACT_ALARM (xem ExpoSchedulingDelegate.setupAlarm) — không
 * lỗi, không log, chỉ là nhắc nhở bị trễ.
 *
 * Đo trên Xiaomi/Android 15 thì quyền được cấp SẴN (`appops` trả về `allow`), nên
 * đừng giả định là luôn bị từ chối — hành vi khác nhau giữa các ROM. Không có API
 * JS nào hỏi được trạng thái, nên chỉ còn cách mở màn hệ thống cho người dùng tự xem.
 */
async function openExactAlarmSettings(): Promise<void> {
  try {
    await Linking.sendIntent('android.settings.REQUEST_SCHEDULE_EXACT_ALARM');
  } catch {
    // Máy không có màn hình đó (Android 11 trở xuống, hoặc ROM tùy biến).
    await Linking.openSettings();
  }
}

export default function SettingsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { db, permissionGranted, requestPermission, backgroundSync, dataVersion, refresh } =
    useAppState();

  const [keyInput, setKeyInput] = useState('');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [modelInput, setModelInput] = useState(DEFAULT_MODEL);
  const [saved, setSaved] = useState(false);
  const [diag, setDiag] = useState<NotificationDiagnostics | null>(null);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    void (async () => {
      setSavedKey(await getApiKey());
      setModelInput((await getModel()) ?? DEFAULT_MODEL);
    })();
  }, []);

  useEffect(() => {
    void diagnostics(db).then(setDiag);
  }, [db, dataVersion, permissionGranted]);

  const saveKey = useCallback(async () => {
    await setApiKey(keyInput);
    await setModel(modelInput.trim() || DEFAULT_MODEL);
    setSavedKey(await getApiKey());
    setKeyInput('');
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }, [keyInput, modelInput]);

  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backupMessage, setBackupMessage] = useState<{
    text: string;
    tone: 'success' | 'warning' | 'danger';
  } | null>(null);
  const sizeEstimate = useMemo(() => estimateBackupSize(db), [db, dataVersion]);

  const doExport = useCallback(async () => {
    setExporting(true);
    setBackupMessage(null);
    try {
      const result = await exportBackup(db);
      if (!result.ok) {
        setBackupMessage({ text: result.message, tone: 'danger' });
        return;
      }
      const shared = await shareBackup(result.uri);
      setBackupMessage({
        text: shared
          ? `Đã tạo gói ${formatBytes(result.bytes)}. Chọn nơi lưu ở hộp thoại vừa mở.`
          : `Đã tạo gói ${formatBytes(result.bytes)} tại ${result.uri}`,
        tone: 'success',
      });
    } finally {
      setExporting(false);
    }
  }, [db]);

  const doImport = useCallback(() => {
    Alert.alert(
      'Thay thế toàn bộ dữ liệu?',
      'Mọi nhắc nhở, lịch sử và ảnh/video hiện có sẽ bị xóa và thay bằng nội dung trong file sao lưu. Không hoàn tác được.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Chọn file',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setImporting(true);
              setBackupMessage(null);
              try {
                const result = await importBackup(db);
                if (!result.ok) {
                  if (result.reason !== 'cancelled') {
                    setBackupMessage({ text: result.message, tone: 'danger' });
                  }
                  return;
                }
                await resetAllNotifications(db);
                refresh();
                setBackupMessage({
                  text:
                    `Đã khôi phục: ${result.summary}. ${result.mediaRestored} file media.` +
                    (result.mediaMissing > 0
                      ? ` ${result.mediaMissing} media thiếu file đã bị bỏ.`
                      : ''),
                  tone: result.mediaMissing > 0 ? 'warning' : 'success',
                });
              } finally {
                setImporting(false);
              }
            })();
          },
        },
      ],
    );
  }, [db, refresh]);

  const [testSent, setTestSent] = useState(false);

  const doTest = useCallback(async () => {
    const ok = await sendTestNotification(5);
    setTestSent(true);
    setBackupMessage(
      ok
        ? { text: 'Đã hẹn thông báo thử sau 5 giây. Thoát app ra màn hình chính để thấy rõ nhất.', tone: 'success' }
        : { text: 'Không gửi được thông báo thử. Kiểm tra quyền thông báo ở trên.', tone: 'danger' },
    );
    setTimeout(() => setTestSent(false), 8000);
  }, []);

  const doReset = useCallback(async () => {
    setResetting(true);
    try {
      await resetAllNotifications(db);
      setDiag(await diagnostics(db));
    } finally {
      setResetting(false);
    }
  }, [db]);

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {/* ------------------------------------------------------------------ */}
      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Gemini API key" />
        <Card style={{ gap: spacing.md }}>
          {savedKey ? (
            <View style={styles.savedRow}>
              <Chip label={`Đã lưu ${maskKey(savedKey)}`} tone="success" icon="checkmark-circle" />
            </View>
          ) : (
            <Txt variant="caption" color="textMuted">
              Chưa có key. Lấy miễn phí ở Google AI Studio (aistudio.google.com).
            </Txt>
          )}

          <TextInput
            value={keyInput}
            onChangeText={setKeyInput}
            placeholder={savedKey ? 'Nhập key mới để thay' : 'Dán API key vào đây'}
            placeholderTextColor={colors.textFaint}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Gemini API key"
            style={[
              styles.input,
              { color: colors.text, backgroundColor: colors.surfaceAlt, borderColor: colors.border },
            ]}
          />

          <TextInput
            value={modelInput}
            onChangeText={setModelInput}
            placeholder={DEFAULT_MODEL}
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Tên model"
            style={[
              styles.input,
              { color: colors.text, backgroundColor: colors.surfaceAlt, borderColor: colors.border },
            ]}
          />

          <Button
            label={saved ? 'Đã lưu' : 'Lưu'}
            icon={saved ? 'checkmark' : undefined}
            onPress={saveKey}
            disabled={keyInput.trim().length === 0 && modelInput === DEFAULT_MODEL}
            fullWidth
          />

          <Txt variant="caption" color="textFaint">
            Key nằm trong keychain của hệ điều hành, không nằm trong dữ liệu app và không có trong
            bản export.
          </Txt>
        </Card>
      </View>

      {/* ------------------------------------------------------------------ */}
      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Nội dung" />
        <Card padded={false}>
          <Pressable
            onPress={() => router.push('/exercises')}
            accessibilityRole="button"
            accessibilityLabel="Mở thư viện bài tập"
            style={({ pressed }) => [styles.linkRow, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="barbell-outline" size={20} color={colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Txt variant="body">Thư viện bài tập</Txt>
              <Txt variant="caption" color="textFaint">
                Lưu video minh họa một lần, dùng lại cho nhiều nhắc nhở
              </Txt>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Pressable>
        </Card>
      </View>

      {/* ------------------------------------------------------------------ */}
      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Thông báo" />

        {!permissionGranted ? (
          <Banner
            tone="danger"
            icon="notifications-off-outline"
            title="Chưa có quyền thông báo"
            body="App không nhắc được gì cho tới khi bạn cấp quyền."
            action={
              <View style={{ marginTop: spacing.sm }}>
                <Button label="Cấp quyền" variant="secondary" onPress={requestPermission} />
              </View>
            }
          />
        ) : null}

        {diag?.coverageShort ? (
          <Banner
            tone="warning"
            icon="warning-outline"
            title={`Lịch thông báo chỉ phủ được ${diag.coverageDays} ngày`}
            body={`Bạn có ${diag.occurrencesPerWeek} buổi trong tuần tới. ${
              Platform.OS === 'ios'
                ? 'iOS chỉ giữ tối đa 64 thông báo đang chờ.'
                : 'Vượt ngân sách thông báo.'
            } Mở app thường xuyên hơn, hoặc bớt nhắc nhở.`}
          />
        ) : null}

        <Card padded={false}>
          <DiagRow label="Quyền thông báo" value={diag?.permissionGranted ? 'Đã cấp' : 'Chưa cấp'} />
          <Divider />
          <DiagRow
            label="Đang chờ trong hệ thống"
            value={diag ? `${diag.osScheduledCount} / ${diag.slotBudget}` : '…'}
          />
          <Divider />
          <DiagRow label="Cửa sổ cuốn" value={diag ? `${diag.windowDays} ngày` : '…'} />
          <Divider />
          <DiagRow
            label="Phủ được"
            value={diag ? (Number.isFinite(diag.coverageDays) ? `${diag.coverageDays} ngày` : '—') : '…'}
          />
          <Divider />
          <DiagRow label="Nhắc kế tiếp" value={diag?.nextFireLabel ?? 'Chưa có'} />
          <Divider />
          <DiagRow
            label="Đồng bộ nền"
            value={
              backgroundSync === 'registered'
                ? 'Đang bật'
                : backgroundSync === 'restricted'
                  ? 'Bị hệ thống chặn'
                  : backgroundSync === 'error'
                    ? 'Lỗi'
                    : '…'
            }
          />
        </Card>

        <Button
          label={testSent ? 'Đang gửi… nhìn thanh thông báo' : 'Gửi thông báo thử (sau 5 giây)'}
          variant="secondary"
          icon="notifications-outline"
          onPress={doTest}
          fullWidth
        />
        <Txt variant="caption" color="textFaint">
          Gửi qua đúng channel mà nhắc nhở thật dùng. Không nghe thấy tiếng thì vấn đề nằm ở cài
          đặt thông báo của hệ điều hành cho Fitly, không phải ở lịch nhắc.
        </Txt>

        <Button
          label="Đặt lại toàn bộ lịch thông báo"
          variant="secondary"
          icon="refresh"
          onPress={doReset}
          loading={resetting}
          fullWidth
        />
      </View>

      {/* ------------------------------------------------------------------ */}
      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Sao lưu dữ liệu" />
        <Card style={{ gap: spacing.md }}>
          <Txt variant="body">
            Dữ liệu nằm hoàn toàn trên máy này. Đổi điện thoại mà không xuất trước là mất sạch.
          </Txt>

          {backupMessage ? (
            <Txt variant="caption" color={backupMessage.tone}>
              {backupMessage.text}
            </Txt>
          ) : null}

          {sizeEstimate?.isLarge ? (
            <Txt variant="caption" color="warning">
              Ảnh/video đang chiếm {sizeEstimate.label}. Gói sao lưu lớn có thể nén lâu hoặc thất
              bại trên máy yếu.
            </Txt>
          ) : null}

          <Button
            label="Xuất ra file zip"
            icon="download-outline"
            variant="secondary"
            onPress={doExport}
            loading={exporting}
            fullWidth
          />
          <Button
            label="Nhập từ file zip"
            icon="cloud-upload-outline"
            variant="secondary"
            onPress={doImport}
            loading={importing}
            fullWidth
          />
          <Txt variant="caption" color="textFaint">
            Nhập sẽ THAY THẾ toàn bộ dữ liệu hiện có. API key không nằm trong bản sao lưu.
          </Txt>
        </Card>
      </View>

      {/* ------------------------------------------------------------------ */}
      {Platform.OS === 'android' ? (
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="Quan trọng — hai quyền của Android" />

          <Card style={{ gap: spacing.md }}>
            <Txt variant="bodyStrong">1. Báo thức &amp; nhắc nhở</Txt>
            <Txt variant="body">
              Thiếu quyền này thì thông báo vẫn kêu nhưng hệ thống được phép dồn lại — nhắc 22:00
              có thể thành 22:07 hoặc trễ hơn.
            </Txt>
            <Txt variant="caption" color="textMuted">
              Nhiều máy đã cấp sẵn, khi đó Fitly sẽ không xuất hiện trong danh sách và bạn không
              cần làm gì. Android không cho app tự kiểm tra trạng thái quyền này nên không hiện
              được ở đây. Chỉ cần mở ra xem nếu thấy thông báo hay đến trễ.
            </Txt>
            <Button
              label="Mở cài đặt Báo thức & nhắc nhở"
              variant="secondary"
              icon="alarm-outline"
              onPress={openExactAlarmSettings}
              fullWidth
            />
          </Card>

          <Card style={{ gap: spacing.md }}>
            <Txt variant="bodyStrong">2. Tối ưu pin</Txt>
            <Txt variant="body">
              Xiaomi, Oppo, Vivo và Samsung tự tắt app chạy nền. Khi đó thông báo sẽ không kêu, và
              không có cách nào khắc phục bằng code.
            </Txt>
            <Txt variant="caption" color="textMuted">
              Vào Pin → chọn Không giới hạn / Không tối ưu cho app này. Với Xiaomi bật thêm Tự khởi
              động (Autostart).
            </Txt>
            <Button
              label="Mở cài đặt ứng dụng"
              variant="secondary"
              icon="open-outline"
              onPress={() => void Linking.openSettings()}
              fullWidth
            />
          </Card>
        </View>
      ) : null}

      <Txt variant="caption" color="textFaint" style={{ textAlign: 'center' }}>
        Dữ liệu nằm hoàn toàn trên máy này.
      </Txt>
    </ScrollView>
  );
}

function DiagRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.diagRow}>
      <Txt variant="body" color="textMuted">
        {label}
      </Txt>
      <Txt variant="bodyStrong">{value}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.xxl,
  },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    fontSize: 16,
  },
  savedRow: {
    flexDirection: 'row',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 64,
  },
  diagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 48,
  },
});
