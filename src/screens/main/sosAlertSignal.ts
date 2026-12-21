import { Platform, Vibration } from 'react-native';
import { playStaffTone, stopStaffTones } from '../../utils/staffAudio';
import type { AudioPlayer } from 'expo-audio';
import type { AlertResponse, IncidentResponse } from '../../api/types';
import {
  classifyEmergencyAlertKind,
  isBatteryAlert,
  isDeliverySosHandoverAlert,
  isTerminalIncidentStatus,
} from './sosDecision';
import { isDeliveryNotificationAlert } from './staffSosDuty';

export type SosAlertSignalSeverity = 'emergency' | 'notice';
export type SosAlertSignalSource = 'alerts' | 'intrusions' | 'handover';

export interface SosAlertSignalCandidate {
  key: string;
  alertId: string;
  severity: SosAlertSignalSeverity;
  createdAt?: string | null;
}

export interface EvaluateSosAlertSignalResult {
  shouldSignal: boolean;
  highestSeverity: SosAlertSignalSeverity | null;
  newlyArrived: SosAlertSignalCandidate[];
  nextSeenKeys: string[];
  seenKeysChanged: boolean;
  nextSourceHydrated: true;
}

export interface SosAlertSignalOptions {
  suppressAudio?: boolean;
}

export interface SosAlertSignalDeps {
  platformOS?: string;
  vibrate?: (pattern: number | number[]) => void;
  cancelVibration?: () => void;
  playNativeSound?: () => Promise<boolean> | boolean;
  stopNativeSound?: () => void;
  playWebSound?: (severity: SosAlertSignalSeverity) => boolean;
  navigatorVibrate?: (pattern: number | number[]) => unknown;
}

export const SOS_ALERT_RECENT_WINDOW_MS = 5 * 60_000;
export const MAX_SOS_ALERT_SIGNALED_KEYS = 400;
export const SOS_CALL_RING_INTERVAL_MS = 2400;

const ANDROID_EMERGENCY_PATTERN = [0, 320, 140, 320, 140, 360];
const ANDROID_NOTICE_PATTERN = [0, 220, 110, 220];
const IOS_EMERGENCY_PATTERN = [0, 650, 650];
const IOS_NOTICE_PATTERN = [0, 600];
const WEB_EMERGENCY_PATTERN = [320, 140, 320, 140, 360];
const WEB_NOTICE_PATTERN = [220, 110, 220];

let audioModePromise: Promise<void> | null = null;
let sharedPlayer: AudioPlayer | null = null;
let lastWebEmergency = -Infinity;

