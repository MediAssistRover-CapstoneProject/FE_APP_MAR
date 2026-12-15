import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY_PREFIX = 'mar.delivery.notified.v1:';
const COMPLETED_STORAGE_KEY_PREFIX = 'mar.delivery.completed.v1:';
const LOCKED_STORAGE_KEY_PREFIX = 'mar.delivery.locked.v1:';
const BELL_SEEN_STORAGE_KEY_PREFIX = 'mar.bell.seen.v1:';
const FB_READ_STORAGE_KEY_PREFIX = 'mar.fb.notif.read.v1:';
const SOS_ALERT_SIGNALED_STORAGE_KEY_PREFIX = 'mar.sos.alert.signaled.v1:';
const MAX_STORED_COMPLETED_KEYS = 300;
const MAX_STORED_BELL_KEYS = 400;

const keyFor = (scopeKey: string) => STORAGE_KEY_PREFIX + scopeKey;

async function loadScopedKeyList(prefix: string, scopeKey: string): Promise<string[]> {
  if (!scopeKey) return [];
  try {
    const raw = await AsyncStorage.getItem(prefix + scopeKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

async function saveScopedKeyList(
  prefix: string,
  scopeKey: string,
  keys: string[],
  maxKeys: number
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
    const capped = deduped.length > maxKeys ? deduped.slice(-maxKeys) : deduped;
    await AsyncStorage.setItem(prefix + scopeKey, JSON.stringify(capped));
  } catch {
    // Không chặn luồng thông báo nếu lưu AsyncStorage thất bại
  }
}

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
  return loadScopedKeyList(COMPLETED_STORAGE_KEY_PREFIX, scopeKey);
}

export async function saveCompletedDeliveryNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  return saveScopedKeyList(
    COMPLETED_STORAGE_KEY_PREFIX,
    scopeKey,
    keys,
    MAX_STORED_COMPLETED_KEYS
  );
}

export async function loadLockedDeliveryNotificationKeys(scopeKey: string): Promise<string[]> {
  return loadScopedKeyList(LOCKED_STORAGE_KEY_PREFIX, scopeKey);
}

export async function saveLockedDeliveryNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  return saveScopedKeyList(
    LOCKED_STORAGE_KEY_PREFIX,
    scopeKey,
    keys,
    MAX_STORED_COMPLETED_KEYS
  );
}

export async function loadBellSeenNotificationKeys(scopeKey: string): Promise<string[]> {
  return loadScopedKeyList(BELL_SEEN_STORAGE_KEY_PREFIX, scopeKey);
}

export async function saveBellSeenNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  return saveScopedKeyList(BELL_SEEN_STORAGE_KEY_PREFIX, scopeKey, keys, MAX_STORED_BELL_KEYS);
}

export async function loadReadNotificationKeys(scopeKey: string): Promise<string[]> {
  return loadScopedKeyList(FB_READ_STORAGE_KEY_PREFIX, scopeKey);
}

export async function saveReadNotificationKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  return saveScopedKeyList(FB_READ_STORAGE_KEY_PREFIX, scopeKey, keys, MAX_STORED_BELL_KEYS);
}

export async function loadSosAlertSignaledKeys(scopeKey: string): Promise<string[]> {
  return loadScopedKeyList(SOS_ALERT_SIGNALED_STORAGE_KEY_PREFIX, scopeKey);
}

export async function saveSosAlertSignaledKeys(
  scopeKey: string,
  keys: string[]
): Promise<void> {
  return saveScopedKeyList(
    SOS_ALERT_SIGNALED_STORAGE_KEY_PREFIX,
    scopeKey,
    keys,
    MAX_STORED_BELL_KEYS
  );
}
