import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PausedPatrolBatchState } from './staffPatrolMissionHelper';

const PAUSED_PREFIX = 'mar.staff.patrol.paused.v1:';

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