function normalizeKeyPart(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function parseTimestampMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getSosVibrationPattern(
  platformOS: string,
  severity: SosAlertSignalSeverity
): number[] {
  if (platformOS === 'ios') {
    return severity === 'emergency' ? [...IOS_EMERGENCY_PATTERN] : [...IOS_NOTICE_PATTERN];
  }
  if (platformOS === 'web') {
    return severity === 'emergency' ? [...WEB_EMERGENCY_PATTERN] : [...WEB_NOTICE_PATTERN];
  }
  return severity === 'emergency' ? [...ANDROID_EMERGENCY_PATTERN] : [...ANDROID_NOTICE_PATTERN];
}

/**
 * Thu thập các cảnh báo OPEN thuộc phạm vi Staff SOS theo từng nguồn
 * để phát tín hiệu rung/chuông khi có thông báo mới, tách biệt hoàn toàn khỏi giao nhận Staff thường.
 */
export function collectSosAlertSignalCandidates(params: {
  source: SosAlertSignalSource;
  alerts: AlertResponse[];
  incidents?: IncidentResponse[];
}): SosAlertSignalCandidate[] {
  const { source, alerts, incidents = [] } = params;
  const result: SosAlertSignalCandidate[] = [];
  const seenLocal = new Set<string>();

  if (source === 'alerts') {
    const incidentsById = new Map<string, IncidentResponse>();
    for (const inc of incidents) {
      const incId = normalizeKeyPart(inc?.incidentId);
      if (incId) incidentsById.set(incId, inc);
    }

    for (const alert of alerts || []) {
      const id = normalizeKeyPart(alert?.alertId);
      if (!id) continue;
      if (String(alert.status || '').trim().toUpperCase() !== 'OPEN') continue;
      if (isDeliveryNotificationAlert(alert) || isDeliverySosHandoverAlert(alert)) continue;

      const battery = isBatteryAlert(alert);
      const linkedInc = alert.incidentId
        ? incidentsById.get(normalizeKeyPart(alert.incidentId))
        : undefined;
      // An old OPEN alert may still be in the feed after a responder takes the call.
      if (!battery && linkedInc && (isTerminalIncidentStatus(linkedInc.status) ||
          linkedInc.status === 'ACKNOWLEDGED' || linkedInc.status === 'IN_PROGRESS')) continue;

      const key = `sos:${id}`;
      if (seenLocal.has(key)) continue;
      seenLocal.add(key);

      let severity: SosAlertSignalSeverity = 'notice';
      if (!battery) {
        const kind = classifyEmergencyAlertKind(alert, linkedInc);
        const sevUpper = String(alert.severity || '').trim().toUpperCase();
        if (
          kind === 'BUTTON_SOS' ||
          kind === 'AUTO_FALL' ||
          kind === 'AUTO_GESTURE_SOS' ||
          sevUpper === 'CRITICAL'
        ) {
          severity = 'emergency';
        }
      }

      result.push({
        key,
        alertId: alert.alertId,
        severity,
        createdAt: alert.createdAt ?? null,
      });
    }
    return result;
  }

  if (source === 'intrusions') {
    for (const alert of alerts || []) {
      const id = normalizeKeyPart(alert?.alertId);
      if (!id) continue;
      if (String(alert.status || '').trim().toUpperCase() !== 'OPEN') continue;
      const key = `zone:${id}`;
      if (seenLocal.has(key)) continue;
      seenLocal.add(key);

      const detectedAt =
        typeof (alert.dataJson as Record<string, unknown> | undefined)?.detected_at === 'string'
          ? String((alert.dataJson as Record<string, unknown>).detected_at)
          : null;

      result.push({
        key,
        alertId: alert.alertId,
        severity: 'emergency',
        createdAt: alert.createdAt ?? detectedAt,
      });
    }
    return result;
  }

  for (const alert of alerts || []) {
    const id = normalizeKeyPart(alert?.alertId);
    if (!id) continue;
    if (String(alert.status || '').trim().toUpperCase() !== 'OPEN') continue;
    if (!isDeliverySosHandoverAlert(alert)) continue;
    const key = `handover:${id}`;
    if (seenLocal.has(key)) continue;
    seenLocal.add(key);

    result.push({
      key,
      alertId: alert.alertId,
      severity: 'notice',
      createdAt: alert.createdAt ?? null,
    });
  }
  return result;
}

/**
 * Đánh giá tập cảnh báo SOS mới cần rung/kêu chuông:
 * - Lần tải đầu tiên (`sourceHydrated === false`) chỉ báo cho cảnh báo mới phát sinh trong `recentWindowMs`,
 *   còn lịch sử tồn đọng cũ được ghi nhận âm thầm để tránh kêu hàng loạt khi vừa mở app.
 * - Các lần cập nhật tiếp theo (`sourceHydrated === true`) báo mọi key chưa từng phát tín hiệu.
 */
export function evaluateSosAlertSignal(input: {
  candidates: SosAlertSignalCandidate[];
  seenKeys: ReadonlySet<string>;
  sourceHydrated: boolean;
  nowMs?: number;
  recentWindowMs?: number;
  maxSeenKeys?: number;
}): EvaluateSosAlertSignalResult {
  const maxSeenKeys =
    typeof input.maxSeenKeys === 'number' && input.maxSeenKeys > 0
      ? Math.floor(input.maxSeenKeys)
      : MAX_SOS_ALERT_SIGNALED_KEYS;
  const recentWindowMs =
    typeof input.recentWindowMs === 'number' && input.recentWindowMs > 0
      ? input.recentWindowMs
      : SOS_ALERT_RECENT_WINDOW_MS;
  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();

  const orderedUniqueSeen: string[] = [];
  const seenSet = new Set<string>();
  const initialSeenNormalized = new Set<string>();
  const recordKey = (key: string) => {
    if (!key || seenSet.has(key)) return;
    seenSet.add(key);
    orderedUniqueSeen.push(key);
  };

  for (const rawKey of input.seenKeys) {
    const k = normalizeKeyPart(rawKey);
    if (k) {
      initialSeenNormalized.add(k);
      recordKey(k);
    }
  }

  const activeKeysSet = new Set<string>();
  const newlyArrived: SosAlertSignalCandidate[] = [];

  for (const candidate of input.candidates || []) {
    const key = normalizeKeyPart(candidate?.key);
    if (!key) continue;
    activeKeysSet.add(key);
    if (seenSet.has(key)) continue;

    let shouldNotify = false;
    if (input.sourceHydrated) {
      shouldNotify = true;
    } else {
      const createdMs = parseTimestampMs(candidate.createdAt);
      if (createdMs !== null && Math.abs(nowMs - createdMs) <= recentWindowMs) {
        shouldNotify = true;
      }
    }

    recordKey(key);
    if (shouldNotify) {
      newlyArrived.push(candidate);
    }
  }

  let highestSeverity: SosAlertSignalSeverity | null = null;
  if (newlyArrived.length > 0) {
    highestSeverity = newlyArrived.some((item) => item.severity === 'emergency')
      ? 'emergency'
      : 'notice';
  }

  const activeKeys = orderedUniqueSeen.filter((k) => activeKeysSet.has(k));
  const inactiveKeys = orderedUniqueSeen.filter((k) => !activeKeysSet.has(k));
  let nextSeenKeys: string[];
  if (activeKeys.length >= maxSeenKeys) {
    nextSeenKeys = activeKeys.slice(-maxSeenKeys);
  } else {
    const remainingCapacity = maxSeenKeys - activeKeys.length;
    nextSeenKeys = [...inactiveKeys.slice(-remainingCapacity), ...activeKeys];
  }

  const nextSet = new Set(nextSeenKeys);
  const seenKeysChanged =
    nextSet.size !== initialSeenNormalized.size ||
    nextSeenKeys.some((k) => !initialSeenNormalized.has(k));

  return {
    shouldSignal: newlyArrived.length > 0,
    highestSeverity,
    newlyArrived,
    nextSeenKeys,
    seenKeysChanged,
    nextSourceHydrated: true,
  };
}

function loadExpoAudio(): typeof import('expo-audio') | null {
  try {
    return require('expo-audio') as typeof import('expo-audio');
  } catch {
    return null;
  }
}

async function ensureSosAudioMode(expoAudio: typeof import('expo-audio')): Promise<void> {
  if (!audioModePromise) {
    audioModePromise = expoAudio
      .setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        interruptionMode: 'mixWithOthers',
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      })
      .catch(() => {
        audioModePromise = null;
      });
  }
  await audioModePromise;
}

