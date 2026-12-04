import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PausedPatrolBatchState } from './staffPatrolMissionHelper';

const DISMISSED_PREFIX = 'mar.staff.patrol.dismissed.v1:';
const PAUSED_PREFIX = 'mar.staff.patrol.paused.v1:';
const MAX_DISMISSED_IDS = 150;

export async function loadDismissedPatrolMissionIds(scope: string): Promise<string[]> {
  if (!scope) return [];
  try {
    const raw = await AsyncStorage.getItem(`${DISMISSED_PREFIX}${scope}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  } catch {
    return [];
  }
}

export async function saveDismissedPatrolMissionIds(
  scope: string,
  ids: string[]
): Promise<void> {
  if (!scope) return;
  try {
    const unique = Array.from(
      new Set(ids.filter((id) => typeof id === 'string' && id.trim().length > 0))
    ).slice(-MAX_DISMISSED_IDS);
    await AsyncStorage.setItem(`${DISMISSED_PREFIX}${scope}`, JSON.stringify(unique));
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadPausedPatrolBatches(
  scope: string
): Promise<Record<string, PausedPatrolBatchState>> {
  if (!scope) return {};
  try {
    const raw = await AsyncStorage.getItem(`${PAUSED_PREFIX}${scope}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, PausedPatrolBatchState>;
  } catch {
    return {};
  }
}

export async function savePausedPatrolBatches(
  scope: string,
  batches: Record<string, PausedPatrolBatchState>
): Promise<void> {
  if (!scope) return;
  try {
    const keys = Object.keys(batches || {});
    if (keys.length === 0) {
      await AsyncStorage.removeItem(`${PAUSED_PREFIX}${scope}`);
      return;
    }
    await AsyncStorage.setItem(`${PAUSED_PREFIX}${scope}`, JSON.stringify(batches));
  } catch {
    // Ignore storage quota errors
  }
}
