import type { AlertResponse, IncidentResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { isBatteryAlert, isDeliverySosHandoverAlert, DELIVERY_SOS_RETURN_FAILED } from './sosDecision';
import { buildDayLabels, getCalendarDateParts } from './deliveryNotificationOrganizer';
import type {
  DeliveryDayGroup,
  DeliveryMonthGroup,
  DeliveryOrderLifecycleState,
  OrganizedDeliveryNotificationItem,
} from './deliveryNotificationOrganizer';

export type SosFeedFilterTab = 'all' | 'unread' | 'zone' | 'delivery';

export interface SosFacebookFeedEntry {
  id: string;
  kind: 'SOS' | 'DELIVERY' | 'SYSTEM';
  isUnread: boolean;
  isActiveEmergency: boolean;
  alertId: string;
  incidentId?: string | null;
  title: string;
  subtitle: string;
  statusLabel: string;
  relativeTime: string;
  timestampMs: number;
  sosSubKind?: 'FALL' | 'GESTURE_SOS' | 'BUTTON_SOS' | 'OTHER';
  deliveryItem?: OrganizedDeliveryNotificationItem;
  handoverJobId?: string;
  alertItem?: AlertResponse;
  linkedIncident?: IncidentResponse;
}

const LIFECYCLE_NEW_RANK: Record<DeliveryOrderLifecycleState, number> = {
  ARRIVED_ACTIONABLE: 0,
  APPROACHING_ACTIONABLE: 1,
  CREATED_ACTIONABLE: 2,
  RECEIVED_PENDING_FINISH: 3,
  COMPLETED: 4,
  EXPIRED_LOCKED: 5,
  CANCELLED_LOCKED: 6,
  FAILED_STUCK_LOCKED: 7,
};

function normalizeId(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function toNormalizedSet(keys?: Iterable<string> | null): Set<string> {
  const set = new Set<string>();
  if (!keys) return set;
  for (const key of keys) {
    const normalized = normalizeId(key);
    if (normalized) set.add(normalized);
  }
  return set;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatFacebookRelativeTime(
  isoDate?: string | null,
  nowMs: number = Date.now(),
  tzOffsetMinutes?: number
): string {
  if (!isoDate || typeof isoDate !== 'string') return 'Vừa xong';
  const targetMs = Date.parse(isoDate);
  if (!Number.isFinite(targetMs)) return 'Vừa xong';

  const diffMs = Math.max(0, nowMs - targetMs);
  if (diffMs < 60_000) return 'Vừa xong';
  if (diffMs < 3_600_000) {
    return `${Math.max(1, Math.floor(diffMs / 60_000))} phút`;
  }
  if (diffMs < 86_400_000) {
    return `${Math.max(1, Math.floor(diffMs / 3_600_000))} giờ`;
  }
  if (diffMs < 7 * 86_400_000) {
    return `${Math.max(1, Math.floor(diffMs / 86_400_000))} ngày`;
  }

  const useFixedOffset =
    typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes);
  const d = useFixedOffset ? new Date(targetMs + tzOffsetMinutes * 60_000) : new Date(targetMs);
  const day = useFixedOffset ? d.getUTCDate() : d.getDate();
  const month = (useFixedOffset ? d.getUTCMonth() : d.getMonth()) + 1;
  const hours = useFixedOffset ? d.getUTCHours() : d.getHours();
  const minutes = useFixedOffset ? d.getUTCMinutes() : d.getMinutes();
  return `${pad2(day)}/${pad2(month)} lúc ${pad2(hours)}:${pad2(minutes)}`;
}

export function buildDeliveryReadKey(alertId?: string | null): string {
  const id = normalizeId(alertId);
  return id ? `alert:${id}` : '';
}

export function buildSosReadKey(alertId?: string | null): string {
  const id = normalizeId(alertId);
  return id ? `sos:${id}` : '';
}

export function isDeliveryItemUnread(
  item: Pick<
    OrganizedDeliveryNotificationItem,
    'alertId' | 'isLocked' | 'lifecycleState' | 'isCompleted'
  >,
  readKeys: Iterable<string>
): boolean {
  if (!item || item.isLocked || item.lifecycleState === 'COMPLETED' || item.isCompleted) {
    return false;
  }
  const readKey = buildDeliveryReadKey(item.alertId);
  if (!readKey) return false;
  const readSet = toNormalizedSet(readKeys);
  return !readSet.has(readKey);
}

export function collectStaffBellCandidateIds(params: {
  isSosDuty: boolean;
  organizedDeliveryItems: Array<
    Pick<
      OrganizedDeliveryNotificationItem,
      'alertId' | 'isLocked' | 'lifecycleState' | 'isCompleted'
    >
  >;
  emergencyAlerts?: Array<Pick<AlertResponse, 'alertId' | 'status' | 'notificationType'>>;
}): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (key: string) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(key);
  };

  for (const item of params.organizedDeliveryItems || []) {
    if (!item || item.isLocked || item.lifecycleState === 'COMPLETED' || item.isCompleted) {
      continue;
    }
    pushUnique(buildDeliveryReadKey(item.alertId));
  }

  if (params.isSosDuty && Array.isArray(params.emergencyAlerts)) {
    for (const alert of params.emergencyAlerts) {
      if (!alert?.alertId) continue;
      const typeUpper = String(alert.notificationType || '').trim().toUpperCase();
      if (typeUpper.startsWith('DELIVERY_')) continue;
      const statusUpper = String(alert.status || '').trim().toUpperCase();
      if (statusUpper === 'OPEN' || statusUpper === 'ACKNOWLEDGED') {
        pushUnique(buildSosReadKey(alert.alertId));
      }
    }
  }

  return result;
}

