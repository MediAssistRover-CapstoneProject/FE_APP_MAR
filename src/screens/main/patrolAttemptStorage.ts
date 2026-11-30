import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PatrolSubmissionAttempt } from './patrolScheduleHelper';

const STORAGE_PREFIX = 'mar.patrol.attempt.v1:';

export async function savePatrolAttempt(
  scope: string,
  attempt: PatrolSubmissionAttempt | null
): Promise<void> {
  if (!scope) return;
  const key = `${STORAGE_PREFIX}${scope}`;
  if (attempt) {
    await AsyncStorage.setItem(key, JSON.stringify(attempt));
  } else {
    await AsyncStorage.removeItem(key);
  }
}

export async function loadPatrolAttempt(scope: string): Promise<PatrolSubmissionAttempt | null> {
  if (!scope) return null;
  try {
    const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PatrolSubmissionAttempt;
    if (
      !parsed ||
      typeof parsed.key !== 'string' ||
      typeof parsed.workflowId !== 'string' ||
      !parsed.body ||
      (parsed.kind !== 'job' && parsed.kind !== 'schedule')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
