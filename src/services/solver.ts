import type { ReminderSpec } from '../domain/spec';
import { tagLabel } from '../domain/tags';
import {
  DAY_MS,
  MINUTE_MS,
  addDays,
  circularGaps,
  dateKeyAt,
  formatWeekdays,
  hhmmToMinutes,
  minutesToHhmm,
  overlaps,
  spreadPenalty,
  startOfDay,
  toDateKey,
} from '../domain/time';

/**
 * SOLVER — tầng 2 của kiến trúc AI.
 *
 * LLM chỉ đưa ra *ý định* (ReminderSpec). Toàn bộ việc chọn ngày giờ cụ thể xảy
 * ra ở đây: code thường, deterministic, test được, chạy offline, không tốn token.
 *
 * Đầu ra là 2–3 PHƯƠNG ÁN kèm lý do tiếng Việt để người dùng chọn — đúng như đã
 * chốt khi thảo luận. Solver không bao giờ tự quyết thay người dùng.
 */

/** Một khoảng thời gian đã bị chiếm. Cố ý tổng quát để sau này cắm thêm lịch hệ thống. */
export interface BusyBlock {
  start: number;
  end: number;
  tags: string[];
  title: string;
  sourceId: string;
}

export interface SolveInput {
  spec: ReminderSpec;
  busy: BusyBlock[];
  now: Date;
  /** Số ngày sinh trước để xem trước và để chấm điểm xung đột. */
  horizonDays?: number;
}

export interface PlanOption {
  id: string;
  /** "T3/T5/T7 lúc 22:00" */
  label: string;
  /** Lý do bằng tiếng Việt, hiện thẳng trên màn duyệt. */
  reason: string;
  weekdays: number[];
  timeOfDay: string;
  /** epoch ms của các buổi trong horizon. */
  occurrences: number[];
  /** Đã né được gì — quan trọng để người dùng tin vào kết quả. */
  avoided: string[];
  /** Xung đột còn sót lại, nói thẳng thay vì giấu. */
  warnings: string[];
  score: number;
}

export interface SolveResult {
  options: PlanOption[];
  /** Khi không sinh nổi phương án nào — nói rõ vướng ở đâu. */
  problem?: string;
}

const DEFAULT_HORIZON_DAYS = 28;

// ---------------------------------------------------------------------------

function parsedConstraints(spec: ReminderSpec) {
  const avoidTags: string[] = [];
  const avoidWeekdays: number[] = [];
  const preferWeekdays: number[] = [];
  let minGapHours = 0;

  for (const c of spec.constraints) {
    switch (c.kind) {
      case 'avoid_same_day_tag':
        avoidTags.push(c.value);
        break;
      case 'avoid_weekday': {
        const n = Number(c.value);
        if (Number.isInteger(n) && n >= 0 && n <= 6) avoidWeekdays.push(n);
        break;
      }
      case 'prefer_weekday': {
        const n = Number(c.value);
        if (Number.isInteger(n) && n >= 0 && n <= 6) preferWeekdays.push(n);
        break;
      }
      case 'min_gap_hours': {
        const n = Number(c.value);
        if (Number.isFinite(n) && n > 0) minGapHours = n;
        break;
      }
    }
  }
  return { avoidTags, avoidWeekdays, preferWeekdays, minGapHours };
}

/**
 * Những thứ trong tuần đang bị "chiếm" bởi tag cần né.
 * Đây chính là cơ chế làm cho "tránh các nhắc nhở tập tay" hoạt động.
 */
function blockedWeekdaysByTag(busy: BusyBlock[], avoidTags: string[]) {
  const byWeekday = new Map<number, Set<string>>();
  const titlesByTag = new Map<string, Set<string>>();

  if (avoidTags.length === 0) return { byWeekday, titlesByTag };

  for (const block of busy) {
    const hit = block.tags.filter((t) => avoidTags.includes(t));
    if (hit.length === 0) continue;

    const weekday = new Date(block.start).getDay();
    if (!byWeekday.has(weekday)) byWeekday.set(weekday, new Set());
    for (const tag of hit) {
      byWeekday.get(weekday)!.add(tag);
      if (!titlesByTag.has(tag)) titlesByTag.set(tag, new Set());
      titlesByTag.get(tag)!.add(block.title);
    }
  }
  return { byWeekday, titlesByTag };
}

