import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import JSZip from 'jszip';

import { buildBackup, pruneMissingMedia, restoreBackup } from '../data/backup-repo';
import * as repo from '../data/repo';
import type { SqlDriver } from '../db/driver';
import {
  BACKUP_FILE_NAME,
  MEDIA_FOLDER,
  describeBackup,
  parseBackup,
} from '../domain/backup-format';
import { formatBytes } from './media';

/**
 * Sao lưu và khôi phục toàn bộ dữ liệu ra một file .zip.
 *
 * Dữ liệu nằm hoàn toàn trên máy, nên đây là thứ DUY NHẤT giúp bạn không mất
 * sạch khi đổi điện thoại. Gói zip gồm một file JSON và toàn bộ ảnh/video.
 *
 * LƯU Ý: quá trình nén giữ dữ liệu trong bộ nhớ, nên có ngưỡng cảnh báo dung
 * lượng. Điện thoại yếu mà gói vài trăm MB video thì sẽ hết bộ nhớ.
 */

/** Trên mức này thì cảnh báo trước khi xuất. */
export const LARGE_BACKUP_BYTES = 150 * 1024 * 1024;

function mediaDirectory(): Directory {
  const dir = new Directory(Paths.document, 'media');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

export interface BackupSizeEstimate {
  mediaBytes: number;
  mediaCount: number;
  isLarge: boolean;
  label: string;
}

export function estimateBackupSize(db: SqlDriver): BackupSizeEstimate {
  const mediaBytes = repo.totalMediaBytes(db);
  const mediaCount = repo.listExercises(db).reduce((sum, e) => sum + e.mediaCount, 0);
  return {
    mediaBytes,
    mediaCount,
    isLarge: mediaBytes > LARGE_BACKUP_BYTES,
    label: formatBytes(mediaBytes),
  };
}

export type ExportResult =
  | { ok: true; uri: string; bytes: number }
  | { ok: false; message: string };

export async function exportBackup(db: SqlDriver): Promise<ExportResult> {
  try {
    const zip = new JSZip();
    const mediaFiles: Record<string, string> = {};

    // Gom mọi file media thật sự còn tồn tại trên đĩa.
    for (const row of allMediaRows(db)) {
      for (const [uri, suffix] of [
        [row.localUri, ''],
        [row.thumbUri, '-thumb'],
      ] as const) {
        if (!uri) continue;
        const file = new File(uri);
        if (!file.exists) continue;

        const name = `${MEDIA_FOLDER}${row.id}${suffix}-${basename(uri)}`;
        zip.file(name, await file.base64(), { base64: true });
        if (suffix === '') mediaFiles[row.id] = name;
      }
    }

    const backup = buildBackup(db, mediaFiles);
    zip.file(BACKUP_FILE_NAME, JSON.stringify(backup));

    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const output = new File(Paths.cache, `fitly-${stamp}.zip`);
    if (output.exists) output.delete();
    output.create();
    output.write(bytes);

    return { ok: true, uri: output.uri, bytes: bytes.byteLength };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error && error.message.includes('memory')
          ? 'Không đủ bộ nhớ để nén. Thử xóa bớt video rồi xuất lại.'
          : 'Không tạo được file sao lưu.',
    };
  }
}

export async function shareBackup(uri: string): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(uri, {
    mimeType: 'application/zip',
    dialogTitle: 'Lưu bản sao lưu Fitly',
  });
  return true;
}

export type ImportResult =
  | { ok: true; summary: string; mediaRestored: number; mediaMissing: number }
  | { ok: false; reason: 'cancelled' | 'invalid' | 'failed'; message: string };

/**
 * Chọn file .zip rồi khôi phục. THAY THẾ toàn bộ dữ liệu hiện có — người gọi
 * phải hỏi xác nhận trước.
 */
export async function importBackup(db: SqlDriver): Promise<ImportResult> {
  let picked: DocumentPicker.DocumentPickerResult;
  try {
    picked = await DocumentPicker.getDocumentAsync({
      type: ['application/zip', 'application/octet-stream', '*/*'],
      copyToCacheDirectory: true,
    });
  } catch {
    return { ok: false, reason: 'failed', message: 'Không mở được trình chọn file.' };
  }

  if (picked.canceled || picked.assets.length === 0) {
    return { ok: false, reason: 'cancelled', message: '' };
  }

  try {
    const zip = await JSZip.loadAsync(await new File(picked.assets[0].uri).base64(), {
      base64: true,
    });

    const entry = zip.file(BACKUP_FILE_NAME);
    if (!entry) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'File zip này không chứa dữ liệu Fitly.',
      };
    }

    const parsed = parseBackup(JSON.parse(await entry.async('string')));
    if (!parsed.ok) {
      return { ok: false, reason: 'invalid', message: parsed.message };
    }

    // Ghi file media ra trước, để biết cái nào thật sự khôi phục được.
    const dir = mediaDirectory();
    const restoredIds = new Set<string>();
    const uriById = new Map<string, string>();

    for (const [mediaId, nameInZip] of Object.entries(parsed.backup.mediaFiles)) {
      const fileEntry = zip.file(nameInZip);
      if (!fileEntry) continue;
      try {
        const target = new File(dir, basename(nameInZip));
        if (target.exists) target.delete();
        target.create();
        target.write(base64ToBytes(await fileEntry.async('base64')));
        restoredIds.add(mediaId);
        uriById.set(mediaId, target.uri);
      } catch {
        // File hỏng thì bỏ qua, không làm hỏng cả lần khôi phục.
      }
    }

    restoreBackup(db, parsed.backup);

    // Đường dẫn cũ thuộc về máy cũ — trỏ lại vào file vừa ghi.
    for (const [mediaId, uri] of uriById) {
      db.run(`UPDATE media SET local_uri = ?, thumb_uri = NULL WHERE id = ?`, [uri, mediaId]);
    }
    const missing = pruneMissingMedia(db, restoredIds);

    return {
      ok: true,
      summary: describeBackup(parsed.backup),
      mediaRestored: restoredIds.size,
      mediaMissing: missing,
    };
  } catch {
    return { ok: false, reason: 'failed', message: 'Không đọc được file sao lưu.' };
  }
}

// ---------------------------------------------------------------------------

function allMediaRows(db: SqlDriver) {
  return db.all<{ id: string; localUri: string; thumbUri: string | null }>(
    `SELECT id, local_uri AS localUri, thumb_uri AS thumbUri FROM media`,
  );
}

function basename(uri: string): string {
  return uri.split('/').pop() ?? 'file';
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Hermes không có atob, nên tự giải mã. */
function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const length = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(length);

  let byteIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const chunk =
      (BASE64_ALPHABET.indexOf(clean[i]) << 18) |
      (BASE64_ALPHABET.indexOf(clean[i + 1]) << 12) |
      ((clean[i + 2] ? BASE64_ALPHABET.indexOf(clean[i + 2]) : 0) << 6) |
      (clean[i + 3] ? BASE64_ALPHABET.indexOf(clean[i + 3]) : 0);

    if (byteIndex < length) bytes[byteIndex++] = (chunk >> 16) & 0xff;
    if (byteIndex < length) bytes[byteIndex++] = (chunk >> 8) & 0xff;
    if (byteIndex < length) bytes[byteIndex++] = chunk & 0xff;
  }
  return bytes;
}