function getOrCreateSosPlayer(expoAudio: typeof import('expo-audio')): AudioPlayer | null {
  if (sharedPlayer) return sharedPlayer;
  try {
    // Require tĩnh để Metro đóng gói file âm thanh cho Native và Web mà không chạy lúc test Node
    const alertAsset = require('../../../assets/sounds/sos-alert-chime.wav');
    sharedPlayer = expoAudio.createAudioPlayer(alertAsset, {
      downloadFirst: true,
    });
    sharedPlayer.volume = 1;
    sharedPlayer.muted = false;
    return sharedPlayer;
  } catch {
    return null;
  }
}

export function preloadSosAlertAudio(): void {
  if (Platform.OS === 'web') return;
  const expoAudio = loadExpoAudio();
  if (!expoAudio) return;
  void ensureSosAudioMode(expoAudio);
  getOrCreateSosPlayer(expoAudio);
}

export async function playNativeSosAlertSound(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const expoAudio = loadExpoAudio();
  if (!expoAudio) return false;
  try {
    await ensureSosAudioMode(expoAudio);
    const player = getOrCreateSosPlayer(expoAudio);
    if (!player) return false;
    player.volume = 1;
    player.muted = false;
    await player.seekTo(0).catch(() => {});
    player.play();
    return true;
  } catch {
    return false;
  }
}

