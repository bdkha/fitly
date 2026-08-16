import * as SecureStore from 'expo-secure-store';

/**
 * API key nằm trong keystore/keychain của hệ điều hành, KHÔNG nằm trong SQLite
 * và tuyệt đối không nằm trong source. Bản export dữ liệu cũng không chứa key.
 */

const GEMINI_KEY = 'gemini_api_key';
const GEMINI_MODEL = 'gemini_model';

export async function getApiKey(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(GEMINI_KEY);
  } catch {
    return null;
  }
}

export async function setApiKey(value: string): Promise<void> {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    await SecureStore.deleteItemAsync(GEMINI_KEY);
    return;
  }
  await SecureStore.setItemAsync(GEMINI_KEY, trimmed);
}

export async function getModel(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(GEMINI_MODEL);
  } catch {
    return null;
  }
}

export async function setModel(value: string): Promise<void> {
  await SecureStore.setItemAsync(GEMINI_MODEL, value.trim());
}

/** Chỉ hiện vài ký tự cuối để người dùng nhận ra key mà không lộ toàn bộ. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '••••';
  return `••••••••${key.slice(-4)}`;
}