/**
 * Sinh các bộ thứ-trong-tuần ứng viên cho "N buổi mỗi tuần".
 *
 * Với mỗi mốc bắt đầu 0..6, rải N ngày cách đều nhau quanh vòng 7 ngày. Cách này
 * cho ra đúng các mẫu quen thuộc: N=3 → T2/T4/T6, T3/T5/T7, ...
 */
function candidateWeekdaySets(count: number): number[][] {
  const n = Math.min(Math.max(count, 1), 7);
  const seen = new Set<string>();
  const out: number[][] = [];

  for (let start = 0; start < 7; start++) {
    const set: number[] = [];
    for (let i = 0; i < n; i++) {
      set.push((start + Math.round((i * 7) / n)) % 7);
    }
    const unique = [...new Set(set)].sort((a, b) => a - b);
    if (unique.length !== n) continue;
    const key = unique.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(unique);
  }
  return out;
}

/** Sinh các giờ ứng viên trong cửa sổ mong muốn: giữa trước, rồi mép. */
function candidateTimes(spec: ReminderSpec): string[] {
  const start = hhmmToMinutes(spec.preferredWindow.start);
  let end = hhmmToMinutes(spec.preferredWindow.end);
  if (end <= start) end = start; // cửa sổ hỏng hoặc vắt qua nửa đêm → coi như một điểm

  const mid = Math.round((start + end) / 2 / 5) * 5;
  const times = [mid, start, end];
  if (end - start >= 30) {
    times.push(Math.round((start + mid) / 2 / 5) * 5, Math.round((mid + end) / 2 / 5) * 5);
  }
  return [...new Set(times)].map(minutesToHhmm);
}

/** Trải các thứ-trong-tuần thành mốc thời gian thật trong horizon. */
function expandOccurrences(
  weekdays: number[],
  timeOfDay: string,
  from: Date,
  horizonDays: number,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): number[] {
  const out: number[] = [];
  const begin = startDate ? new Date(Math.max(dateKeyAt(startDate, '00:00').getTime(), from.getTime())) : from;
  const limit = endDate ? dateKeyAt(endDate, '23:59').getTime() : Infinity;
  const cursor = startOfDay(begin);

  for (let i = 0; i <= horizonDays; i++) {
    const day = addDays(cursor, i);
    if (!weekdays.includes(day.getDay())) continue;
    const at = dateKeyAt(toDateKey(day), timeOfDay).getTime();
    if (at < from.getTime()) continue; // đừng xếp vào quá khứ
    if (at > limit) break;
    out.push(at);
  }
  return out;
}

// ---------------------------------------------------------------------------

interface ScoredCandidate {
  weekdays: number[];
  timeOfDay: string;
  occurrences: number[];
  score: number;
  avoided: string[];
  warnings: string[];
  tagClashDays: number;
  overlapCount: number;
}

