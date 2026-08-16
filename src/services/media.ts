import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as VideoThumbnails from 'expo-video-thumbnails';

import * as repo from '../data/repo';
import type { SqlDriver } from '../db/driver';
import type { MediaOwnerType, MediaRow } from '../db/types';

/**
 * Ảnh/video minh họa.
 *
 * Nguyên tắc bắt buộc: LUÔN copy file vào sandbox của app. Nếu chỉ giữ URI của
 * thư viện ảnh thì người dùng xóa ảnh gốc là mất trắng, và trên iOS quyền truy
 * cập URI đó cũng hết hạn.
 */

/** Cạnh dài tối đa của ảnh sau khi nén. */
const MAX_IMAGE_EDGE = 1600;
const THUMB_EDGE = 400;
const IMAGE_QUALITY = 0.82;
/** Giới hạn video, tính bằng giây. Video 4K một phút đã ~300MB. */
export const MAX_VIDEO_SECONDS = 60;

function mediaDirectory(): Directory {
  const dir = new Directory(Paths.document, 'media');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function uniqueName(extension: string): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${extension}`;
}

export type ImportResult =
  | { ok: true; count: number }
  | { ok: false; reason: 'cancelled' | 'permission' | 'too_long' | 'failed'; message: string };

/**
 * Mở bộ chọn ảnh của hệ thống, copy những gì được chọn vào sandbox, nén ảnh và
 * sinh thumbnail cho video.
 *
 * Dùng bộ chọn hệ thống (PHPicker / Android Photo Picker) nên KHÔNG cần xin
 * quyền truy cập toàn bộ thư viện ảnh.
 */
export async function importMedia(
  db: SqlDriver,
  ownerType: MediaOwnerType,
  ownerId: string,
): Promise<ImportResult> {
  let picked: ImagePicker.ImagePickerResult;
  try {
    picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: 5,
      quality: 1,
      videoMaxDuration: MAX_VIDEO_SECONDS,
    });
  } catch {
    return { ok: false, reason: 'failed', message: 'Không mở được thư viện ảnh.' };
  }

  if (picked.canceled || picked.assets.length === 0) {
    return { ok: false, reason: 'cancelled', message: '' };
  }

  let imported = 0;
  let rejectedLong = false;

  for (const asset of picked.assets) {
    const isVideo = asset.type === 'video';

    // videoMaxDuration là gợi ý cho bộ chọn, không phải ràng buộc cứng trên mọi
    // máy — nên vẫn phải tự kiểm tra.
    if (isVideo && asset.duration && asset.duration > MAX_VIDEO_SECONDS * 1000) {
      rejectedLong = true;
      continue;
    }

    try {
      if (isVideo) await importVideo(db, ownerType, ownerId, asset);
      else await importImage(db, ownerType, ownerId, asset);
      imported++;
    } catch {
      // Bỏ qua file lỗi, vẫn xử lý những file còn lại.
    }
  }

  if (imported === 0) {
    return rejectedLong
      ? {
          ok: false,
          reason: 'too_long',
          message: `Video dài quá ${MAX_VIDEO_SECONDS} giây. Cắt ngắn rồi thử lại.`,
        }
      : { ok: false, reason: 'failed', message: 'Không nhập được file nào.' };
  }

  return { ok: true, count: imported };
}

async function importImage(
  db: SqlDriver,
  ownerType: MediaOwnerType,
  ownerId: string,
  asset: ImagePicker.ImagePickerAsset,
): Promise<void> {
  const dir = mediaDirectory();

  const full = await resizeImage(asset.uri, MAX_IMAGE_EDGE);
  const thumb = await resizeImage(asset.uri, THUMB_EDGE);

  const fullFile = new File(dir, uniqueName('jpg'));
  await new File(full.uri).copy(fullFile);
  const thumbFile = new File(dir, uniqueName('jpg'));
  await new File(thumb.uri).copy(thumbFile);

  repo.addMedia(db, {
    ownerType,
    ownerId,
    kind: 'image',
    localUri: fullFile.uri,
    thumbUri: thumbFile.uri,
    width: full.width,
    height: full.height,
    bytes: fullFile.size ?? asset.fileSize ?? null,
  });
}

async function importVideo(
  db: SqlDriver,
  ownerType: MediaOwnerType,
  ownerId: string,
  asset: ImagePicker.ImagePickerAsset,
): Promise<void> {
  const dir = mediaDirectory();
  const extension = asset.uri.split('.').pop()?.toLowerCase() || 'mp4';
  const videoFile = new File(dir, uniqueName(extension));
  await new File(asset.uri).copy(videoFile);

  // Thumbnail dùng cho lưới ảnh VÀ cho thông báo — iOS hiện được video nhưng
  // Android thì không, nên luôn dùng thumbnail để hai bên nhất quán.
  let thumbUri: string | null = null;
  try {
    const generated = await VideoThumbnails.getThumbnailAsync(videoFile.uri, { time: 1000 });
    const resized = await resizeImage(generated.uri, THUMB_EDGE);
    const thumbFile = new File(dir, uniqueName('jpg'));
    await new File(resized.uri).copy(thumbFile);
    thumbUri = thumbFile.uri;
  } catch {
    // Không sinh được thumbnail thì vẫn giữ video.
  }

  repo.addMedia(db, {
    ownerType,
    ownerId,
    kind: 'video',
    localUri: videoFile.uri,
    thumbUri,
    width: asset.width ?? null,
    height: asset.height ?? null,
    durationMs: asset.duration ?? null,
    bytes: videoFile.size ?? asset.fileSize ?? null,
  });
}

async function resizeImage(uri: string, maxEdge: number) {
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: maxEdge });
  const image = await context.renderAsync();
  return image.saveAsync({ format: SaveFormat.JPEG, compress: IMAGE_QUALITY });
}

// ---------------------------------------------------------------------------

function deleteFileQuietly(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // File đã biến mất — không sao.
  }
}

/** Xóa cả bản ghi lẫn file trên đĩa. Xóa mỗi bản ghi sẽ để lại rác. */
export function deleteMedia(db: SqlDriver, id: string): void {
  const row = repo.getMedia(db, id);
  if (!row) return;
  deleteFileQuietly(row.localUri);
  deleteFileQuietly(row.thumbUri);
  repo.deleteMedia(db, id);
}

/** Dọn media của những reminder đã bị xóa. Gọi lúc app khởi động. */
export function cleanupOrphans(db: SqlDriver): number {
  const orphans = repo.orphanedMedia(db);
  for (const row of orphans) {
    deleteFileQuietly(row.localUri);
    deleteFileQuietly(row.thumbUri);
    repo.deleteMedia(db, row.id);
  }
  return orphans.length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number | null): string {
  if (!ms) return '';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export type { MediaRow };