export function stopNativeSosAlertSound(): void {
  try {
    sharedPlayer?.pause?.();
  } catch {
    // Bỏ qua nếu player chưa sẵn sàng
  }
}

export function playWebSosAlertSound(severity: SosAlertSignalSeverity): boolean {
  return playStaffTone(severity);
}

export async function triggerSosAlertSignal(
  severity: SosAlertSignalSeverity,
  options?: SosAlertSignalOptions,
  deps?: SosAlertSignalDeps
): Promise<{ vibrated: boolean; sounded: boolean }> {
  const platformOS = deps?.platformOS ?? Platform.OS;
  const pattern = getSosVibrationPattern(platformOS, severity);
  const suppressAudio = Boolean(options?.suppressAudio);

  let vibrated = false;
  let sounded = false;

  if (platformOS === 'web') {
    if (typeof document !== 'undefined' && document.hidden) return { vibrated, sounded };
    // The OPEN alert and its RINGING session can arrive in the same polling round.
    if (severity === 'emergency' && !suppressAudio && !deps) {
      const elapsed = Date.now() - lastWebEmergency;
      if (elapsed >= 0 && elapsed < 1400) return { vibrated, sounded };
    }
    try {
      const nav = (globalThis as { navigator?: { vibrate?: (p: number | number[]) => unknown } })
        ?.navigator;
      const navVibrate =
        deps?.navigatorVibrate ??
        (typeof nav?.vibrate === 'function' ? (p: number | number[]) => nav.vibrate!(p) : undefined);
      if (typeof navVibrate === 'function') {
        const res = navVibrate(pattern);
        if (res !== false) vibrated = true;
      }
    } catch {
      vibrated = false;
    }

    if (!suppressAudio) {
      try {
        const playWeb = deps?.playWebSound ?? playWebSosAlertSound;
        sounded = Boolean(playWeb(severity));
      } catch {
        sounded = false;
      }
    }

    if (severity === 'emergency' && !suppressAudio && !deps && (vibrated || sounded)) {
      lastWebEmergency = Date.now();
    }
    return { vibrated, sounded };
  }

  try {
    const cancel = deps?.cancelVibration ?? (() => Vibration.cancel());
    const vibrate = deps?.vibrate ?? ((p: number | number[]) => Vibration.vibrate(p));
    cancel();
    vibrate(pattern);
    vibrated = true;
  } catch {
    vibrated = false;
  }

  if (!suppressAudio) {
    try {
      const playNative = deps?.playNativeSound ?? playNativeSosAlertSound;
      sounded = Boolean(await Promise.resolve(playNative()));
    } catch {
      sounded = false;
    }
  }

  return { vibrated, sounded };
}

export function stopSosAlertSignal(deps?: SosAlertSignalDeps): void {
  const platformOS = deps?.platformOS ?? Platform.OS;

  if (platformOS === 'web') {
    lastWebEmergency = -Infinity;
    stopStaffTones();
    try {
      const nav = (globalThis as { navigator?: { vibrate?: (p: number | number[]) => unknown } })
        ?.navigator;
      const navVibrate =
        deps?.navigatorVibrate ??
        (typeof nav?.vibrate === 'function' ? (p: number | number[]) => nav.vibrate!(p) : undefined);
      if (typeof navVibrate === 'function') {
        navVibrate(0);
      }
    } catch {
      // ignore
    }
    return;
  }

  try {
    const cancel = deps?.cancelVibration ?? (() => Vibration.cancel());
    cancel();
  } catch {
    // ignore
  }

  try {
    const stopNative = deps?.stopNativeSound ?? stopNativeSosAlertSound;
    stopNative();
  } catch {
    // ignore
  }
}
