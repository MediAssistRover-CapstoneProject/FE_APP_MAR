import type { AlertResponse } from '../../api/types';

const RESTRICTED_TYPE = 'PATROL_RESTRICTED_INTRUSION';

export interface RestrictedIntrusionPersonLocation {
  xM: number;
  yM: number;
  rangeM?: number | null;
  mapId?: string | null;
  capturedAt?: string | null;
  floorHeightM?: number | null;
}

export interface ParsedRestrictedIntrusion {
  alertId: string;
  status: string;
  isActive: boolean;
  isTerminal: boolean;
  isFalseAlarm: boolean;
  reviewOutcome: string | null;
  reviewReason: string | null;
  reviewedBy: string | null;
  mapId: string | null;
  zoneId: string | null;
  zoneName: string;
  robotId: string | null;
  detectedAt: string | null;
  createdAt: string | null;
  timestampMs: number;
  personLocation: RestrictedIntrusionPersonLocation | null;
  statusLabel: string;
}

export interface RestrictedMapMarker {
  alertId: string;
  mapId: string | null;
  zoneId: string | null;
  zoneName: string;
  robotId: string | null;
  xM: number | null;
  yM: number | null;
  rangeM: number | null;
  status: string;
  statusLabel: string;
  isFalseAlarm: boolean;
  reviewReason: string | null;
  detectedAt: string | null;
  message: string | null;
  updatedAt: number;
}

function isRestrictedType(alert?: Pick<AlertResponse, 'notificationType'> | null): boolean {
  return String(alert?.notificationType || '').trim().toUpperCase() === RESTRICTED_TYPE;
}

function readTrimmedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parsePersonLocation(raw: unknown): RestrictedIntrusionPersonLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const loc = raw as Record<string, unknown>;
  const xM = parseFiniteNumber(loc.xM ?? loc.x_m);
  const yM = parseFiniteNumber(loc.yM ?? loc.y_m);
  if (xM === null || yM === null) return null;
  return {
    xM,
    yM,
    rangeM: parseFiniteNumber(loc.rangeM ?? loc.range_m),
    mapId: readTrimmedString(loc.mapId ?? loc.map_id),
    capturedAt: readTrimmedString(loc.capturedAt ?? loc.captured_at),
    floorHeightM: parseFiniteNumber(loc.floorHeightM ?? loc.floor_height_m),
  };
}

export function isRestrictedIntrusionActive(alert?: AlertResponse | null): boolean {
  if (!alert || !isRestrictedType(alert)) return false;
  const status = String(alert.status || '').trim().toUpperCase();
  return status === 'OPEN' || status === 'ACKNOWLEDGED';
}

export function parseRestrictedIntrusionAlert(alert: AlertResponse): ParsedRestrictedIntrusion {
  const data = (alert.dataJson || {}) as Record<string, unknown>;
  const status = String(alert.status || 'OPEN').trim().toUpperCase();
  const isActive = status === 'OPEN' || status === 'ACKNOWLEDGED';
  const isTerminal = !isActive;
  const reviewOutcome = readTrimmedString(data.review_outcome)?.toUpperCase() ?? null;
  const isFalseAlarm = reviewOutcome === 'FALSE_ALARM';
  const reviewReason = readTrimmedString(data.review_reason);
  const reviewedBy = readTrimmedString(data.reviewed_by);
  const personLocation = parsePersonLocation(data.person_location);
  const mapId = readTrimmedString(data.map_id ?? data.mapId) ?? personLocation?.mapId ?? null;
  const zoneId = readTrimmedString(data.zone_id ?? data.zoneId);
  const zoneName = readTrimmedString(data.zone_name) ?? 'Vùng cấm';
  const robotId = readTrimmedString(data.robot_id ?? data.robotId);
  const detectedAt = readTrimmedString(data.detected_at);
  const createdAt = readTrimmedString(alert.createdAt);
  const timestampMs =
    (createdAt ? Date.parse(createdAt) : NaN) ||
    (detectedAt ? Date.parse(detectedAt) : NaN) ||
    0;

  let statusLabel: string;
  if (status === 'OPEN') {
    statusLabel = 'Mới phát hiện';
  } else if (status === 'ACKNOWLEDGED') {
    statusLabel = 'Đang xử lý';
  } else if (isFalseAlarm) {
    statusLabel = 'Đã báo nhầm';
  } else if (status === 'CLOSED') {
    statusLabel = 'Đã đóng';
  } else {
    statusLabel = 'Đã hoàn tất xử lý';
  }

  return {
    alertId: String(alert.alertId || ''),
    status,
    isActive,
    isTerminal,
    isFalseAlarm,
    reviewOutcome,
    reviewReason,
    reviewedBy,
    mapId,
    zoneId,
    zoneName,
    robotId,
    detectedAt,
    createdAt,
    timestampMs: Number.isFinite(timestampMs) ? timestampMs : 0,
    personLocation,
    statusLabel,
  };
}

export function isRestrictedIntrusionUnread(
  alert: AlertResponse,
  readKeys: readonly string[]
): boolean {
  if (!isRestrictedIntrusionActive(alert)) return false;
  const key = 'zone:' + String(alert.alertId || '').trim().toLowerCase();
  if (key === 'zone:') return false;
  return !readKeys.some((item) => String(item || '').trim().toLowerCase() === key);
}

export function mergeRestrictedIntrusionLists(
  activeAlerts: AlertResponse[],
  recentAlerts: AlertResponse[]
): AlertResponse[] {
  const byId = new Map<string, AlertResponse>();
  const pickPreferred = (existing: AlertResponse, candidate: AlertResponse): AlertResponse => {
    const existingVer =
      typeof existing.rowVersion === 'number' && Number.isFinite(existing.rowVersion)
        ? existing.rowVersion
        : -1;
    const candidateVer =
      typeof candidate.rowVersion === 'number' && Number.isFinite(candidate.rowVersion)
        ? candidate.rowVersion
        : -1;
    if (candidateVer > existingVer) return candidate;
    if (candidateVer < existingVer) return existing;
    const existingActive = isRestrictedIntrusionActive(existing);
    const candidateActive = isRestrictedIntrusionActive(candidate);
    if (existingActive && !candidateActive) return candidate;
    if (!existingActive && candidateActive) return existing;
    return candidate;
  };

  for (const alert of [...(activeAlerts || []), ...(recentAlerts || [])]) {
    if (!alert || !alert.alertId || !isRestrictedType(alert)) continue;
    const prev = byId.get(alert.alertId);
    byId.set(alert.alertId, prev ? pickPreferred(prev, alert) : alert);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const diff =
      parseRestrictedIntrusionAlert(b).timestampMs - parseRestrictedIntrusionAlert(a).timestampMs;
    if (diff !== 0) return diff;
    return b.alertId.localeCompare(a.alertId);
  });
}

export function buildRestrictedMapMarker(alert: AlertResponse): RestrictedMapMarker {
  const parsed = parseRestrictedIntrusionAlert(alert);
  return {
    alertId: parsed.alertId,
    mapId: parsed.mapId,
    zoneId: parsed.zoneId,
    zoneName: parsed.zoneName,
    robotId: parsed.robotId,
    xM: parsed.personLocation?.xM ?? null,
    yM: parsed.personLocation?.yM ?? null,
    rangeM: parsed.personLocation?.rangeM ?? null,
    status: parsed.status,
    statusLabel: parsed.statusLabel,
    isFalseAlarm: parsed.isFalseAlarm,
    reviewReason: parsed.reviewReason,
    detectedAt: parsed.detectedAt,
    message: readTrimmedString(alert.message),
    updatedAt: Date.now(),
  };
}
