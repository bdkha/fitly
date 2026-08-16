/**
 * Sinh toàn bộ icon và splash của Fitly từ MỘT nguồn hình học duy nhất.
 * Chạy: npm run icons
 *
 * Cố ý làm thành script thay vì xuất tay: đổi dấu hiệu nhận diện thì chỉ cần
 * sửa vài con số ở đây rồi chạy lại, thay vì mở lại công cụ vẽ và xuất 7 file
 * bằng tay với rủi ro lệch kích thước.
 *
 * Hình học lấy từ bộ icon đã duyệt (artboard 1024x1024).
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUT = path.join(__dirname, '..', 'assets', 'images');

const COLOR = {
  accent: '#3560E0',
  accentDark: '#7C9EFF',
  tint: '#A9C0FF',
  offWhite: '#FBFBFD',
  darkBg: '#0E1015',
};

/** Chữ F ghép từ ba thanh bo tròn — đọc được như các khối trong lịch. */
const BARS = `
  <rect x="282" y="282" width="118" height="460" rx="59"/>
  <rect x="282" y="282" width="460" height="118" rx="59"/>
  <rect x="282" y="468" width="300" height="118" rx="59"/>`;

/** Khối vừa "trượt vào chỗ trống" — phần kể chuyện của dấu hiệu. */
const DOT = `<circle cx="683" cy="527" r="59"/>`;

const svg = (body, size = 1024) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${body}</svg>`;

const ASSETS = [
  {
    file: 'icon.png',
    size: 1024,
    note: 'Icon chính (iOS + dùng chung). Nền đục, không bo góc — hệ điều hành tự bo.',
    svg: svg(`
      <rect width="1024" height="1024" fill="${COLOR.accent}"/>
      <g fill="${COLOR.offWhite}">${BARS}</g>
      <g fill="${COLOR.tint}">${DOT}</g>`),
  },
  {
    file: 'android-icon-foreground.png',
    size: 1024,
    note: 'Lớp trên của adaptive icon. Nội dung nằm gọn trong vòng an toàn 682px.',
    svg: svg(`
      <g fill="${COLOR.offWhite}">${BARS}</g>
      <g fill="${COLOR.tint}">${DOT}</g>`),
  },
  {
    file: 'android-icon-background.png',
    size: 1024,
    note: 'Lớp nền adaptive icon. Màu phẳng — Android trượt hai lớp lệch nhau, có chi tiết là thành nhiễu.',
    svg: svg(`<rect width="1024" height="1024" fill="${COLOR.accent}"/>`),
  },
  {
    file: 'android-icon-monochrome.png',
    size: 1024,
    note: 'Icon theo theme VÀ icon thông báo. Android bỏ hết màu, chỉ giữ kênh alpha. BỎ chấm tròn: khe hở 42px quy về 24dp chỉ còn ~1px, sẽ dính thành vệt.',
    svg: svg(`<g fill="#FFFFFF">${BARS}</g>`),
  },
  {
    file: 'splash-icon.png',
    size: 512,
    note: 'Splash sáng. Hiện ở bề ngang 76px nên phải đọc được ở cỡ đó.',
    svg: svg(
      `<g fill="${COLOR.accent}">${BARS}</g>
       <g fill="${COLOR.accent}" opacity="0.45">${DOT}</g>`,
      512,
    ),
  },
  {
    file: 'splash-icon-dark.png',
    size: 512,
    note: 'Splash tối. Dùng accent bản dark cho đủ tương phản trên nền #0E1015.',
    svg: svg(
      `<g fill="${COLOR.accentDark}">${BARS}</g>
       <g fill="${COLOR.accentDark}" opacity="0.45">${DOT}</g>`,
      512,
    ),
  },
  {
    file: 'favicon.png',
    size: 48,
    note: 'Favicon web. Không dùng tới vì app chỉ chạy mobile, nhưng app.json vẫn trỏ tới.',
    svg: svg(`
      <rect width="1024" height="1024" fill="${COLOR.accent}"/>
      <g fill="${COLOR.offWhite}">${BARS}</g>`),
  },
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  for (const asset of ASSETS) {
    const target = path.join(OUT, asset.file);
    await sharp(Buffer.from(asset.svg), { density: 384 })
      .resize(asset.size, asset.size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toFile(target);

    const bytes = fs.statSync(target).size;
    console.log(`✓ ${asset.file.padEnd(30)} ${String(asset.size).padStart(4)}px  ${String(Math.round(bytes / 1024)).padStart(4)} KB`);
    console.log(`  ${asset.note}`);
  }

  console.log('\nXong. Chạy `npx expo prebuild --platform android --clean` rồi build lại để icon mới có hiệu lực.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
