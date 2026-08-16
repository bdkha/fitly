import { Ionicons } from '@expo/vector-icons';
import { useCallback, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Divider, IconButton, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import type { OccurrenceWithReminder } from '@/db/types';
import { tagLabel } from '@/domain/tags';
import {
  DAY_MS,
  WEEKDAY_LABELS,
  WEEKDAY_LABELS_LONG,
  addDays,
  dateKeyAt,
  formatTime,
  startOfDay,
  toDateKey,
} from '@/domain/time';
import { completeOccurrence, moveOccurrence, skipOccurrence } from '@/services/notifications';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

/** Thứ hai của tuần chứa ngày đã cho. Tuần ở VN bắt đầu từ thứ hai. */
function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  const offset = (day.getDay() + 6) % 7; // CN=0 → 6, T2=1 → 0
  return addDays(day, -offset);
}

export default function WeekScreen() {
  const { colors } = useTheme();
  const { db, dataVersion, refresh } = useAppState();

  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [selected, setSelected] = useState<OccurrenceWithReminder | null>(null);

  const days = useMemo(() => {
    const from = weekStart.getTime();
    const to = from + 7 * DAY_MS;
    const all = repo.listOccurrencesBetween(db, from, to);

    return Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      const key = toDateKey(date);
      return {
        key,
        date,
        items: all.filter((o) => toDateKey(new Date(o.scheduledAt)) === key),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, weekStart, dataVersion]);

  const totals = useMemo(() => {
    const items = days.flatMap((d) => d.items);
    return {
      total: items.length,
      done: items.filter((o) => o.status === 'done').length,
      missed: items.filter((o) => o.status === 'missed').length,
    };
  }, [days]);

  const todayKey = toDateKey(new Date());
  const isCurrentWeek = toDateKey(weekStart) === toDateKey(startOfWeek(new Date()));

  const rangeLabel = useMemo(() => {
    const end = addDays(weekStart, 6);
    const fmt = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    return `${fmt(weekStart)} – ${fmt(end)}`;
  }, [weekStart]);

  return (
    <>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton
          icon="chevron-back"
          label="Tuần trước"
          onPress={() => setWeekStart((w) => addDays(w, -7))}
        />
        <Pressable
          onPress={() => setWeekStart(startOfWeek(new Date()))}
          accessibilityRole="button"
          accessibilityLabel="Về tuần này"
          style={{ alignItems: 'center' }}
        >
          <Txt variant="bodyStrong">{rangeLabel}</Txt>
          {!isCurrentWeek ? (
            <Txt variant="caption" color="accent">
              Về tuần này
            </Txt>
          ) : (
            <Txt variant="caption" color="textFaint">
              {totals.total} việc · {totals.done} xong
              {totals.missed > 0 ? ` · ${totals.missed} lỡ` : ''}
            </Txt>
          )}
        </Pressable>
        <IconButton
          icon="chevron-forward"
          label="Tuần sau"
          onPress={() => setWeekStart((w) => addDays(w, 7))}
        />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {days.map((day) => {
          const isToday = day.key === todayKey;
          return (
            <View key={day.key} style={styles.dayRow}>
              <View style={styles.dayGutter}>
                <View
                  style={[
                    styles.dayBadge,
                    isToday ? { backgroundColor: colors.accent } : null,
                  ]}
                >
                  <Txt
                    variant="micro"
                    color={isToday ? 'text' : 'textFaint'}
                    style={isToday ? { color: colors.accentText } : undefined}
                  >
                    {WEEKDAY_LABELS[day.date.getDay()]}
                  </Txt>
                  <Txt
                    variant="bodyStrong"
                    style={isToday ? { color: colors.accentText } : undefined}
                  >
                    {day.date.getDate()}
                  </Txt>
                </View>
              </View>

              <View style={styles.dayContent}>
                {day.items.length === 0 ? (
                  <View style={[styles.emptyDay, { borderColor: colors.border }]}>
                    <Txt variant="caption" color="textFaint">
                      Trống
                    </Txt>
                  </View>
                ) : (
                  day.items.map((occurrence) => (
                    <OccurrenceBlock
                      key={occurrence.id}
                      occurrence={occurrence}
                      onPress={() => setSelected(occurrence)}
                    />
                  ))
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>

      <OccurrenceSheet
        occurrence={selected}
        onClose={() => setSelected(null)}
        onAction={async (action, payload) => {
          if (!selected) return;
          if (action === 'done') await completeOccurrence(db, selected.id);
          else if (action === 'skip') await skipOccurrence(db, selected.id);
          else if (action === 'move' && payload !== undefined) {
            await moveOccurrence(db, selected.id, payload);
          }
          setSelected(null);
          refresh();
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------

function OccurrenceBlock({
  occurrence,
  onPress,
}: {
  occurrence: OccurrenceWithReminder;
  onPress: () => void;
}) {
  const { colors } = useTheme();

  const tone =
    occurrence.status === 'done'
      ? { bg: colors.successSoft, fg: colors.success, line: colors.success }
      : occurrence.status === 'missed'
        ? { bg: colors.dangerSoft, fg: colors.danger, line: colors.danger }
        : occurrence.status === 'skipped'
          ? { bg: colors.surfaceAlt, fg: colors.textFaint, line: colors.borderStrong }
          : { bg: colors.surface, fg: colors.text, line: colors.accent };

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${occurrence.title} lúc ${formatTime(occurrence.scheduledAt)}`}
      style={({ pressed }) => [
        styles.block,
        {
          backgroundColor: tone.bg,
          borderColor: colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <View style={[styles.blockAccent, { backgroundColor: tone.line }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt
          variant="label"
          numberOfLines={1}
          style={{
            color: tone.fg,
            textDecorationLine: occurrence.status === 'skipped' ? 'line-through' : 'none',
          }}
        >
          {occurrence.title}
        </Txt>
        <Txt variant="caption" color="textFaint">
          {formatTime(occurrence.scheduledAt)} · {occurrence.durationMin}p
        </Txt>
      </View>
      {occurrence.status === 'done' ? (
        <Ionicons name="checkmark-circle" size={18} color={colors.success} />
      ) : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------

type SheetAction = 'done' | 'skip' | 'move';

function OccurrenceSheet({
  occurrence,
  onClose,
  onAction,
}: {
  occurrence: OccurrenceWithReminder | null;
  onClose: () => void;
  onAction: (action: SheetAction, payload?: number) => void;
}) {
  const { colors } = useTheme();

  /** Các ngày có thể dời sang, giữ nguyên giờ. */
  const moveTargets = useMemo(() => {
    if (!occurrence) return [];
    const current = new Date(occurrence.scheduledAt);
    const time = formatTime(occurrence.scheduledAt);
    return [-2, -1, 1, 2]
      .map((delta) => {
        const target = addDays(current, delta);
        return {
          delta,
          timestamp: dateKeyAt(toDateKey(target), time).getTime(),
          label: `${WEEKDAY_LABELS_LONG[target.getDay()]} ${String(target.getDate()).padStart(2, '0')}/${String(target.getMonth() + 1).padStart(2, '0')}`,
        };
      })
      .filter((t) => t.timestamp > Date.now());
  }, [occurrence]);

  const shiftTime = useCallback(
    (minutes: number) => {
      if (!occurrence) return;
      onAction('move', occurrence.scheduledAt + minutes * 60_000);
    },
    [occurrence, onAction],
  );

  return (
    <Modal visible={occurrence !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { backgroundColor: colors.surface }]}
          onPress={(event) => event.stopPropagation()}
        >
          {occurrence ? (
            <>
              <View style={{ gap: spacing.xs }}>
                <Txt variant="heading">{occurrence.title}</Txt>
                <Txt variant="caption" color="textMuted">
                  {WEEKDAY_LABELS_LONG[new Date(occurrence.scheduledAt).getDay()]} lúc{' '}
                  {formatTime(occurrence.scheduledAt)} · {occurrence.durationMin} phút
                </Txt>
                <View style={{ flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs }}>
                  {occurrence.tags.map((tag) => (
                    <Chip key={tag} label={tagLabel(tag)} />
                  ))}
                </View>
              </View>

              <Divider />

              {occurrence.status === 'pending' ? (
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button
                    label="Hoàn thành"
                    icon="checkmark"
                    onPress={() => onAction('done')}
                    style={{ flex: 1 }}
                  />
                  <Button label="Bỏ qua" variant="secondary" onPress={() => onAction('skip')} />
                </View>
              ) : (
                <Chip
                  label={
                    occurrence.status === 'done'
                      ? 'Đã hoàn thành'
                      : occurrence.status === 'missed'
                        ? 'Đã lỡ'
                        : 'Đã bỏ qua'
                  }
                  tone={occurrence.status === 'done' ? 'success' : 'warning'}
                />
              )}

              <View style={{ gap: spacing.sm }}>
                <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
                  ĐỔI GIỜ
                </Txt>
                <View style={styles.pillRow}>
                  {[-60, -30, 30, 60].map((minutes) => (
                    <Pressable
                      key={minutes}
                      onPress={() => shiftTime(minutes)}
                      accessibilityRole="button"
                      accessibilityLabel={`Dời ${minutes > 0 ? 'muộn' : 'sớm'} ${Math.abs(minutes)} phút`}
                      style={({ pressed }) => [
                        styles.pill,
                        {
                          backgroundColor: colors.surfaceAlt,
                          borderColor: colors.border,
                          opacity: pressed ? 0.7 : 1,
                        },
                      ]}
                    >
                      <Txt variant="label" color="textMuted">
                        {minutes > 0 ? `+${minutes}p` : `${minutes}p`}
                      </Txt>
                    </Pressable>
                  ))}
                </View>
              </View>

              {moveTargets.length > 0 ? (
                <View style={{ gap: spacing.sm }}>
                  <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
                    DỜI SANG NGÀY KHÁC
                  </Txt>
                  <View style={styles.pillRow}>
                    {moveTargets.map((target) => (
                      <Pressable
                        key={target.delta}
                        onPress={() => onAction('move', target.timestamp)}
                        accessibilityRole="button"
                        accessibilityLabel={`Dời sang ${target.label}`}
                        style={({ pressed }) => [
                          styles.pill,
                          {
                            backgroundColor: colors.surfaceAlt,
                            borderColor: colors.border,
                            opacity: pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Txt variant="label" color="textMuted">
                          {target.label}
                        </Txt>
                      </Pressable>
                    ))}
                  </View>
                  <Txt variant="caption" color="textFaint">
                    Chỉ dời đúng buổi này, các buổi khác giữ nguyên lịch.
                  </Txt>
                </View>
              ) : null}
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scroll: {
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.lg,
  },
  dayRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  dayGutter: {
    width: 44,
  },
  dayBadge: {
    width: 44,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    alignItems: 'center',
    gap: 2,
  },
  dayContent: {
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
  },
  emptyDay: {
    minHeight: 40,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  block: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingRight: spacing.md,
    overflow: 'hidden',
  },
  blockAccent: {
    width: 4,
    alignSelf: 'stretch',
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    padding: spacing.xl,
    paddingBottom: spacing.huge,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    gap: spacing.xl,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  pill: {
    paddingHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