function scoreCandidate(
  weekdays: number[],
  timeOfDay: string,
  spec: ReminderSpec,
  busy: BusyBlock[],
  now: Date,
  horizonDays: number,
  parsed: ReturnType<typeof parsedConstraints>,
  blocked: ReturnType<typeof blockedWeekdaysByTag>,
): ScoredCandidate {
  const occurrences = expandOccurrences(
    weekdays,
    timeOfDay,
    now,
    horizonDays,
    spec.startDate,
    spec.endDate,
  );

  const durationMs = spec.durationMin * MINUTE_MS;
  const warnings: string[] = [];
  const avoided: string[] = [];

  // 1. Đụng tag cần né — vi phạm nặng nhất.
  let tagClashDays = 0;
  const clashedTags = new Set<string>();
  for (const wd of weekdays) {
    const tags = blocked.byWeekday.get(wd);
    if (tags && tags.size > 0) {
      tagClashDays++;
      tags.forEach((t) => clashedTags.add(t));
    }
  }

  // 2. Chồng lấn thời gian thật với việc đã có.
  let overlapCount = 0;
  const overlapTitles = new Set<string>();
  for (const at of occurrences) {
    for (const block of busy) {
      if (overlaps(at, at + durationMs, block.start, block.end)) {
        overlapCount++;
        overlapTitles.add(block.title);
      }
    }
  }

  // 3. Khoảng cách tối thiểu giữa các buổi của chính nhắc nhở này.
  let gapViolations = 0;
  if (parsed.minGapHours > 0) {
    const minGapMs = parsed.minGapHours * 3_600_000;
    for (let i = 1; i < occurrences.length; i++) {
      if (occurrences[i] - occurrences[i - 1] < minGapMs) gapViolations++;
    }
  }

  const avoidWeekdayHits = weekdays.filter((d) => parsed.avoidWeekdays.includes(d)).length;
  const preferWeekdayHits = weekdays.filter((d) => parsed.preferWeekdays.includes(d)).length;

  // 4. Lệch bao xa so với giờ lý tưởng (giữa cửa sổ).
  const windowMid =
    (hhmmToMinutes(spec.preferredWindow.start) + hhmmToMinutes(spec.preferredWindow.end)) / 2;
  const timeDrift = Math.abs(hhmmToMinutes(timeOfDay) - windowMid);

  const score =
    tagClashDays * 1000 +
    avoidWeekdayHits * 800 +
    overlapCount * 120 +
    gapViolations * 60 +
    spreadPenalty(weekdays) * 25 +
    timeDrift * 0.5 -
    preferWeekdayHits * 200;

  // Diễn giải cho người dùng đọc.
  if (parsed.avoidTags.length > 0) {
    for (const tag of parsed.avoidTags) {
      const titles = blocked.titlesByTag.get(tag);
      if (!titles || titles.size === 0) {
        avoided.push(`Chưa có nhắc nhở nào gắn tag "${tagLabel(tag)}" để né`);
      } else if (!clashedTags.has(tag)) {
        avoided.push(`Đã né ${[...titles].join(', ')} (${tagLabel(tag)})`);
      }
    }
  }
  if (clashedTags.size > 0) {
    const names = [...clashedTags].map(tagLabel).join(', ');
    warnings.push(`Vẫn trùng ngày với nhắc nhở nhóm ${names}`);
  }
  if (overlapTitles.size > 0) {
    warnings.push(`Trùng giờ với: ${[...overlapTitles].slice(0, 3).join(', ')}`);
  }
  if (gapViolations > 0) {
    warnings.push(`${gapViolations} buổi cách nhau dưới ${parsed.minGapHours}h`);
  }

  return {
    weekdays,
    timeOfDay,
    occurrences,
    score,
    avoided,
    warnings,
    tagClashDays,
    overlapCount,
  };
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

function buildReason(c: ScoredCandidate, spec: ReminderSpec): string {
  const parts: string[] = [];

  if (c.weekdays.length === 7) {
    parts.push('mỗi ngày');
  } else if (c.weekdays.length > 1) {
    const gaps = circularGaps(c.weekdays);
    const min = Math.min(...gaps);
    const max = Math.max(...gaps);
    // 3 buổi trong 7 ngày không bao giờ chia đều tuyệt đối được, nên nêu khoảng.
    const gapText = min === max ? `cách nhau ${min} ngày` : `cách nhau ${min}–${max} ngày`;
    parts.push(`rải đều ${formatWeekdays(c.weekdays)}, ${gapText}`);
  } else {
    parts.push(`xếp vào ${formatWeekdays(c.weekdays)}`);
  }

  const windowMid =
    (hhmmToMinutes(spec.preferredWindow.start) + hhmmToMinutes(spec.preferredWindow.end)) / 2;
  if (Math.abs(hhmmToMinutes(c.timeOfDay) - windowMid) <= 5) {
    parts.push('đúng giữa khung giờ bạn muốn');
  }

  if (c.avoided.length > 0) parts.push(...c.avoided);
  if (c.warnings.length > 0) parts.push(`⚠ ${c.warnings.join('; ')}`);

  return parts.map(capitalize).join('. ') + '.';
}

// ---------------------------------------------------------------------------

export function solve(input: SolveInput): SolveResult {
  const { spec, busy, now } = input;
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS;
  const parsed = parsedConstraints(spec);
  const blocked = blockedWeekdaysByTag(busy, parsed.avoidTags);
  const times = candidateTimes(spec);

  // Bộ thứ-trong-tuần ứng viên, tùy kiểu tần suất.
  let weekdaySets: number[][];
  switch (spec.frequency.kind) {
    case 'daily':
      weekdaySets = [[0, 1, 2, 3, 4, 5, 6]];
      break;
    case 'weekly_days': {
      const days = spec.frequency.weekdays ?? [];
      if (days.length === 0) {
        return { options: [], problem: 'Bạn có nói thứ cụ thể nhưng tôi không đọc được thứ nào.' };
      }
      weekdaySets = [[...new Set(days)].sort((a, b) => a - b)];
      break;
    }
    case 'weekly_count':
      weekdaySets = candidateWeekdaySets(spec.frequency.value ?? 1);
      break;
    case 'once':
    case 'interval_days':
      // Cả hai đều xử lý riêng bên dưới.
      weekdaySets = [];
      break;
  }

  if (spec.frequency.kind === 'once') {
    return solveOnce(spec, busy, now, times, parsed);
  }
  if (spec.frequency.kind === 'interval_days') {
    return solveInterval(spec, busy, now, horizonDays, times);
  }

  const scored: ScoredCandidate[] = [];
  for (const weekdays of weekdaySets) {
    for (const timeOfDay of times) {
      scored.push(
        scoreCandidate(weekdays, timeOfDay, spec, busy, now, horizonDays, parsed, blocked),
      );
    }
  }

  if (scored.length === 0) {
    return { options: [], problem: 'Không sinh được phương án nào từ yêu cầu này.' };
  }

  scored.sort((a, b) => a.score - b.score);

  // Lấy tối đa 3 phương án KHÁC NHAU về bộ thứ — đưa 3 biến thể giờ của cùng
  // một bộ thứ thì người dùng không có lựa chọn thật.
  const picked: ScoredCandidate[] = [];
  const seenWeekdays = new Set<string>();
  for (const c of scored) {
    const key = c.weekdays.join(',');
    if (seenWeekdays.has(key)) continue;
    seenWeekdays.add(key);
    picked.push(c);
    if (picked.length === 3) break;
  }

  const allClash = picked.every((c) => c.tagClashDays > 0);
  const problem =
    allClash && parsed.avoidTags.length > 0
      ? `Không có cách nào tránh hết ${parsed.avoidTags
          .map(tagLabel)
          .join(', ')} với ${spec.frequency.value ?? '?'} buổi/tuần. Thử giảm số buổi hoặc bỏ bớt ràng buộc.`
      : undefined;

  return {
    options: picked.map((c, i) => ({
      id: `opt-${i + 1}`,
      label: `${formatWeekdays(c.weekdays)} lúc ${c.timeOfDay}`,
      reason: buildReason(c, spec),
      weekdays: c.weekdays,
      timeOfDay: c.timeOfDay,
      occurrences: c.occurrences,
      avoided: c.avoided,
      warnings: c.warnings,
      score: c.score,
    })),
    problem,
  };
}

function solveOnce(
  spec: ReminderSpec,
  busy: BusyBlock[],
  now: Date,
  times: string[],
  parsed: ReturnType<typeof parsedConstraints>,
): SolveResult {
  const durationMs = spec.durationMin * MINUTE_MS;
  const baseDay = spec.startDate ? dateKeyAt(spec.startDate, '00:00') : now;
  const options: PlanOption[] = [];

  for (let dayOffset = 0; dayOffset < 14 && options.length < 3; dayOffset++) {
    const day = addDays(startOfDay(baseDay), dayOffset);
    if (parsed.avoidWeekdays.includes(day.getDay())) continue;

    for (const timeOfDay of times) {
      const at = dateKeyAt(toDateKey(day), timeOfDay).getTime();
      if (at < now.getTime()) continue;

      const clash = busy.find((b) => overlaps(at, at + durationMs, b.start, b.end));
      options.push({
        id: `opt-${options.length + 1}`,
        label: `${formatWeekdays([day.getDay()])} ${toDateKey(day).slice(5).replace('-', '/')} lúc ${timeOfDay}`,
        reason: clash
          ? `Một lần duy nhất. ⚠ Trùng giờ với ${clash.title}.`
          : 'Một lần duy nhất, không trùng với việc nào đang có.',
        weekdays: [day.getDay()],
        timeOfDay,
        occurrences: [at],
        avoided: [],
        warnings: clash ? [`Trùng giờ với ${clash.title}`] : [],
        score: clash ? 100 : 0,
      });
      break; // mỗi ngày chỉ lấy một giờ, để phương án khác nhau về NGÀY
    }
  }

  if (options.length === 0) {
    return { options: [], problem: 'Không tìm được thời điểm phù hợp trong 2 tuần tới.' };
  }
  return { options: options.slice(0, 3) };
}

function solveInterval(
  spec: ReminderSpec,
  busy: BusyBlock[],
  now: Date,
  horizonDays: number,
  times: string[],
): SolveResult {
  const every = spec.frequency.value ?? 2;
  const durationMs = spec.durationMin * MINUTE_MS;
  const options: PlanOption[] = [];

  for (const timeOfDay of times.slice(0, 3)) {
    const occurrences: number[] = [];
    const base = spec.startDate ? dateKeyAt(spec.startDate, '00:00') : startOfDay(now);
    for (let i = 0; i * every <= horizonDays; i++) {
      const at = dateKeyAt(toDateKey(addDays(base, i * every)), timeOfDay).getTime();
      if (at >= now.getTime()) occurrences.push(at);
    }
    const overlapCount = occurrences.filter((at) =>
      busy.some((b) => overlaps(at, at + durationMs, b.start, b.end)),
    ).length;

    options.push({
      id: `opt-${options.length + 1}`,
      label: `Cách ${every} ngày, lúc ${timeOfDay}`,
      reason:
        overlapCount > 0
          ? `Lặp cách ${every} ngày. ⚠ ${overlapCount} buổi trùng giờ với việc đang có.`
          : `Lặp cách ${every} ngày, không trùng việc nào.`,
      weekdays: [...new Set(occurrences.map((at) => new Date(at).getDay()))],
      timeOfDay,
      occurrences,
      avoided: [],
      warnings: overlapCount > 0 ? [`${overlapCount} buổi trùng giờ`] : [],
      score: overlapCount * 100,
    });
  }

  options.sort((a, b) => a.score - b.score);
  return { options: options.slice(0, 3) };
}

/** Chuyển occurrence đã lưu thành BusyBlock để đưa vào solver. */
export function toBusyBlocks(
  rows: { scheduledAt: number; reminderId: string; title: string; tags: string[]; durationMin: number }[],
): BusyBlock[] {
  return rows.map((r) => ({
    start: r.scheduledAt,
    end: r.scheduledAt + r.durationMin * MINUTE_MS,
    tags: r.tags,
    title: r.title,
    sourceId: r.reminderId,
  }));
}

export const _internal = { candidateWeekdaySets, candidateTimes, expandOccurrences, DAY_MS };
