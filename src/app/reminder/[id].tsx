import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { Banner, Button, Card, Chip, Divider, EmptyState, SectionHeader, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import type { MediaRow } from '@/db/types';
import { describeRecurrence } from '@/domain/recurrence';
import { tagLabel } from '@/domain/tags';
import { formatDateTime } from '@/domain/time';
import { deleteMedia, formatBytes, formatDuration, importMedia } from '@/services/media';
import { deleteReminderWithNotifications, syncNotifications } from '@/services/notifications';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

export default function ReminderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const { db, dataVersion, refresh } = useAppState();

  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<MediaRow | null>(null);

  const data = useMemo(() => {
    if (!id) return null;
    const reminder = repo.getReminder(db, id);
    if (!reminder) return null;
    return {
      reminder,
      // Gồm cả media của bài tập được liên kết — gắn video một lần ở thư viện
      // là mọi nhắc nhở dùng bài tập đó đều có.
      media: repo.mediaForReminder(db, id),
      occurrences: repo.listOccurrencesForReminder(db, id, 200),
      constraints: repo.listConstraints(db, id),
      exercise: reminder.exerciseId ? repo.getExercise(db, reminder.exerciseId) : null,
      library: repo.listExercises(db),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, id, dataVersion]);

  const [notes, setNotes] = useState<string>(() => data?.reminder.notes ?? '');

  const saveNotes = useCallback(() => {
    if (!id) return;
    repo.updateReminderNotes(db, id, notes.trim() || null);
    refresh();
  }, [db, id, notes, refresh]);

  const addMedia = useCallback(async () => {
    if (!id) return;
    setImporting(true);
    setImportError(null);
    try {
      const result = await importMedia(db, 'reminder', id);
      if (!result.ok && result.reason !== 'cancelled') setImportError(result.message);
      if (result.ok) {
        // Thumbnail mới có thể được dùng cho thông báo — nạp lại lịch.
        await syncNotifications(db);
        refresh();
      }
    } finally {
      setImporting(false);
    }
  }, [db, id, refresh]);

  const removeMedia = useCallback(
    (media: MediaRow) => {
      Alert.alert('Xóa file này?', 'File sẽ bị xóa khỏi máy, không khôi phục được.', [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: () => {
            deleteMedia(db, media.id);
            refresh();
          },
        },
      ]);
    },
    [db, refresh],
  );

  const removeReminder = useCallback(() => {
    if (!id || !data) return;
    Alert.alert(
      `Xóa "${data.reminder.title}"?`,
      'Toàn bộ lịch, lịch sử và ảnh/video kèm theo sẽ bị xóa.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await deleteReminderWithNotifications(db, id);
              refresh();
              router.back();
            })();
          },
        },
      ],
    );
  }, [db, id, data, refresh, router]);

  if (!data) {
    return (
      <EmptyState
        icon="help-circle-outline"
        title="Không tìm thấy nhắc nhở"
        body="Có thể nó đã bị xóa."
        action={<Button label="Quay lại" onPress={() => router.back()} variant="secondary" />}
      />
    );
  }

  const { reminder, media, occurrences, constraints, exercise, library } = data;
  const upcoming = occurrences.filter((o) => o.status === 'pending').slice(-5).reverse();
  const done = occurrences.filter((o) => o.status === 'done').length;
  const missed = occurrences.filter((o) => o.status === 'missed').length;

  return (
    <>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Tổng quan ------------------------------------------------------- */}
        <View style={{ gap: spacing.sm }}>
          <Txt variant="title">{reminder.title}</Txt>
          <Txt variant="body" color="textMuted">
            {describeRecurrence({
              frequencyKind: reminder.frequencyKind,
              frequencyValue: reminder.frequencyValue,
              frequencyWeekdays: reminder.frequencyWeekdays,
              scheduledTime: reminder.scheduledTime,
              startDate: reminder.startDate,
              endDate: reminder.endDate,
            })}{' '}
            · {reminder.durationMin} phút
          </Txt>
          <View style={styles.chips}>
            {reminder.type === 'workout' ? (
              <Chip label="Bài tập" tone="accent" icon="barbell-outline" />
            ) : null}
            {reminder.tags.map((tag) => (
              <Chip key={tag} label={tagLabel(tag)} />
            ))}
            {done > 0 ? <Chip label={`${done} buổi xong`} tone="success" /> : null}
            {missed > 0 ? <Chip label={`${missed} buổi lỡ`} tone="warning" /> : null}
          </View>
        </View>

        {constraints.length > 0 ? (
          <Banner
            tone="accent"
            icon="git-branch-outline"
            title="Ràng buộc khi xếp lịch"
            body={constraints
              .map((c) =>
                c.kind === 'avoid_same_day_tag'
                  ? `Tránh trùng ngày với nhóm ${tagLabel(c.value)}`
                  : `${c.kind}: ${c.value}`,
              )
              .join('\n')}
          />
        ) : null}

        {/* Bài tập liên kết ------------------------------------------------ */}
        {reminder.type === 'workout' ? (
          <View style={{ gap: spacing.sm }}>
            <SectionHeader title="Bài tập" />
            {exercise ? (
              <Card padded={false}>
                <Pressable
                  onPress={() => router.push(`/exercise/${exercise.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Mở bài tập ${exercise.name}`}
                  style={({ pressed }) => [styles.linkRow, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Ionicons name="barbell-outline" size={20} color={colors.accent} />
                  <View style={{ flex: 1 }}>
                    <Txt variant="body">{exercise.name}</Txt>
                    {exercise.defaultSets && exercise.defaultReps ? (
                      <Txt variant="caption" color="textFaint">
                        {exercise.defaultSets}×{exercise.defaultReps}
                        {exercise.defaultWeightKg ? ` · ${exercise.defaultWeightKg}kg` : ''}
                      </Txt>
                    ) : null}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                </Pressable>
                <Divider />
                <Pressable
                  onPress={() => {
                    repo.linkExercise(db, reminder.id, null);
                    refresh();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Bỏ liên kết bài tập"
                  style={({ pressed }) => [styles.linkRow, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Txt variant="label" color="textMuted">
                    Bỏ liên kết
                  </Txt>
                </Pressable>
              </Card>
            ) : library.length > 0 ? (
              <Card padded={false}>
                {library.map((item, index) => (
                  <View key={item.id}>
                    {index > 0 ? <Divider /> : null}
                    <Pressable
                      onPress={() => {
                        repo.linkExercise(db, reminder.id, item.id);
                        void syncNotifications(db).then(refresh);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Dùng bài tập ${item.name}`}
                      style={({ pressed }) => [styles.linkRow, { opacity: pressed ? 0.7 : 1 }]}
                    >
                      <Ionicons name="add-circle-outline" size={20} color={colors.textMuted} />
                      <Txt variant="body" style={{ flex: 1 }}>
                        {item.name}
                      </Txt>
                      {item.mediaCount > 0 ? (
                        <Chip label={`${item.mediaCount} media`} />
                      ) : null}
                    </Pressable>
                  </View>
                ))}
              </Card>
            ) : (
              <Button
                label="Tạo bài tập trong thư viện"
                variant="secondary"
                icon="barbell-outline"
                onPress={() => router.push('/exercise/new')}
                fullWidth
              />
            )}
          </View>
        ) : null}

        {/* Ảnh / video ----------------------------------------------------- */}
        <View style={{ gap: spacing.sm }}>
          <SectionHeader
            title="Ảnh & video minh họa"
            action={
              <Txt variant="caption" color="textFaint">
                {media.length > 0
                  ? formatBytes(media.reduce((sum, m) => sum + (m.bytes ?? 0), 0))
                  : ''}
              </Txt>
            }
          />

          {importError ? (
            <Txt variant="caption" color="warning">
              {importError}
            </Txt>
          ) : null}

          <View style={styles.mediaGrid}>
            {media.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => setViewing(item)}
                onLongPress={() => removeMedia(item)}
                accessibilityRole="imagebutton"
                accessibilityLabel={
                  item.kind === 'video' ? 'Video minh họa, chạm để xem' : 'Ảnh minh họa, chạm để xem'
                }
                style={({ pressed }) => [
                  styles.mediaTile,
                  { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Image
                  source={{ uri: item.thumbUri ?? item.localUri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={150}
                />
                {item.kind === 'video' ? (
                  <View style={styles.videoBadge}>
                    <Ionicons name="play" size={12} color="#FFFFFF" />
                    <Txt variant="micro" style={{ color: '#FFFFFF' }}>
                      {formatDuration(item.durationMs)}
                    </Txt>
                  </View>
                ) : null}
              </Pressable>
            ))}

            <Pressable
              onPress={addMedia}
              disabled={importing}
              accessibilityRole="button"
              accessibilityLabel="Thêm ảnh hoặc video"
              style={({ pressed }) => [
                styles.mediaTile,
                styles.addTile,
                {
                  borderColor: colors.borderStrong,
                  backgroundColor: colors.surfaceAlt,
                  opacity: importing ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name={importing ? 'hourglass-outline' : 'add'} size={26} color={colors.textMuted} />
            </Pressable>
          </View>

          <Txt variant="caption" color="textFaint">
            Chạm để xem, giữ để xóa. File được sao vào bộ nhớ app nên xóa ảnh gốc cũng không mất.
          </Txt>
        </View>

        {/* Ghi chú --------------------------------------------------------- */}
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="Ghi chú" />
          <Card>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              onBlur={saveNotes}
              multiline
              placeholder={
                reminder.type === 'workout'
                  ? 'Số set, số rep, mức tạ, lưu ý kỹ thuật…'
                  : 'Ghi chú thêm…'
              }
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Ghi chú"
              style={[styles.notes, { color: colors.text }]}
            />
          </Card>
        </View>

        {/* Lịch sắp tới ---------------------------------------------------- */}
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="Sắp tới" />
          <Card padded={false}>
            {upcoming.length === 0 ? (
              <View style={{ padding: spacing.lg }}>
                <Txt variant="body" color="textMuted">
                  Không còn buổi nào được xếp.
                </Txt>
              </View>
            ) : (
              upcoming.map((occurrence, index) => (
                <View key={occurrence.id}>
                  {index > 0 ? <Divider /> : null}
                  <View style={styles.occurrenceRow}>
                    <Txt variant="body">{formatDateTime(occurrence.scheduledAt)}</Txt>
                  </View>
                </View>
              ))
            )}
          </Card>
        </View>

        <Button
          label="Xóa nhắc nhở"
          variant="danger"
          icon="trash-outline"
          onPress={removeReminder}
          fullWidth
        />
      </ScrollView>

      <MediaViewer media={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

// ---------------------------------------------------------------------------

function MediaViewer({ media, onClose }: { media: MediaRow | null; onClose: () => void }) {
  return (
    <Modal visible={media !== null} animationType="fade" onRequestClose={onClose} transparent>
      <Pressable style={styles.viewerBackdrop} onPress={onClose} accessibilityLabel="Đóng">
        {media?.kind === 'video' ? (
          <VideoPlayerView uri={media.localUri} />
        ) : media ? (
          <Image source={{ uri: media.localUri }} style={styles.viewerImage} contentFit="contain" />
        ) : null}
      </Pressable>
    </Modal>
  );
}

function VideoPlayerView({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = true;
    instance.play();
  });

  return <VideoView player={player} style={styles.viewerImage} nativeControls contentFit="contain" />;
}

// ---------------------------------------------------------------------------

const TILE_SIZE = 104;

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.xxl,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  mediaTile: {
    width: TILE_SIZE,
    height: TILE_SIZE,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  addTile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderStyle: 'dashed',
    borderWidth: 1.5,
  },
  videoBadge: {
    position: 'absolute',
    left: spacing.xs,
    bottom: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  notes: {
    minHeight: 90,
    fontSize: 16,
    lineHeight: 24,
    textAlignVertical: 'top',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET + 8,
  },
  occurrenceRow: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImage: {
    width: '100%',
    height: '80%',
  },
});
