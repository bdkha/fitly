import {
  GEMINI_RESPONSE_SCHEMA,
  reminderSpecSchema,
  type ReminderSpec,
} from '../domain/spec';
import { ALL_TAGS, tagLabel } from '../domain/tags';
import { WEEKDAY_LABELS_LONG, deviceTimezone, formatWeekdays, toDateKey } from '../domain/time';

/**
 * TẦNG 1 của kiến trúc AI: dịch câu nói của người dùng thành ReminderSpec.
 *
 * Model KHÔNG được chọn ngày giờ cụ thể — đó là việc của solver. Ở đây chỉ lấy
 * *ý định* có cấu trúc, rồi ép qua zod. Mọi thứ ra khỏi hàm này đều đã hợp lệ.
 */

export const DEFAULT_MODEL = 'gemini-2.5-flash';

const REQUEST_TIMEOUT_MS = 30_000;

export type GeminiErrorKind =
  | 'no_api_key'
  | 'invalid_api_key'
  | 'rate_limited'
  | 'network'
  | 'timeout'
  | 'bad_response'
  | 'server';

export class GeminiError extends Error {
  constructor(
    readonly kind: GeminiErrorKind,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

/** Nhắc nhở đang có, đưa vào context để AI biết phải né cái gì. */
export interface ExistingReminderContext {
  title: string;
  tags: string[];
  weekdays: number[];
  timeOfDay: string;
}

export interface GenerateSpecInput {
  apiKey: string;
  text: string;
  existing: ExistingReminderContext[];
  model?: string;
  now?: Date;
}

// ---------------------------------------------------------------------------

function buildSystemInstruction(now: Date, existing: ExistingReminderContext[]): string {
  const today = toDateKey(now);
  const weekdayName = WEEKDAY_LABELS_LONG[now.getDay()];

  const existingBlock =
    existing.length === 0
      ? 'Người dùng chưa có nhắc nhở nào.'
      : existing
          .map(
            (r) =>
              `- "${r.title}" | tag: ${r.tags.map(tagLabel).join(', ') || 'không có'} | ${formatWeekdays(r.weekdays)} lúc ${r.timeOfDay}`,
          )
          .join('\n');

  return `Bạn là bộ phân tích của một app nhắc nhở tiếng Việt. Nhiệm vụ duy nhất của bạn là chuyển câu nói của người dùng thành một ReminderSpec có cấu trúc.

HÔM NAY là ${weekdayName}, ${today}.

QUY TẮC TỐI QUAN TRỌNG — TUYỆT ĐỐI KHÔNG VI PHẠM:
1. KHÔNG chọn ngày cụ thể hay thứ cụ thể trừ khi người dùng nói rõ ràng. Một bộ giải lịch riêng sẽ làm việc đó. Bạn chỉ mô tả TẦN SUẤT.
   - "3 lần 1 tuần" → frequency = {kind: "weekly_count", value: 3}. KHÔNG tự chọn thứ 2/4/6.
   - "thứ 3 và thứ 5" → frequency = {kind: "weekly_days", weekdays: [2, 4]}.
2. CHỈ dùng tag trong danh sách cho sẵn: ${ALL_TAGS.join(', ')}. Không bao giờ tạo tag mới.
3. "khoảng 22h" là khung giờ linh hoạt → preferredWindow 21:30–22:30. "đúng 22h" là cố định → 22:00–22:00.
4. Câu nói kiểu "tránh/không trùng với các nhắc nhở tập tay" → constraint {kind: "avoid_same_day_tag", value: "arms"}. Ánh xạ tên tiếng Việt sang tag: tay→arms, chân→legs, ngực→chest, lưng→back, vai→shoulders, bụng→core.
5. Nếu là bài tập thể dục/gym thì type = "workout" và gắn cả tag nhóm cơ tương ứng.
6. Điền vào "missing" tên những trường bạn phải TỰ ĐOÁN vì người dùng không nói. Ví dụ người dùng không nói thời lượng thì thêm "durationMin". App sẽ hỏi lại người dùng, nên hãy trung thực.
7. title là tên ngắn gọn, KHÔNG chứa thông tin thời gian. "tập chân 3 lần 1 tuần lúc 22h" → title là "Tập chân".

NHẮC NHỞ NGƯỜI DÙNG ĐANG CÓ (dùng để hiểu họ muốn né cái gì):
${existingBlock}

Chỉ trả về JSON đúng schema. Không giải thích gì thêm.`;
}

async function postToGemini(
  apiKey: string,
  model: string,
  systemInstruction: string,
  userParts: { text: string }[],
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: userParts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          temperature: 0.2,
        },
      }),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GeminiError('timeout', 'AI phản hồi quá lâu. Thử lại hoặc nhập tay.');
    }
    throw new GeminiError('network', 'Không kết nối được tới AI. Kiểm tra mạng.', String(err));
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new GeminiError('invalid_api_key', 'API key không hợp lệ. Kiểm tra lại trong Cài đặt.', body);
    }
    if (response.status === 429) {
      throw new GeminiError('rate_limited', 'Đã vượt hạn mức Gemini. Đợi một lát rồi thử lại.', body);
    }
    throw new GeminiError('server', `AI trả về lỗi ${response.status}.`, body);
  }

  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new GeminiError('bad_response', 'AI trả về nội dung rỗng.', JSON.stringify(data).slice(0, 500));
  }
  return text;
}

