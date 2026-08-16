import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Button, Card, Chip, SectionHeader, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import { WORKOUT_TAGS, tagLabel } from '@/domain/tags';
import { deleteMedia, formatDuration, importMedia } from '@/services/media';
import { syncNotifications } from '@/services/notifications';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

export default function ExerciseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const { db, dataVersion, refresh } = useAppState();

  const isNew = id === 'new';
  const existing = useMemo(() => {
    return isNew || !id ? null : repo.getExercise(db, id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, id, isNew, dataVersion]);

  const media = useMemo(() => {
    return isNew || !id ? [] : repo.listMedia(db, 'exercise', id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, id, isNew, dataVersion]);

  const [name, setName] = useState(existing?.name ?? '');
  const [muscleGroup, setMuscleGroup] = useState<string | null>(existing?.muscleGroup ?? null);
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [sets, setSets] = useState(existing?.defaultSets ? String(existing.defaultSets) : '');
  const [reps, setReps] = useState(existing?.defaultReps ? String(existing.defaultReps) : '');
  const [weight, setWeight] = useState(
    existing?.defaultWeightKg ? String(existing.defaultWeightKg) : '',
  );
  const [importing, setImporting] = useState(false);

  const toNumber = (value: string): number | null => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };

  const save = useCallback(() => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;

    const savedId = repo.upsertExercise(db, {
      id: isNew ? undefined : id,
      name: trimmed,
      muscleGroup,
      notes: notes.trim() || null,
      defaultSets: toNumber(sets),
      defaultReps: toNumber(reps),
      defaultWeightKg: toNumber(weight),
    });
    refresh();

    // Vừa tạo xong thì chuyển sang chính bài tập đó để đính media ngay.
    if (isNew) router.replace(`/exercise/${savedId}`);
  }, [db, id, isNew, name, muscleGroup, notes, sets, reps, weight, refresh, router]);

  const addMedia = useCallback(async () => {
    if (!id || isNew) return;
    setImporting(true);
    try {
      const result = await importMedia(db, 'exercise', id);
      if (result.ok) {
        // Thumbnail của bài tập được dùng cho thông báo của mọi nhắc nhở liên kết.
        await syncNotifications(db);
        refresh();
      }
    } finally {
      setImporting(false);
    }
  }, [db, id, isNew, refresh]);

  const remove = useCallback(() => {
    if (!id || isNew || !existing) return;
    const usedBy = repo.remindersUsingExercise(db, id).length;
    Alert.alert(
      `Xóa "${existing.name}"?`,
      usedBy > 0
        ? `${usedBy} nhắc nhở đang dùng bài tập này. Nhắc nhở vẫn còn nguyên, chỉ mất phần minh họa.`
        : 'Ảnh và video kèm theo sẽ bị xóa.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: () => {
            repo.deleteExercise(db, id);
            refresh();
            router.back();
          },
        },
      ],
    );
  }, [db, id, isNew, existing, refresh, router]);

  const dirty =
    name.trim() !== (existing?.name ?? '') ||
    muscleGroup !== (existing?.muscleGroup ?? null) ||
    notes.trim() !== (existing?.notes ?? '') ||
    toNumber(sets) !== (existing?.defaultSets ?? null) ||
    toNumber(reps) !== (existing?.defaultReps ?? null) ||
    toNumber(weight) !== (existing?.defaultWeightKg ?? null);

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <Card style={{ gap: spacing.lg }}>
        <View style={{ gap: spacing.sm }}>
          <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
            TÊN BÀI TẬP
          </Txt>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Squat, Đẩy ngực, Chạy bộ…"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="Tên bài tập"
            style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}
          />
        </View>

        <View style={{ gap: spacing.sm }}>
          <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
            NHÓM CƠ
          </Txt>
          <View style={styles.tagRow}>
            {WORKOUT_TAGS.map((tag) => {
              const selected = muscleGroup === tag;
              return (
                <Pressable
                  key={tag}
                  onPress={() => setMuscleGroup(selected ? null : tag)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={tagLabel(tag)}
                  style={({ pressed }) => [
                    styles.tag,
                    {
                      backgroundColor: selected ? colors.accentSoft : colors.surfaceAlt,
                      borderColor: selected ? colors.accent : colors.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Txt variant="label" color={selected ? 'accent' : 'textMuted'}>
                    {tagLabel(tag)}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: spacing.sm }}>
          <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
            MẶC ĐỊNH
          </Txt>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <NumberField label="Set" value={sets} onChange={setSets} />
            <NumberField label="Rep" value={reps} onChange={setReps} />
            <NumberField label="Kg" value={weight} onChange={setWeight} />
          </View>
        </View>

        <View style={{ gap: spacing.sm }}>
          <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
            LƯU Ý KỸ THUẬT
          </Txt>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            multiline
            placeholder="Lưng thẳng, gối không vượt mũi chân…"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="Lưu ý kỹ thuật"
            style={[
              styles.input,
              styles.multiline,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.surfaceAlt },
            ]}
          />
        </View>

        <Button
          label={isNew ? 'Tạo bài tập' : dirty ? 'Lưu thay đổi' : 'Đã lưu'}
          icon={!isNew && !dirty ? 'checkmark' : undefined}
          onPress={save}
          disabled={name.trim().length === 0 || (!isNew && !dirty)}
          fullWidth
        />
      </Card>

      {!isNew && existing ? (
        <>
          <View style={{ gap: spacing.sm }}>
            <SectionHeader title="Ảnh & video minh họa" />
            <View style={styles.mediaGrid}>
              {media.map((item) => (
                <Pressable
                  key={item.id}
                  onLongPress={() => {
                    deleteMedia(db, item.id);
                    refresh();
                  }}
                  accessibilityRole="imagebutton"
                  accessibilityLabel="Giữ để xóa"
                  style={({ pressed }) => [
                    styles.tile,
                    { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Image
                    source={{ uri: item.thumbUri ?? item.localUri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                  />
                  {item.kind === 'video' ? (
                    <View style={styles.videoBadge}>
                      <Ionicons name="play" size={11} color="#FFFFFF" />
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
                  styles.tile,
                  styles.addTile,
                  {
                    borderColor: colors.borderStrong,
                    backgroundColor: colors.surfaceAlt,
                    opacity: importing ? 0.5 : pressed ? 0.8 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={importing ? 'hourglass-outline' : 'add'}
                  size={24}
                  color={colors.textMuted}
                />
              </Pressable>
            </View>
            <Txt variant="caption" color="textFaint">
              Ảnh ở đây dùng chung cho mọi nhắc nhở liên kết tới bài tập này, kể cả ảnh trên thông báo.
            </Txt>
          </View>

          <UsageSection exerciseId={existing.id} />

          <Button label="Xóa bài tập" variant="danger" icon="trash-outline" onPress={remove} fullWidth />
        </>
      ) : (
        <Txt variant="caption" color="textFaint" style={{ textAlign: 'center' }}>
          Tạo bài tập trước, rồi mới đính được ảnh/video.
        </Txt>
      )}
    </ScrollView>
  );
}

function UsageSection({ exerciseId }: { exerciseId: string }) {
  const { db, dataVersion } = useAppState();
  const reminders = useMemo(() => {
    return repo.remindersUsingExercise(db, exerciseId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, exerciseId, dataVersion]);

  if (reminders.length === 0) return null;

  return (
    <View style={{ gap: spacing.sm }}>
      <SectionHeader title="Đang dùng ở" />
      <View style={styles.tagRow}>
        {reminders.map((reminder) => (
          <Chip key={reminder.id} label={reminder.title} tone="accent" />
        ))}
      </View>
    </View>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, gap: spacing.xs }}>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType="numeric"
        placeholder="—"
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={label}
        style={[
          styles.input,
          { color: colors.text, borderColor: colors.border, backgroundColor: colors.surfaceAlt, textAlign: 'center' },
        ]}
      />
      <Txt variant="caption" color="textFaint" style={{ textAlign: 'center' }}>
        {label}
      </Txt>
    </View>
  );
}

const TILE = 96;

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
  multiline: {
    minHeight: 80,
    paddingTop: spacing.md,
    textAlignVertical: 'top',
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  tag: {
    paddingHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  tile: {
    width: TILE,
    height: TILE,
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
});