export function computeBellUnseenCount(params: {
  candidateIds: string[];
  bellSeenKeys: Iterable<string>;
  isBellTabFocused: boolean;
}): { unseenCount: number; unseenIds: string[] } {
  if (params.isBellTabFocused) {
    return { unseenCount: 0, unseenIds: [] };
  }
  const seenSet = toNormalizedSet(params.bellSeenKeys);
  const unseenIds: string[] = [];
  const dedup = new Set<string>();

  for (const rawId of params.candidateIds || []) {
    const id = normalizeId(rawId);
    if (!id || dedup.has(id) || seenSet.has(id)) continue;
    dedup.add(id);
    unseenIds.push(id);
  }

  return {
    unseenCount: unseenIds.length,
    unseenIds,
  };
}

export function partitionFacebookDeliveryFeed(params: {
  monthGroups: DeliveryMonthGroup[];
  readKeys: Iterable<string>;
}): {
  newItems: OrganizedDeliveryNotificationItem[];
  earlierMonthGroups: DeliveryMonthGroup[];
  unreadCount: number;
} {
  const readSet = toNormalizedSet(params.readKeys);
  const newItems: OrganizedDeliveryNotificationItem[] = [];
  const earlierMonthGroups: DeliveryMonthGroup[] = [];

  for (const monthGroup of params.monthGroups || []) {
    const filteredDays: DeliveryDayGroup[] = [];
    for (const dayGroup of monthGroup.days || []) {
      const earlierItems: OrganizedDeliveryNotificationItem[] = [];
      for (const item of dayGroup.items || []) {
        if (isDeliveryItemUnread(item, readSet)) {
          newItems.push(item);
        } else {
          earlierItems.push(item);
        }
      }
      if (earlierItems.length > 0) {
        filteredDays.push({
          ...dayGroup,
          items: earlierItems,
        });
      }
    }
    if (filteredDays.length > 0) {
      earlierMonthGroups.push({
        ...monthGroup,
        days: filteredDays,
      });
    }
  }

  newItems.sort((a, b) => {
    const rankDiff =
      (LIFECYCLE_NEW_RANK[a.lifecycleState] ?? 9) - (LIFECYCLE_NEW_RANK[b.lifecycleState] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
  });

  return {
    newItems,
    earlierMonthGroups,
    unreadCount: newItems.length,
  };
}

function classifySosSubKind(
  alert: AlertResponse,
  incident?: IncidentResponse
): 'FALL' | 'GESTURE_SOS' | 'BUTTON_SOS' | 'OTHER' {
  const alertType = String(alert.notificationType || '').toUpperCase();
  const incidentType = String(incident?.incidentType || '').toUpperCase();
  if (
    incidentType.includes('FALL') ||
    alertType.includes('FALL')
  ) {
    return 'FALL';
  }
  if (
    incidentType.includes('GESTURE') ||
    alertType.includes('GESTURE')
  ) {
    return 'GESTURE_SOS';
  }
  if (
    incidentType.includes('SOS') ||
    alertType.includes('SOS')
  ) {
    return 'BUTTON_SOS';
  }
  return 'OTHER';
}

function buildSosEntryTitle(
  subKind: 'FALL' | 'GESTURE_SOS' | 'BUTTON_SOS' | 'OTHER',
  alert: AlertResponse
): string {
  switch (subKind) {
    case 'FALL':
      return 'Cảnh báo AI: Nghi người bị té ngã';
    case 'GESTURE_SOS':
      return 'Cảnh báo AI: Tín hiệu SOS tự động';
    case 'BUTTON_SOS':
      return 'Tín hiệu SOS khẩn cấp từ Robot';
    default:
      return alert.notificationType || 'Cảnh báo khẩn cấp';
  }
}

function buildSosEntryStatusLabel(
  alertStatus: string,
  incidentStatus?: string
): { label: string; isTerminal: boolean } {
  const incUpper = String(incidentStatus || '').trim().toUpperCase();
  const alertUpper = String(alertStatus || '').trim().toUpperCase();

  if (incUpper === 'FALSE_ALARM') return { label: 'Báo nhầm', isTerminal: true };
  if (incUpper === 'CLOSED' || (!incUpper && alertUpper === 'CLOSED')) {
    return { label: 'Đã đóng', isTerminal: true };
  }
  if (incUpper === 'RESOLVED' || (!incUpper && alertUpper === 'RESOLVED')) {
    return { label: 'Đã giải quyết', isTerminal: true };
  }
  if (incUpper === 'IN_PROGRESS') return { label: 'Đang xử lý', isTerminal: false };
  if (incUpper === 'ACKNOWLEDGED' || alertUpper === 'ACKNOWLEDGED') {
    return { label: 'Đã tiếp nhận', isTerminal: false };
  }
  return { label: 'Đang xảy ra', isTerminal: false };
}

export function buildSosUnifiedFacebookFeed(params: {
  emergencyAlerts: AlertResponse[];
  handoverAlerts?: AlertResponse[];
  incidents: IncidentResponse[];
  deliveryItems: OrganizedDeliveryNotificationItem[];
  readKeys: Iterable<string>;
  filter?: SosFeedFilterTab | 'sos';
  nowMs?: number;
  tzOffsetMinutes?: number;
}): {
  newEntries: SosFacebookFeedEntry[];
  earlierEntries: SosFacebookFeedEntry[];
  unreadCount: number;
  sosCount: number;
  deliveryCount: number;
  totalCount: number;
} {
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const readSet = toNormalizedSet(params.readKeys);
  const filter = params.filter || 'all';

  const incidentsById = new Map<string, IncidentResponse>();
  for (const inc of params.incidents || []) {
    if (inc?.incidentId) {
      incidentsById.set(inc.incidentId.toLowerCase(), inc);
    }
  }

  const allEntries: SosFacebookFeedEntry[] = [];
  const seenIncidents = new Set<string>();
  let sosCount = 0;
  let deliveryCount = 0;

  for (const alert of params.handoverAlerts || []) {
    const jobId = alert.dataJson?.job_id ?? alert.dataJson?.jobId;
    const failed = alert.notificationType?.trim().toUpperCase() === DELIVERY_SOS_RETURN_FAILED;
    if (!isDeliverySosHandoverAlert(alert) || !alert.alertId || typeof jobId !== 'string' || !jobId.trim()) continue;
    const id = buildDeliveryReadKey(alert.alertId);
    deliveryCount += 1;
    allEntries.push({
      id, kind: 'DELIVERY', alertId: alert.alertId, handoverJobId: jobId,
      isUnread: alert.status === 'OPEN' && !readSet.has(id), isActiveEmergency: false,
      title: failed ? 'Robot chưa về tới phòng SOS' : 'Robot đã đến điểm SOS',
      subtitle: failed ? 'Kiểm tra trạng thái robot trước khi thu hồi hàng.' : 'Mở đơn để tiếp nhận hàng tại phòng SOS.',
      statusLabel: 'Thu hồi hàng',
      relativeTime: formatFacebookRelativeTime(alert.createdAt, nowMs, params.tzOffsetMinutes),
      timestampMs: parseTimestampMs(alert.createdAt),
    });
  }

  for (const alert of params.emergencyAlerts || []) {
    if (!alert?.alertId) continue;
    const typeUpper = String(alert.notificationType || '').trim().toUpperCase();
    if (typeUpper.startsWith('DELIVERY_')) continue;
    const batteryAlert = isBatteryAlert(alert);
    if (!batteryAlert && alert.incidentId) {
      const incKey = alert.incidentId.toLowerCase();
      if (seenIncidents.has(incKey)) continue;
      seenIncidents.add(incKey);
    }

    const linkedIncident = !batteryAlert && alert.incidentId
      ? incidentsById.get(alert.incidentId.toLowerCase())
      : undefined;
    const subKind = batteryAlert ? undefined : classifySosSubKind(alert, linkedIncident);
    const { label: statusLabel, isTerminal } = buildSosEntryStatusLabel(
      alert.status,
      linkedIncident?.status
    );
    const readKey = buildSosReadKey(alert.alertId);
    const isUnread = !isTerminal && Boolean(readKey) && !readSet.has(readKey);

    const data = (alert.dataJson || {}) as Record<string, any>;
    const area = userMessage(
      data.map_name || data.location || data.room,
      'Khu vực bệnh viện'
    );
    const subtitleParts = [
      userMessage(alert.message, batteryAlert ? 'Robot cần được theo dõi pin.' : 'Cảnh báo từ robot cần xác minh.'),
      area ? `Khu vực: ${area}` : '',
    ].filter(Boolean);

    if (!batteryAlert) sosCount += 1;
    allEntries.push({
      id: readKey || `sos:${alert.alertId}`,
      kind: batteryAlert ? 'SYSTEM' : 'SOS',
      isUnread,
      isActiveEmergency: !batteryAlert && !isTerminal,
      alertId: alert.alertId,
      incidentId: batteryAlert ? undefined : alert.incidentId,
      title: subKind ? buildSosEntryTitle(subKind, alert) : 'Cảnh báo pin robot',
      subtitle: subtitleParts.join(' · '),
      statusLabel,
      relativeTime: formatFacebookRelativeTime(alert.createdAt, nowMs, params.tzOffsetMinutes),
      timestampMs: parseTimestampMs(alert.createdAt),
      sosSubKind: subKind,
      alertItem: alert,
      linkedIncident,
    });
  }

  for (const item of params.deliveryItems || []) {
    if (!item?.alertId) continue;
    deliveryCount += 1;
    const isUnread = isDeliveryItemUnread(item, readSet);
    const title = item.itemName || item.title;
    const routePart = item.routeSummary ? ` · ${item.routeSummary}` : '';
    allEntries.push({
      id: buildDeliveryReadKey(item.alertId) || `alert:${item.alertId}`,
      kind: 'DELIVERY',
      isUnread,
      isActiveEmergency: false,
      alertId: item.alertId,
      title: `${item.typeLabel}: ${title}`,
      subtitle: `${item.message}${routePart}`,
      statusLabel: item.badgeLabel,
      relativeTime: formatFacebookRelativeTime(item.createdAt, nowMs, params.tzOffsetMinutes),
      timestampMs: parseTimestampMs(item.createdAt),
      deliveryItem: item,
    });
  }

  const unreadTotal = allEntries.filter((e) => e.isUnread).length;

  const filtered = allEntries.filter((entry) => {
    if (filter === 'unread') return entry.isUnread;
    if (filter === 'zone') return false; // Zone entries are merged by the timeline.
    if (filter === 'sos') return entry.kind === 'SOS';
    if (filter === 'delivery') return entry.kind === 'DELIVERY';
    return true;
  });

  const newEntries: SosFacebookFeedEntry[] = [];
  const earlierEntries: SosFacebookFeedEntry[] = [];
  for (const entry of filtered) {
    if (entry.isUnread) newEntries.push(entry);
    else earlierEntries.push(entry);
  }

  const sortByEmergencyAndTime = (a: SosFacebookFeedEntry, b: SosFacebookFeedEntry) => {
    const aEmerg = a.isActiveEmergency ? 1 : 0;
    const bEmerg = b.isActiveEmergency ? 1 : 0;
    if (bEmerg !== aEmerg) return bEmerg - aEmerg;
    return b.timestampMs - a.timestampMs;
  };

  newEntries.sort(sortByEmergencyAndTime);
  earlierEntries.sort((a, b) => b.timestampMs - a.timestampMs);

  return {
    newEntries,
    earlierEntries,
    unreadCount: unreadTotal,
    sosCount,
    deliveryCount,
    totalCount: allEntries.length,
  };
}

type SosTimelineEntry = SosFacebookFeedEntry | {
  kind: 'ZONE';
  id: string;
  timestampMs: number;
  alert: AlertResponse;
};

export function groupSosNotificationsByDay(
  feed: Pick<ReturnType<typeof buildSosUnifiedFacebookFeed>, 'newEntries' | 'earlierEntries'>,
  zoneAlerts: AlertResponse[],
  nowMs: number
) {
  const vietnamOffsetMinutes = 7 * 60;
  const today = getCalendarDateParts(nowMs, vietnamOffsetMinutes);
  const entries: SosTimelineEntry[] = [...feed.newEntries, ...feed.earlierEntries];
  for (const alert of zoneAlerts) {
    entries.push({
      kind: 'ZONE', id: 'zone:' + alert.alertId, alert,
      timestampMs: parseTimestampMs(alert.createdAt) || parseTimestampMs(alert.dataJson?.detected_at),
    });
  }
  entries.sort((a, b) => b.timestampMs - a.timestampMs || a.id.localeCompare(b.id));

  type Day = { key: string; label: string; rows: { entry: SosTimelineEntry; time: string }[] };
  const days = new Map<string, Day>();
  for (const entry of entries) {
    const parts = entry.timestampMs ? getCalendarDateParts(entry.timestampMs, vietnamOffsetMinutes) : null;
    const key = parts?.dayKey ?? 'unknown';
    let day = days.get(key);
    if (!day) {
      const labels = buildDayLabels(parts, today);
      day = {
        key,
        label: parts && (labels.isToday || labels.isYesterday)
          ? labels.title + ' · ' + parts.shortDateLabel : labels.title,
        rows: [],
      };
      days.set(key, day);
    }
    day.rows.push({ entry, time: parts?.timeLabel ?? '' });
  }
  return Array.from(days.values());
}