// ---------------------------------------------------------------------------

/**
 * Gọi Gemini và trả về ReminderSpec ĐÃ hợp lệ.
 *
 * Thử lại đúng MỘT lần nếu schema sai, có kèm thông báo lỗi để model tự sửa.
 * Thất bại lần hai thì ném lỗi để UI mở form nhập tay — không bao giờ đoán bừa.
 */
export async function generateSpec(input: GenerateSpecInput): Promise<ReminderSpec> {
  const { apiKey, text, existing, model = DEFAULT_MODEL } = input;
  const now = input.now ?? new Date();

  if (!apiKey.trim()) {
    throw new GeminiError('no_api_key', 'Chưa có Gemini API key. Vào Cài đặt để nhập.');
  }

  const systemInstruction = buildSystemInstruction(now, existing);
  const parts = [{ text }];
  let lastIssue = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await postToGemini(
      apiKey,
      model,
      systemInstruction,
      attempt === 0
        ? parts
        : [
            ...parts,
            {
              text: `Lần trước bạn trả về JSON không hợp lệ. Lỗi: ${lastIssue}. Hãy trả lại đúng schema.`,
            },
          ],
    );

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      lastIssue = 'không phải JSON hợp lệ';
      continue;
    }

    const result = reminderSpecSchema.safeParse(parsedJson);
    if (result.success) {
      return normalizeSpec(result.data, now);
    }
    lastIssue = result.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
  }

  throw new GeminiError('bad_response', 'AI không trả về dữ liệu đúng định dạng.', lastIssue);
}

/** Vá những chỗ model hay để hở, để solver luôn nhận được spec dùng được. */
function normalizeSpec(spec: ReminderSpec, now: Date): ReminderSpec {
  const out = { ...spec };

  if (!out.startDate) out.startDate = toDateKey(now);

  // Cửa sổ giờ đảo ngược hoặc rỗng — coi như một điểm cố định.
  if (out.preferredWindow.end < out.preferredWindow.start) {
    out.preferredWindow = { start: out.preferredWindow.start, end: out.preferredWindow.start };
  }

  // weekly_count mà không có số buổi thì không giải được — mặc định 1 và báo thiếu.
  if (out.frequency.kind === 'weekly_count' && !out.frequency.value) {
    out.frequency = { ...out.frequency, value: 1 };
    if (!out.missing.includes('frequency.value')) out.missing = [...out.missing, 'frequency.value'];
  }
  if (out.frequency.kind === 'interval_days' && !out.frequency.value) {
    out.frequency = { ...out.frequency, value: 2 };
    if (!out.missing.includes('frequency.value')) out.missing = [...out.missing, 'frequency.value'];
  }

  return out;
}

/** Nhãn tiếng Việt cho các trường trong `missing`, để UI hỏi lại cho tự nhiên. */
export const MISSING_FIELD_LABELS: Record<string, string> = {
  durationMin: 'thời lượng mỗi buổi',
  'frequency.value': 'số buổi mỗi tuần',
  preferredWindow: 'khung giờ',
  startDate: 'ngày bắt đầu',
  endDate: 'ngày kết thúc',
  tags: 'nhóm/phân loại',
  title: 'tên nhắc nhở',
};

export function describeMissing(fields: string[]): string {
  const labels = fields.map((f) => MISSING_FIELD_LABELS[f] ?? f);
  return labels.join(', ');
}

export { deviceTimezone };
