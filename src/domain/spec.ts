import { z } from 'zod';

import { ALL_TAGS } from './tags';

/**
 * ReminderSpec — HỢP ĐỒNG giữa LLM và phần còn lại của app.
 *
 * Nguyên tắc cốt lõi của kiến trúc: LLM chỉ dịch câu nói thành *ý định* có cấu
 * trúc. Nó KHÔNG được chọn ngày giờ cụ thể — việc đó do solver (code thường,
 * deterministic, test được) làm ở bước sau.
 */

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const FREQUENCY_KINDS = [
  'once',
  'daily',
  'weekly_count',
  'weekly_days',
  'interval_days',
] as const;

export const CONSTRAINT_KINDS = [
  'avoid_same_day_tag',
  'min_gap_hours',
  'avoid_weekday',
  'prefer_weekday',
] as const;

export const frequencySchema = z.object({
  kind: z.enum(FREQUENCY_KINDS),
  /** weekly_count → số buổi/tuần; interval_days → cách N ngày */
  value: z.number().int().min(1).max(30).nullish(),
  /** 0 = Chủ nhật … 6 = Thứ bảy. Chỉ dùng khi kind = 'weekly_days' */
  weekdays: z.array(z.number().int().min(0).max(6)).nullish(),
});

export const constraintSchema = z.object({
  kind: z.enum(CONSTRAINT_KINDS),
  /** Ý nghĩa phụ thuộc kind: tên tag, số giờ, hoặc số thứ trong tuần */
  value: z.string().min(1),
});

export const reminderSpecSchema = z.object({
  title: z.string().min(1).max(120),
  type: z.enum(['generic', 'workout']).default('generic'),
  tags: z.array(z.enum(ALL_TAGS)).default([]),
  frequency: frequencySchema,
  preferredWindow: z.object({
    start: z.string().regex(TIME_RE, 'giờ phải có dạng HH:MM'),
    end: z.string().regex(TIME_RE, 'giờ phải có dạng HH:MM'),
  }),
  durationMin: z.number().int().min(1).max(600).default(30),
  constraints: z.array(constraintSchema).default([]),
  startDate: z.string().regex(DATE_RE).nullish(),
  endDate: z.string().regex(DATE_RE).nullish(),
  notes: z.string().max(1000).nullish(),
  /** LLM tự đánh giá mức chắc chắn, 0..1 */
  confidence: z.number().min(0).max(1).default(0.5),
  /** Những gì LLM không suy ra được từ câu nói — UI sẽ hỏi lại */
  missing: z.array(z.string()).default([]),
});

export type ReminderSpec = z.infer<typeof reminderSpecSchema>;
export type FrequencySpec = z.infer<typeof frequencySchema>;
export type ConstraintSpec = z.infer<typeof constraintSchema>;

/**
 * Schema gửi cho Gemini ở chế độ structured output (tập con của OpenAPI 3.0).
 * Phải khớp với `reminderSpecSchema` ở trên — nếu sửa một bên nhớ sửa bên kia.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: {
      type: 'STRING',
      description: 'Tên ngắn gọn của nhắc nhở, tiếng Việt, không chứa thông tin thời gian.',
    },
    type: {
      type: 'STRING',
      enum: ['generic', 'workout'],
      description: "Dùng 'workout' nếu là bài tập thể dục/gym, còn lại 'generic'.",
    },
    tags: {
      type: 'ARRAY',
      items: { type: 'STRING', enum: [...ALL_TAGS] },
      description: 'Chỉ chọn trong danh sách cho sẵn. Tuyệt đối không tạo tag mới.',
    },
    frequency: {
      type: 'OBJECT',
      properties: {
        kind: { type: 'STRING', enum: [...FREQUENCY_KINDS] },
        value: {
          type: 'INTEGER',
          description: "weekly_count → số buổi mỗi tuần. interval_days → cách bao nhiêu ngày.",
          nullable: true,
        },
        weekdays: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description: 'Chỉ điền khi kind = weekly_days. 0 = Chủ nhật, 6 = Thứ bảy.',
          nullable: true,
        },
      },
      required: ['kind'],
    },
    preferredWindow: {
      type: 'OBJECT',
      description:
        'Cửa sổ giờ mong muốn dạng HH:MM. Nếu người dùng nói "khoảng 22h" thì mở rộng thành 21:30–22:30. Nếu nói giờ chính xác thì để cửa sổ hẹp.',
      properties: {
        start: { type: 'STRING' },
        end: { type: 'STRING' },
      },
      required: ['start', 'end'],
    },
    durationMin: { type: 'INTEGER', description: 'Thời lượng ước tính, phút.' },
    constraints: {
      type: 'ARRAY',
      description:
        'Ràng buộc xếp lịch. "tránh các nhắc nhở tập tay" → {kind: avoid_same_day_tag, value: arms}.',
      items: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', enum: [...CONSTRAINT_KINDS] },
          value: { type: 'STRING' },
        },
        required: ['kind', 'value'],
      },
    },
    startDate: { type: 'STRING', description: 'YYYY-MM-DD', nullable: true },
    endDate: { type: 'STRING', description: 'YYYY-MM-DD', nullable: true },
    notes: { type: 'STRING', nullable: true },
    confidence: { type: 'NUMBER', description: 'Mức chắc chắn của bạn, 0 đến 1.' },
    missing: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        'Tên các trường bạn phải đoán vì người dùng không nói rõ. App sẽ hỏi lại người dùng.',
    },
  },
  required: ['title', 'type', 'tags', 'frequency', 'preferredWindow', 'durationMin', 'confidence'],
} as const;
