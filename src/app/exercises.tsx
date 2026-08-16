import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Divider, EmptyState, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import { tagLabel } from '@/domain/tags';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

/**
 * Thư viện bài tập. Gắn video minh họa MỘT LẦN ở đây, rồi mọi nhắc nhở liên kết
 * tới bài tập đều dùng chung — kể cả ảnh trên thông báo.
 */
export default function ExercisesScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { db, dataVersion } = useAppState();

  const exercises = useMemo(() => {
    return repo.listExercises(db);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, dataVersion]);

  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      {exercises.length === 0 ? (
        <EmptyState
          icon="barbell-outline"
          title="Thư viện còn trống"
          body="Lưu bài tập kèm video minh họa một lần, lần sau tạo nhắc nhở chỉ cần chọn lại."
          action={
            <Button
              label="Thêm bài tập"
              icon="add"
              onPress={() => router.push('/exercise/new')}
            />
          }
        />
      ) : (
        <>
          <Card padded={false}>
            {exercises.map((exercise, index) => (
              <View key={exercise.id}>
                {index > 0 ? <Divider /> : null}
                <Pressable
                  onPress={() => router.push(`/exercise/${exercise.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={exercise.name}
                  style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <View style={[styles.thumb, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
                    {exercise.thumbUri ? (
                      <Image
                        source={{ uri: exercise.thumbUri }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                      />
                    ) : (
                      <Ionicons name="barbell-outline" size={20} color={colors.textFaint} />
                    )}
                  </View>

                  <View style={{ flex: 1, gap: spacing.xs }}>
                    <Txt variant="body" numberOfLines={1}>
                      {exercise.name}
                    </Txt>
                    <View style={styles.metaRow}>
                      {exercise.muscleGroup ? <Chip label={tagLabel(exercise.muscleGroup)} /> : null}
                      {exercise.defaultSets && exercise.defaultReps ? (
                        <Txt variant="caption" color="textFaint">
                          {exercise.defaultSets}×{exercise.defaultReps}
                        </Txt>
                      ) : null}
                      {exercise.usedByCount > 0 ? (
                        <Txt variant="caption" color="textFaint">
                          · dùng ở {exercise.usedByCount} nhắc nhở
                        </Txt>
                      ) : null}
                    </View>
                  </View>

                  <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                </Pressable>
              </View>
            ))}
          </Card>

          <Button
            label="Thêm bài tập"
            icon="add"
            variant="secondary"
            onPress={() => router.push('/exercise/new')}
            fullWidth
          />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 68,
  },
  thumb: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
    minHeight: 20,
  },
});
