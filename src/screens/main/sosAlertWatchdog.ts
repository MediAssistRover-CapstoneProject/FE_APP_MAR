import type { AlertResponse, IncidentResponse } from '../../api/types';
import type { MediaSessionResponse } from '../../api/modules/mediaSession.api';
import {
  classifyEmergencyAlertKind,
  EmergencyAlertKind,
  isBatteryAlert,
  isTerminalIncidentStatus,
  needsIncidentLookupForSosClassification,
} from './sosDecision';

export interface UrgentAlertCandidate {
  alert: AlertResponse;
  incident?: IncidentResponse;
  kind: EmergencyAlertKind;
  needsIncidentLookup: boolean;
}

export interface RingingAssistMatch {
  session: MediaSessionResponse;
  alert: AlertResponse;
  incident?: IncidentResponse;
  kind: EmergencyAlertKind;
  needsIncidentLookup: boolean;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function urgentKindPriority(kind: EmergencyAlertKind): number {
  if (kind === 'BUTTON_SOS') return 3;
  if (kind === 'AUTO_FALL' || kind === 'AUTO_GESTURE_SOS') return 2;
  return 1;
}

/**
 * Hợp nhất kết quả polling background (`status=OPEN`) với cache hiện tại:
 * - Giữ toàn bộ alert OPEN mới nhất từ BE (sắp xếp mới nhất lên đầu).
 * - Loại bỏ các alert từng OPEN nhưng đã không còn trong `openAlerts` (tránh kẹt thẻ/popup ma).
 * - Giữ lại các alert đã đóng/đã tiếp nhận gần đây cho danh sách lịch sử, giới hạn `limit`.
 */
export function mergeBackgroundOpenAlerts(
  prevAlerts: AlertResponse[],
  openAlerts: AlertResponse[],
  limit = 50
): AlertResponse[] {
  const openById = new Map<string, AlertResponse>();
  const sortedOpen = [...(openAlerts || [])].sort(
    (a, b) => parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt)
  );
  for (const alert of sortedOpen) {
    if (alert?.alertId) {
      openById.set(alert.alertId, alert);
    }
  }

  const merged: AlertResponse[] = Array.from(openById.values());
  for (const prev of prevAlerts || []) {
    if (!prev?.alertId || openById.has(prev.alertId)) continue;
    // Alert từng OPEN nay biến mất khỏi `status=OPEN` -> không giữ lại với trạng thái OPEN cũ
    if (prev.status === 'OPEN') continue;
    merged.push(prev);
  }

  return merged.slice(0, limit);
}

/**
 * Chọn 1 cảnh báo khẩn cấp mới chưa từng bật popup để hiển thị ngay (ưu tiên BUTTON_SOS > AUTO_FALL/GESTURE_SOS > CRITICAL),
 * đảm bảo các cảnh báo cũ đã đóng popup không che mất SOS mới và tách biệt rõ SOS bấm nút khỏi té ngã AI.
 */
export function pickNextUrgentAlertToPrompt(params: {
  alerts: AlertResponse[];
  incidents: IncidentResponse[];
  promptedAlertIds: ReadonlySet<string>;
}): UrgentAlertCandidate | null {
  const { alerts, incidents, promptedAlertIds } = params;
  const incidentById = new Map<string, IncidentResponse>();
  for (const inc of incidents || []) {
    if (inc?.incidentId) {
      incidentById.set(inc.incidentId, inc);
    }
  }

  const candidates: UrgentAlertCandidate[] = [];
  for (const alert of alerts || []) {
    if (!alert?.alertId || alert.status !== 'OPEN' || isBatteryAlert(alert)) continue;
    if (promptedAlertIds.has(alert.alertId)) continue;

    const linkedInc = alert.incidentId ? incidentById.get(alert.incidentId) : undefined;
    if (linkedInc && isTerminalIncidentStatus(linkedInc.status)) continue;

    const kind = classifyEmergencyAlertKind(alert, linkedInc);
    const isUrgent =
      kind === 'BUTTON_SOS' ||
      kind === 'AUTO_FALL' ||
      kind === 'AUTO_GESTURE_SOS' ||
      alert.severity === 'CRITICAL';
    if (!isUrgent) continue;

    candidates.push({
      alert,
      incident: linkedInc,
      kind,
      needsIncidentLookup: needsIncidentLookupForSosClassification(alert, linkedInc),
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const pDiff = urgentKindPriority(b.kind) - urgentKindPriority(a.kind);
    if (pDiff !== 0) return pDiff;
    return parseTimestampMs(b.alert.createdAt) - parseTimestampMs(a.alert.createdAt);
  });

  return candidates[0];
}

/**
 * Khớp phiên MEDIA ASSIST đang RINGING với đúng alert + robotId/incidentId,
 * không bao giờ ghép nhầm sang robot/sự cố khác và giữ riêng BUTTON_SOS/ASSIST khỏi AUTO_FALL/MONITOR.
 */
export function findMatchingRingingAssistAlert(params: {
  sessions: MediaSessionResponse[];
  alerts: AlertResponse[];
  incidents: IncidentResponse[];
  promptedSessionIds: ReadonlySet<string>;
  resolveRobotId: (alert: AlertResponse) => string | undefined;
}): RingingAssistMatch | null {
  const { sessions, alerts, incidents, promptedSessionIds, resolveRobotId } = params;

  for (const session of sessions || []) {
    if (!session?.sessionId || session.state !== 'RINGING' || session.mode !== 'ASSIST') {
      continue;
    }
    if (promptedSessionIds.has(session.sessionId)) continue;
    if (!session.incidentId) continue;

    const matchingAlert = (alerts || []).find((a) => {
      if (a.incidentId !== session.incidentId || isBatteryAlert(a)) return false;
      const resolvedRobotId = resolveRobotId(a);
      return !resolvedRobotId || !session.robotId || resolvedRobotId === session.robotId;
    });
    if (!matchingAlert) continue;

    const matchingInc = (incidents || []).find((i) => i.incidentId === matchingAlert.incidentId);
    if (matchingInc && isTerminalIncidentStatus(matchingInc.status)) continue;

    return {
      session,
      alert: matchingAlert,
      incident: matchingInc,
      kind: classifyEmergencyAlertKind(matchingAlert, matchingInc),
      needsIncidentLookup: needsIncidentLookupForSosClassification(matchingAlert, matchingInc),
    };
  }

  return null;
}
