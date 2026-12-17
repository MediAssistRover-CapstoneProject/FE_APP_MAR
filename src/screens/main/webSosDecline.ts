import type { AlertResponse, IncidentResponse } from '../../api/types';
import type { MediaSessionResponse } from '../../api/modules/mediaSession.api';
import { classifyEmergencyAlertKind, isBatteryAlert } from './sosDecision';

// Before acceptance staffAccountId is empty. The responder belongs to the incident.
export function isWebSosRinging(session: MediaSessionResponse, expected = session): boolean {
  return !!session?.sessionId && !!session.incidentId && !!session.robotId &&
    session.sessionId === expected.sessionId && session.incidentId === expected.incidentId &&
    session.robotId === expected.robotId && session.mode === 'ASSIST' &&
    session.state === 'RINGING' && !session.staffAccountId &&
    (!session.expiresAt || Date.parse(session.expiresAt) > Date.now());
}

export function matchesWebSosResponder(
  session: MediaSessionResponse,
  alert: AlertResponse,
  incident: IncidentResponse,
  accountId: string,
): boolean {
  const data = alert?.dataJson;
  return !!accountId && !!alert?.alertId && !isBatteryAlert(alert) &&
    (alert.status === 'OPEN' || alert.status === 'ACKNOWLEDGED') &&
    alert.incidentId === session.incidentId && incident?.incidentId === session.incidentId &&
    incident.robotId === session.robotId && incident.incidentType === 'SOS' &&
    incident.sosResponderAccountId === accountId &&
    ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(incident.status) &&
    (!data?.robot_id || data.robot_id === session.robotId) &&
    (!data?.robotId || data.robotId === session.robotId) &&
    classifyEmergencyAlertKind(alert, incident) === 'BUTTON_SOS';
}

interface DeclineRequest {
  session: MediaSessionResponse;
  alert: AlertResponse;
  accountId: string;
  isCurrent: () => boolean;
  getIncident: (id: string) => Promise<IncidentResponse>;
  getSession: (id: string) => Promise<MediaSessionResponse>;
  declineSession: (id: string) => Promise<MediaSessionResponse>;
}

// Revalidate the exact session displayed. Never follow a new call for the same robot.
export async function declineWebSos({
  session, alert, accountId, isCurrent, getIncident, getSession, declineSession,
}: DeclineRequest): Promise<boolean> {
  if (!isCurrent()) return false;
  if (!isWebSosRinging(session) || !session.incidentId || alert.incidentId !== session.incidentId) {
    throw new Error('Cuộc gọi không còn khớp với cảnh báo. Hãy kiểm tra lại mục Khẩn cấp.');
  }
  const [incident, current] = await Promise.all([
    getIncident(session.incidentId),
    getSession(session.sessionId),
  ]);
  if (!isCurrent()) return false;
  if (!isWebSosRinging(current, session)) {
    throw new Error('Cuộc gọi đã kết thúc hoặc đã có người nghe máy.');
  }
  if (!matchesWebSosResponder(current, alert, incident, accountId)) {
    throw new Error('Chỉ người được phân công cho sự cố này mới có thể từ chối cuộc gọi.');
  }
  const result = await declineSession(session.sessionId);
  if (!isCurrent()) return false;
  if (result?.sessionId !== session.sessionId || result.robotId !== session.robotId ||
      result.incidentId !== session.incidentId || result.mode !== 'ASSIST' ||
      result.state !== 'ENDED' || result.endReason !== 'STAFF_DECLINED') {
    throw new Error('Máy chủ chưa xác nhận từ chối cuộc gọi. Hãy kiểm tra lại mục Khẩn cấp.');
  }
  return true;
}
