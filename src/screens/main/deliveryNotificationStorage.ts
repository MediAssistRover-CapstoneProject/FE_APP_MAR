import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY_PREFIX = 'mar.delivery.notified.v1:';
const COMPLETED_STORAGE_KEY_PREFIX = 'mar.delivery.completed.v1:';
const MAX_STORED_COMPLETED_KEYS = 300;

const keyFor = (scopeKey: string) => STORAGE_KEY_PREFIX + scopeKey;
const completedKeyFor = (scopeKey: string) => COMPLETED_STORAGE_KEY_PREFIX + scopeKey;

export async function loadSeenDeliveryNotificationKeys(scopeKey: string): Promise<string[]> {
  if (!scopeKey) return [];
  try {
    const raw = await AsyncStorage.getItem(keyFor(scopeKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

export async function saveSeenDeliveryNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  if (!scopeKey) return;
  try {
    await AsyncStorage.setItem(keyFor(scopeKey), JSON.stringify(keys));
  } catch {
    // Không chặn luồng theo dõi đơn hàng nếu lưu AsyncStorage thất bại
  }
}

export async function loadCompletedDeliveryNotificationKeys(scopeKey: string): Promise<string[]> {
  if (!scopeKey) return [];
  try {
    const raw = await AsyncStorage.getItem(completedKeyFor(scopeKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

export async function saveCompletedDeliveryNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  if (!scopeKey) return;
  try {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const rawKey of keys || []) {
      if (typeof rawKey !== 'string') continue;
      const trimmed = rawKey.trim().toLowerCase();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      deduped.push(trimmed);
    }
    const capped =
      deduped.length > MAX_STORED_COMPLETED_KEYS
        ? deduped.slice(-MAX_STORED_COMPLETED_KEYS)
        : deduped;
    await AsyncStorage.setItem(completedKeyFor(scopeKey), JSON.stringify(capped));
  } catch {
    // Không chặn luồng hoàn tất đơn nhận hàng nếu lưu AsyncStorage thất bại
  }
}
