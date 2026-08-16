import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { Banner, Button, Card, Chip, Divider, Txt } from '@/components/ui';
import * as repo from '@/data/repo';
import type { ReminderSpec } from '@/domain/spec';
import { tagLabel } from '@/domain/tags';
import { DAY_MS, deviceTimezone, formatDateTime } from '@/domain/time';
import { GeminiError, describeMissing, generateSpec } from '@/services/gemini';
import { syncNotifications } from '@/services/notifications';
import { getApiKey, getModel } from '@/services/secrets';
import { solve, toBusyBlocks, type PlanOption, type SolveResult } from '@/services/solver';
import { useVoiceInput } from '@/services/voice';
import { useAppState } from '@/state/app-state';
import { MIN_TOUCH_TARGET, radius, spacing, useTheme } from '@/theme';

type Phase = 'input' | 'thinking' | 'review' | 'saving';

const EXAMPLES = [
  'Tập chân 3 lần 1 tuần vào khoảng 22h, tránh các nhắc nhở tập tay có sẵn',
  'Uống thuốc mỗi ngày lúc 8h sáng',
  'Học tiếng Anh thứ 3 và thứ 5 lúc 20h, mỗi buổi 45 phút',
];

export default function CreateScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { db, refresh } = useAppState();

  const [phase, setPhase] = useState<Phase>('input');
  const [text, setText] = useState('');
  const [error, setError] = useState<{ title: string; body: string; needsKey?: boolean } | null>(null);
  const [spec, setSpec] = useState<ReminderSpec | null>(null);
  const [result, setResult] = useState<SolveResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const voice = useVoiceInput(
    useCallback((heard: string) => {
      setText((current) => (current.trim().length > 0 ? `${current.trim()} ${heard}` : heard));
    }, []),
  );

  const analyse = useCallback(async () => {
    const prompt = text.trim();
    if (prompt.length === 0) return;

    setPhase('thinking');
    setError(null);

    try {
      const apiKey = await getApiKey();
      if (!apiKey) {
        setError({
          title: 'Chưa có Gemini API key',
          body: 'Vào Cài đặt để nhập key. Lấy key miễn phí ở Google AI Studio.',
          needsKey: true,
        });
        setPhase('input');
        return;
      }

      const model = (await getModel()) ?? undefined;
      const generated = await generateSpec({
        apiKey,
        model,
        text: prompt,
        existing: repo.existingContext(db),
      });

      // Tầng 2: solver chọn ngày giờ cụ thể, không phải AI.
      const now = new Date();
      const busy = toBusyBlocks(repo.busyRowsBetween(db, now.getTime(), now.getTime() + 28 * DAY_MS));
      const solved = solve({ spec: generated, busy, now, horizonDays: 28 });

      if (solved.options.length === 0) {
        setError({
          title: 'Không xếp được lịch',
          body: solved.problem ?? 'Thử diễn đạt lại yêu cầu cho rõ hơn.',
        });
        setPhase('input');
        return;
      }

      setSpec(generated);
      setResult(solved);
      setSelectedId(solved.options[0].id);
      setPhase('review');
    } catch (err) {
      const message =
        err instanceof GeminiError
          ? { title: 'AI không xử lý được', body: err.message, needsKey: err.kind === 'no_api_key' || err.kind === 'invalid_api_key' }
          : { title: 'Có lỗi xảy ra', body: 'Thử lại hoặc diễn đạt khác đi.' };
      setError(message);
      setPhase('input');
    }
  }, [text, db]);

  const save = useCallback(async () => {
    if (!spec || !result) return;
    const option = result.options.find((o) => o.id === selectedId) ?? result.options[0];

    setPhase('saving');
    try {
      repo.createReminder(db, {
        spec,
        weekdays: option.weekdays,
        scheduledTime: option.timeOfDay,
        occurrences: option.occurrences,
        timezone: deviceTimezone(),
      });
      await syncNotifications(db);
      refresh();
      router.back();
    } catch {
      setError({ title: 'Không lưu được', body: 'Thử lại một lần nữa.' });
      setPhase('review');
    }
  }, [spec, result, selectedId, db, refresh, router]);

  // 'saving' vẫn phải hiện màn duyệt, nếu không màn hình nhảy ngược về bước nhập.
  const reviewing = phase === 'review' || phase === 'saving';

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {error ? (
          <Banner
            tone="danger"
            icon="alert-circle-outline"
            title={error.title}
            body={error.body}
            action={
              error.needsKey ? (
                <View style={{ marginTop: spacing.sm }}>
                  <Button
                    label="Mở Cài đặt"
                    variant="secondary"
                    onPress={() => router.push('/settings')}
                  />
                </View>
              ) : undefined
            }
          />
        ) : null}

        {reviewing && spec && result ? (
          <ReviewStep
            spec={spec}
            result={result}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onBack={() => setPhase('input')}
          />
        ) : (
          <InputStep
            text={text}
            onChangeText={setText}
            voice={voice}
            thinking={phase === 'thinking'}
          />
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
        {reviewing ? (
          <>
            <Button
              label="Sửa lại"
              variant="ghost"
              onPress={() => setPhase('input')}
              disabled={phase === 'saving'}
            />
            <Button
              label="Lưu nhắc nhở"
              icon="checkmark"
              onPress={save}
              loading={phase === 'saving'}
              style={{ flex: 1 }}
            />
          </>
        ) : (
          <Button
            label="Để AI xếp lịch"
            icon="sparkles"
            onPress={analyse}
            disabled={text.trim().length === 0}
            loading={phase === 'thinking'}
            fullWidth
            style={{ flex: 1 }}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------

function InputStep({
  text,
  onChangeText,
  voice,
  thinking,
}: {
  text: string;
  onChangeText: (value: string) => void;
  voice: ReturnType<typeof useVoiceInput>;
  thinking: boolean;
}) {
  const { colors } = useTheme();
  const listening = voice.status === 'listening';

  return (
    <View style={{ gap: spacing.xl }}>
      <Txt variant="title">Bạn muốn nhắc gì?</Txt>
      <Txt variant="body" color="textMuted">
        Nói hoặc gõ bằng lời thường. Cứ nêu cả ràng buộc — ví dụ tránh trùng với việc đã có.
      </Txt>

      <Card>
        <TextInput
          value={listening && voice.transcript ? `${text} ${voice.transcript}`.trim() : text}
          onChangeText={onChangeText}
          multiline
          editable={!thinking && !listening}
          placeholder="Tập chân 3 lần 1 tuần khoảng 22h…"
          placeholderTextColor={colors.textFaint}
          style={[styles.input, { color: colors.text }]}
          accessibilityLabel="Nội dung nhắc nhở"
        />

        <Divider />

        <View style={styles.inputActions}>
          <Pressable
            onPress={listening ? voice.stop : voice.start}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Dừng ghi âm' : 'Nhập bằng giọng nói'}
            style={({ pressed }) => [
              styles.micButton,
              {
                backgroundColor: listening ? colors.dangerSoft : colors.accentSoft,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name={listening ? 'stop' : 'mic'}
              size={20}
              color={listening ? colors.danger : colors.accent}
            />
            <Txt variant="label" color={listening ? 'danger' : 'accent'}>
              {listening ? 'Đang nghe… chạm để dừng' : 'Nói'}
            </Txt>
          </Pressable>

          {text.length > 0 ? (
            <Pressable
              onPress={() => onChangeText('')}
              accessibilityRole="button"
              accessibilityLabel="Xóa nội dung"
              hitSlop={8}
            >
              <Txt variant="label" color="textFaint">
                Xóa
              </Txt>
            </Pressable>
          ) : null}
        </View>
      </Card>

      {voice.errorMessage ? (
        <Txt variant="caption" color="warning">
          {voice.errorMessage}
        </Txt>
      ) : null}

      {text.trim().length === 0 ? (
        <View style={{ gap: spacing.sm }}>
          <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
            THỬ NÓI
          </Txt>
          {EXAMPLES.map((example) => (
            <Pressable
              key={example}
              onPress={() => onChangeText(example)}
              accessibilityRole="button"
              accessibilityLabel={`Dùng ví dụ: ${example}`}
              style={({ pressed }) => [
                styles.example,
                {
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Txt variant="caption" color="textMuted">
                {example}
              </Txt>
            </Pressable>
          ))}
        </View>
      ) : null}

      {thinking ? (
        <View style={styles.thinking}>
          <ActivityIndicator color={colors.accent} />
          <Txt variant="caption" color="textMuted">
            AI đang đọc yêu cầu và xếp lịch…
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------

function ReviewStep({
  spec,
  result,
  selectedId,
  onSelect,
  onBack,
}: {
  spec: ReminderSpec;
  result: SolveResult;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onBack: () => void;
}) {
  const frequencyText = useMemo(() => {
    switch (spec.frequency.kind) {
      case 'once':
        return 'Một lần';
      case 'daily':
        return 'Hằng ngày';
      case 'weekly_count':
        return `${spec.frequency.value} buổi mỗi tuần`;
      case 'weekly_days':
        return 'Theo thứ đã chọn';
      case 'interval_days':
        return `Cách ${spec.frequency.value} ngày`;
    }
  }, [spec.frequency]);

  return (
    <View style={{ gap: spacing.xl }}>
      <View style={{ gap: spacing.xs }}>
        <Txt variant="title">{spec.title}</Txt>
        <Txt variant="body" color="textMuted">
          {frequencyText} · {spec.preferredWindow.start}–{spec.preferredWindow.end} · {spec.durationMin} phút
        </Txt>
        <View style={styles.specChips}>
          {spec.type === 'workout' ? <Chip label="Bài tập" tone="accent" icon="barbell-outline" /> : null}
          {spec.tags.map((tag) => (
            <Chip key={tag} label={tagLabel(tag)} />
          ))}
        </View>
      </View>

      {spec.missing.length > 0 ? (
        <Banner
          tone="accent"
          icon="information-circle-outline"
          title="AI đã tự đoán vài chỗ"
          body={`Bạn không nói rõ ${describeMissing(spec.missing)}. Sửa lại nếu chưa đúng.`}
        />
      ) : null}

      {result.problem ? (
        <Banner tone="warning" icon="warning-outline" title="Không né được hết" body={result.problem} />
      ) : null}

      <View style={{ gap: spacing.md }}>
        <Txt variant="micro" color="textFaint" style={{ letterSpacing: 0.8 }}>
          CHỌN MỘT PHƯƠNG ÁN
        </Txt>
        {result.options.map((option) => (
          <OptionCard
            key={option.id}
            option={option}
            selected={option.id === selectedId}
            onPress={() => onSelect(option.id)}
          />
        ))}
      </View>

      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Quay lại sửa yêu cầu">
        <Txt variant="label" color="accent" style={{ textAlign: 'center' }}>
          Không phương án nào ổn? Sửa lại yêu cầu
        </Txt>
      </Pressable>
    </View>
  );
}

function OptionCard({
  option,
  selected,
  onPress,
}: {
  option: PlanOption;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const hasWarning = option.warnings.length > 0;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${option.label}. ${option.reason}`}
      style={({ pressed }) => [
        styles.option,
        {
          backgroundColor: selected ? colors.accentSoft : colors.surface,
          borderColor: selected ? colors.accent : colors.border,
          borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.optionHeader}>
        <Ionicons
          name={selected ? 'radio-button-on' : 'radio-button-off'}
          size={20}
          color={selected ? colors.accent : colors.textFaint}
        />
        <Txt variant="bodyStrong" color={selected ? 'accent' : 'text'} style={{ flex: 1 }}>
          {option.label}
        </Txt>
        {hasWarning ? <Chip label="Có xung đột" tone="warning" /> : null}
      </View>

      <Txt variant="caption" color="textMuted">
        {option.reason}
      </Txt>

      {option.occurrences.length > 0 ? (
        <Txt variant="caption" color="textFaint">
          Buổi đầu: {formatDateTime(option.occurrences[0])} · {option.occurrences.length} buổi trong 4 tuần
        </Txt>
      ) : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.lg,
  },
  input: {
    minHeight: 110,
    fontSize: 17,
    lineHeight: 25,
    textAlignVertical: 'top',
    paddingBottom: spacing.md,
  },
  inputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
  },
  micButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radius.pill,
  },
  example: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  thinking: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    justifyContent: 'center',
    paddingVertical: spacing.lg,
  },
  specChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  option: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    gap: spacing.sm,
  },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
