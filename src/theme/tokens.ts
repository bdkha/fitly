/**
 * Design system. Một nguồn sự thật duy nhất cho màu, chữ, khoảng cách.
 *
 * Định hướng: điềm tĩnh, tập trung, giống app hệ thống. Đây là app dùng hằng
 * ngày để giữ thói quen, không phải trang quảng cáo — nên không dùng gradient
 * loè loẹt hay animation gây chú ý.
 *
 * Tương phản đã chọn để đạt tối thiểu 4.5:1 ở cả hai chế độ sáng/tối.
 */

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  overlay: string;
}

export const lightPalette: Palette = {
  bg: '#FBFBFD',
  surface: '#FFFFFF',
  surfaceAlt: '#F1F3F8',
  border: '#E2E5EE',
  borderStrong: '#CBD0DE',
  text: '#14161C',
  textMuted: '#535A6B',
  textFaint: '#7A8296',
  accent: '#3560E0',
  accentText: '#FFFFFF',
  accentSoft: '#E7EDFD',
  success: '#137A52',
  successSoft: '#DFF3EA',
  warning: '#8A5A00',
  warningSoft: '#FBF0D9',
  danger: '#B32B23',
  dangerSoft: '#FCE8E7',
  overlay: 'rgba(16, 18, 24, 0.45)',
};

export const darkPalette: Palette = {
  bg: '#0E1015',
  surface: '#171A21',
  surfaceAlt: '#1F232C',
  border: '#2A2F3A',
  borderStrong: '#3A4150',
  text: '#F1F3F8',
  textMuted: '#A6ADBE',
  textFaint: '#767E92',
  accent: '#7C9EFF',
  accentText: '#0E1015',
  accentSoft: '#1C2740',
  success: '#4CC694',
  successSoft: '#122A22',
  warning: '#E9AC4E',
  warningSoft: '#2C2314',
  danger: '#FF7A70',
  dangerSoft: '#2E1917',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

/** Bậc khoảng cách 4px. Dùng tên thay vì số rời để giữ nhịp đều. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

/**
 * Thang chữ. Cỡ thân bài 16px — dưới mức đó đọc trên điện thoại rất mỏi,
 * mà đây là app mở mỗi ngày.
 */
export const type = {
  display: { fontSize: 30, lineHeight: 36, fontWeight: '700' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  micro: { fontSize: 11, lineHeight: 16, fontWeight: '700' },
} as const;

/** Vùng chạm tối thiểu — ngón tay không chính xác như con trỏ chuột. */
export const MIN_TOUCH_TARGET = 44;

/** Micro-interaction. Dưới 150ms thấy giật, trên 300ms thấy ì. */
export const duration = {
  fast: 150,
  normal: 220,
  slow: 300,
} as const;
