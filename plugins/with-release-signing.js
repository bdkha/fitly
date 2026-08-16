const fs = require('fs');
const path = require('path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('@expo/config-plugins');

/**
 * Cấu hình ký bản release cho Android.
 *
 * Vì sao cần plugin thay vì sửa tay `android/app/build.gradle`: thư mục `android/`
 * được SINH LẠI mỗi lần chạy prebuild, nên mọi sửa tay trong đó sẽ biến mất.
 * Plugin chạy trong chính quá trình prebuild nên cấu hình luôn được áp lại.
 *
 * Mặc định của template Expo là ký bản release bằng KHÓA DEBUG — bản dựng ra
 * trông như release nhưng không phải, và không thể cập nhật bằng khóa thật sau này.
 *
 * Khóa và mật khẩu nằm ở `credentials/` (đã gitignore), ngoài `android/`.
 * Không có file đó thì plugin bỏ qua, bản debug vẫn build được như thường.
 */

const KEYSTORE_FILE = 'fitly-release.keystore';
const CREDENTIALS_DIR = 'credentials';
const PROPERTIES_FILE = 'keystore.properties';

const PROP_STORE_FILE = 'FITLY_UPLOAD_STORE_FILE';
const PROP_KEY_ALIAS = 'FITLY_UPLOAD_KEY_ALIAS';
const PROP_STORE_PASSWORD = 'FITLY_UPLOAD_STORE_PASSWORD';
const PROP_KEY_PASSWORD = 'FITLY_UPLOAD_KEY_PASSWORD';

function readCredentials(projectRoot) {
  const file = path.join(projectRoot, CREDENTIALS_DIR, PROPERTIES_FILE);
  if (!fs.existsSync(file)) return null;

  const result = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    result[trimmed.slice(0, separator).trim()] = trimmed.slice(separator + 1).trim();
  }

  const required = [PROP_STORE_FILE, PROP_KEY_ALIAS, PROP_STORE_PASSWORD, PROP_KEY_PASSWORD];
  return required.every((key) => result[key]) ? result : null;
}

/** Chép keystore vào android/app/ để Gradle tìm thấy bằng đường dẫn tương đối. */
const withKeystoreFile = (config) =>
  withDangerousMod(config, [
    'android',
    (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const credentials = readCredentials(projectRoot);
      if (!credentials) return cfg;

      const source = path.join(projectRoot, CREDENTIALS_DIR, credentials[PROP_STORE_FILE]);
      if (!fs.existsSync(source)) {
        console.warn(`[with-release-signing] Không tìm thấy keystore: ${source}`);
        return cfg;
      }

      const destination = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        credentials[PROP_STORE_FILE],
      );
      fs.copyFileSync(source, destination);
      return cfg;
    },
  ]);

/** Đưa mật khẩu vào android/gradle.properties (thư mục này đã gitignore). */
const withSigningProperties = (config) =>
  withGradleProperties(config, (cfg) => {
    const credentials = readCredentials(cfg.modRequest.projectRoot);
    if (!credentials) return cfg;

    for (const key of [PROP_STORE_FILE, PROP_KEY_ALIAS, PROP_STORE_PASSWORD, PROP_KEY_PASSWORD]) {
      const existing = cfg.modResults.find(
        (item) => item.type === 'property' && item.key === key,
      );
      if (existing) existing.value = credentials[key];
      else cfg.modResults.push({ type: 'property', key, value: credentials[key] });
    }
    return cfg;
  });

/** Thêm signingConfigs.release và cho buildType release dùng nó. */
const withReleaseSigningConfig = (config) =>
  withAppBuildGradle(config, (cfg) => {
    if (!readCredentials(cfg.modRequest.projectRoot)) return cfg;

    let contents = cfg.modResults.contents;
    if (contents.includes('signingConfigs.release')) return cfg; // đã áp rồi

    const releaseBlock = `    signingConfigs {
        release {
            if (project.hasProperty('${PROP_STORE_FILE}')) {
                storeFile file(${PROP_STORE_FILE})
                storePassword ${PROP_STORE_PASSWORD}
                keyAlias ${PROP_KEY_ALIAS}
                keyPassword ${PROP_KEY_PASSWORD}
            }
        }`;

    contents = contents.replace(/ {4}signingConfigs \{/, releaseBlock);

    // Chỉ đổi dòng trong buildType release — buildType debug vẫn dùng khóa debug.
    contents = contents.replace(
      /\/\/ Caution! In production[\s\S]*?signingConfig signingConfigs\.debug/,
      'signingConfig signingConfigs.release',
    );

    cfg.modResults.contents = contents;
    return cfg;
  });

module.exports = (config) =>
  withReleaseSigningConfig(withSigningProperties(withKeystoreFile(config)));
