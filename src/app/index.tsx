import { Ionicons } from '@expo/vector-icons';
import { Link, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Banner, Button, Card, Chip, Divider, EmptyState, IconButton, SectionHeader, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import type { OccurrenceWithReminder } from '@/db/types';
import { computeStreak, summarize } from '@/domain/stats';
import { tagLabel } from '@/domain/tags';
import { DAY_MS, WEEKDAY_LABELS, formatTime, startOfDay, toDateKey } from '@/domain/time';
import { completeOccurrence, skipOccurrence, snoozeOccurrence } from '@/services/notifications';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

/** Nhóm các buổi theo ngày, kèm nhãn tiếng Việt dễ đọc. */
function groupByDay(occurrences: OccurrenceWithReminder[]) {
  const todayKey = toDateKey(new Date());
  const tomorrowKey = toDateKey(new Date(Date.now() + DAY_MS));
  const groups = new Map<string, OccurrenceWithReminder[]>();

  for (const o of occurrences) {
    const key = toDateKey(new Date(o.scheduledAt));
    const list = groups.get(key) ?? [];
    list.push(o);
    groups.set(key, list);
  }

  return [...groups.entries()].map(([key, items]) => {
    const date = new Date(items[0].scheduledAt);
    let label: string;
    if (key === todayKey) label = 'Hôm nay';
    else if (key === tomorrowKey) label = 'Ngày mai';
    else {
      const d = String(date.getDate()).padStart(2, '0');
      const m = String(date.getMonth() + 1).padStart(2, '0');
      label = `${WEEKDAY_LABELS[date.getDay()]} ${d}/${m}`;
    }
    return { key, label, items };
  });
}

export default function TodayScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { db, dataVersion, refresh, permissionGranted, requestPermission } = useAppState();
  const [busyId, setBusyId] = useState<string | null>(null);

  const occurrences = useMemo(() => {
    const from = startOfDay(new Date()).getTime();
    return repo
      .listOccurrencesBetween(db, from, from + 14 * DAY_MS)
      .filter((o) => o.status === 'pending' || o.status === 'missed');
    // dataVersion là dependency có chủ đích: mọi thay đổi dữ liệu đều bump nó.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, dataVersion]);

  const groups = useMemo(() => groupByDay(occurrences), [occurrences]);

  const stats = useMemo(() => {
    const raw = repo.occurrencesForStats(db, 180);
    return { streak: computeStreak(raw), summary: summarize(raw), hasHistory: raw.length > 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, dataVersion]);

  const act = useCallback(
    async (id: string, action: 'done' | 'snooze' | 'skip') => {
      setBusyId(id);
      try {
        if (action === 'done') await completeOccurrence(db, id);
        else if (action === 'snooze') await snoozeOccurrence(db, id);
        else await skipOccurrence(db, id);
        refresh();
      } finally {
        setBusyId(null);
      }
    },
    [db, refresh],
  );

  return (
    <SafeAreaView edges={['bottom']} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {!permissionGranted ? (
          <Banner
            tone="warning"
            icon="notifications-off-outline"
            title="Chưa bật thông báo"
            body="Không có quyền thông báo thì app không nhắc được gì cả."
            action={
              <View style={{ marginTop: spacing.sm }}>
                <Button label="Bật thông báo" onPress={requestPermission} variant="secondary" />
              </View>
            }
          />
        ) : null}

        {stats.hasHistory && stats.summary.done + stats.summary.missed > 0 ? (
          <Card>
            <View style={styles.statsRow}>
              <StatCell
                value={String(stats.streak.current)}
                label={stats.streak.current === 1 ? 'ngày liên tiếp' : 'ngày liên tiếp'}
                tone={stats.streak.current > 0 ? 'success' : 'textFaint'}
              />
              <View style={[styles.statsDivider, { backgroundColor: colors.border }]} />
              <StatCell
                value={`${Math.round(stats.summary.completionRate * 100)}%`}
                label="hoàn thành"
              />
              <View style={[styles.statsDivider, { backgroundColor: colors.border }]} />
              <StatCell value={String(stats.streak.best)} label="chuỗi dài nhất" />
            </View>
            {stats.streak.todayPending ? (
              <Txt variant="caption" color="textMuted" style={{ marginTop: spacing.md }}>
                Hôm nay còn việc chưa xong — chuỗi vẫn đang được giữ.
              </Txt>
            ) : null}
          </Card>
        ) : null}

        {groups.length === 0 ? (
          <EmptyState
            icon="calendar-outline"
            title="Chưa có nhắc nhở nào"
            body='Thử nói: "tập chân 3 lần 1 tuần vào khoảng 22h và tránh các nhắc nhở tập tay có sẵn"'
            action={
              <Button label="Tạo nhắc nhở" icon="add" onPress={() => router.push('/create')} />
            }
          />
        ) : (
          groups.map((group) => (
            <View key={group.key} style={{ gap: spacing.sm }}>
              <SectionHeader
                title={group.label}
                action={
                  <Txt variant="caption" color="textFaint">
                    {group.items.length} việc
                  </Txt>
                }
              />
              <Card padded={false}>
                {group.items.map((occurrence, index) => (
                  <View key={occurrence.id}>
                    {index > 0 ? <Divider /> : null}
                    <OccurrenceRow
                      occurrence={occurrence}
                      busy={busyId === occurrence.id}
                      onAct={act}
                    />
                  </View>
                ))}
              </Card>
            </View>
          ))
        )}
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tạo nhắc nhở mới"
        onPress={() => router.push('/create')}
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <Ionicons name="sparkles" size={22} color={colors.accentText} />
      </Pressable>
    </SafeAreaView>
  );
}

function OccurrenceRow({
  occurrence,
  busy,
  onAct,
}: {
  occurrence: OccurrenceWithReminder;
  busy: boolean;
  onAct: (id: string, action: 'done' | 'snooze' | 'skip') => void;
}) {
  const { colors } = useTheme();
  const isMissed = occurrence.status === 'missed';

  return (
    <View style={styles.row}>
      <View style={styles.rowTime}>
        <Txt variant="bodyStrong" color={isMissed ? 'textFaint' : 'text'}>
          {formatTime(occurrence.scheduledAt)}
        </Txt>
        <Txt variant="caption" color="textFaint">
          {occurrence.durationMin}p
        </Txt>
      </View>

      <Link href={`/reminder/${occurrence.reminderId}`} asChild>
        <Pressable style={styles.rowBody} accessibilityRole="link">
          <Txt variant="body" color={isMissed ? 'textMuted' : 'text'} numberOfLines={1}>
            {occurrence.title}
          </Txt>
          <View style={styles.rowChips}>
            {isMissed ? <Chip label="Đã lỡ" tone="danger" icon="alert-circle-outline" /> : null}
            {occurrence.tags.slice(0, 2).map((tag) => (
              <Chip key={tag} label={tagLabel(tag)} />
            ))}
          </View>
        </Pressable>
      </Link>

      <View style={styles.rowActions}>
        <IconButton
          icon="time-outline"
          label={`Hoãn ${occurrence.title}`}
          onPress={() => onAct(occurrence.id, 'snooze')}
          disabled={busy}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Hoàn thành ${occurrence.title}`}
          onPress={() => onAct(occurrence.id, 'done')}
          disabled={busy}
          style={({ pressed }) => [
            styles.doneButton,
            {
              borderColor: colors.borderStrong,
              backgroundColor: pressed ? colors.successSoft : 'transparent',
              opacity: busy ? 0.4 : 1,
            },
          ]}
        >
          <Ionicons name="checkmark" size={20} color={colors.success} />
        </Pressable>
      </View>
    </View>
  );
}

function StatCell({
  value,
  label,
  tone = 'text',
}: {
  value: string;
  label: string;
  tone?: 'text' | 'success' | 'textFaint';
}) {
  return (
    <View style={styles.statCell}>
      <Txt variant="title" color={tone}>
        {value}
      </Txt>
      <Txt variant="caption" color="textFaint" numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    paddingBottom: 120,
    gap: spacing.xxl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 64,
  },
  rowTime: {
    width: 52,
    alignItems: 'flex-start',
  },
  rowBody: {
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: MIN_TOUCH_TARGET,
  },
  rowChips: {
    flexDirection: 'row',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  doneButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statsDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
  },
  fab: {
    position: 'absolute',
    right: spacing.xl,
    bottom: spacing.xxxl,
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
});
