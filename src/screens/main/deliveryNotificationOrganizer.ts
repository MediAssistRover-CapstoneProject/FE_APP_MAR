import type { DeliveryResponse } from '../../api/modules/delivery.api';
import type {
  AlertResponse,
  JobResponse,
  JobStepResponse,
} from '../../api/types';
import { deliveryPhase, selectedRunningStep } from './deliveryHandoff';
import type {
  DeliveryAlertIconKind,
  DeliveryAlertTone,
  NormalDeliveryFeedItem,
} from './staffSosDuty';

export const STALE_TODAY_ORDER_MS = 2 * 60 * 60 * 1000;

export type DeliveryOrderLifecycleState =
  | 'ARRIVED_ACTIONABLE'
  | 'APPROACHING_ACTIONABLE'
  | 'CREATED_ACTIONABLE'
  | 'RECEIVED_PENDING_FINISH'
  | 'COMPLETED'
  | 'EXPIRED_LOCKED'
  | 'CANCELLED_LOCKED'
  | 'FAILED_STUCK_LOCKED';

export type DeliveryFeedFilterTab = 'all' | 'actionable' | 'completed' | 'locked';

export interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  monthKey: string;
  dayKey: string;
  monthLabel: string;
  shortDateLabel: string;
  timeLabel: string;
}

export interface DeliveryOrderEventItem {
  alertId: string;
  notificationType: string;
  typeLabel: string;
  timeDisplay: string;
  createdAt?: string;
}

export interface OrganizedDeliveryNotificationItem extends NormalDeliveryFeedItem {
  orderKey: string;
  siblingAlertIds: string[];
  siblingAlerts: AlertResponse[];
  itemName?: string | null;
  itemQuantityLabel?: string | null;
  jobCode?: string | null;
  lifecycleState: DeliveryOrderLifecycleState;
  isLocked: boolean;
  canReceive: boolean;
  isPastDay: boolean;
  isStaleToday: boolean;
  lockReason?: string | null;
  lockedActionLabel?: string | null;
  dateKey: string;
  monthKey: string;
  dateDisplay: string;
  timeDisplay: string;
  eventCount: number;
  eventHistory: DeliveryOrderEventItem[];
}

export interface DeliveryDayGroup {
  dateKey: string;
  monthKey: string;
  title: string;
  subtitle: string;
  isToday: boolean;
  isYesterday: boolean;
  isPastDay: boolean;
  actionableCount: number;
  completedCount: number;
  lockedCount: number;
  items: OrganizedDeliveryNotificationItem[];
}

export interface DeliveryMonthGroup {
  monthKey: string;
  monthLabel: string;
  totalOrders: number;
  actionableCount: number;
  completedCount: number;
  lockedCount: number;
  days: DeliveryDayGroup[];
}

export interface OrganizedDeliveryFeedResult {
  items: OrganizedDeliveryNotificationItem[];
  monthGroups: DeliveryMonthGroup[];
  counts: {
    total: number;
    actionable: number;
    arrivedNow: number;
    completed: number;
    locked: number;
    unread: number;
  };
  availableMonths: Array<{ monthKey: string; monthLabel: string; count: number }>;
}

const WEEKDAY_LABELS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

const GENERIC_NOTIFICATION_TITLES = new Set([
  'đơn giao hàng mới dành cho bạn',
  'robot đã tới điểm nhận hàng',
  'robot đang đến gần',
  'thông báo giao nhận hàng',
  'đơn giao hàng từ robot',
]);

const LIFECYCLE_SORT_RANK: Record<DeliveryOrderLifecycleState, number> = {
  ARRIVED_ACTIONABLE: 0,
  APPROACHING_ACTIONABLE: 1,
  CREATED_ACTIONABLE: 2,
  RECEIVED_PENDING_FINISH: 3,
  COMPLETED: 4,
  EXPIRED_LOCKED: 5,
  CANCELLED_LOCKED: 5,
  FAILED_STUCK_LOCKED: 5,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeId(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function parseIsoMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function findByIdNormalized<T>(
  map: Record<string, T | undefined> | undefined | null,
  id?: string | null
): T | undefined {
  if (!map || !id) return undefined;
  const trimmed = id.trim();
  if (!trimmed) return undefined;
  if (trimmed in map && map[trimmed] !== undefined) return map[trimmed];
  const lower = trimmed.toLowerCase();
  if (lower in map && map[lower] !== undefined) return map[lower];
  for (const [k, v] of Object.entries(map)) {
    if (v !== undefined && k.trim().toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

function findJobByIdOrServiceRequest(
  jobsById: Record<string, JobResponse | undefined> | undefined | null,
  jobId?: string | null,
  serviceRequestId?: string | null
): JobResponse | undefined {
  if (!jobsById) return undefined;
  const byJob = findByIdNormalized(jobsById, jobId);
  if (byJob) return byJob;
  const reqNorm = normalizeId(serviceRequestId);
  if (!reqNorm) return undefined;
  for (const candidate of Object.values(jobsById)) {
    if (candidate && normalizeId(candidate.serviceRequestId) === reqNorm) {
      return candidate;
    }
  }
  return undefined;
}

function toNormalizedIdSet(
  input?: Record<string, true> | Iterable<string> | null
): Set<string> {
  const out = new Set<string>();
  if (!input) return out;
  if (typeof (input as Iterable<unknown>)[Symbol.iterator] === 'function') {
    for (const raw of input as Iterable<string>) {
      const normalized = normalizeId(raw);
      if (normalized) out.add(normalized);
    }
    return out;
  }
  for (const [key, flag] of Object.entries(input as Record<string, true>)) {
    if (flag) {
      const normalized = normalizeId(key);
      if (normalized) out.add(normalized);
    }
  }
  return out;
}

function allJobSteps(job?: JobResponse | null): JobStepResponse[] {
  if (!job) return [];
  if (Array.isArray(job.steps) && job.steps.length > 0) return job.steps;
  return job.tasks?.flatMap((task) => task.steps || []) || [];
}

export function getCalendarDateParts(
  ms: number,
  tzOffsetMinutes?: number
): CalendarDateParts {
  const useFixedOffset =
    typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes);
  const d = useFixedOffset ? new Date(ms + tzOffsetMinutes * 60_000) : new Date(ms);

  const year = useFixedOffset ? d.getUTCFullYear() : d.getFullYear();
  const month = (useFixedOffset ? d.getUTCMonth() : d.getMonth()) + 1;
  const day = useFixedOffset ? d.getUTCDate() : d.getDate();
  const weekday = useFixedOffset ? d.getUTCDay() : d.getDay();
  const hours = useFixedOffset ? d.getUTCHours() : d.getHours();
  const minutes = useFixedOffset ? d.getUTCMinutes() : d.getMinutes();

  const monthKey = `${year}-${pad2(month)}`;
  const dayKey = `${monthKey}-${pad2(day)}`;
  return {
    year,
    month,
    day,
    weekday,
    monthKey,
    dayKey,
    monthLabel: `Tháng ${pad2(month)} / ${year}`,
    shortDateLabel: `${pad2(day)}/${pad2(month)}/${year}`,
    timeLabel: `${pad2(hours)}:${pad2(minutes)}`,
  };
}

export function isPastCalendarDay(
  isoDate?: string | null,
  nowMs?: number,
  tzOffsetMinutes?: number
): boolean {
  const parsed = parseIsoMs(isoDate);
  if (parsed === null) return false;
  const referenceMs =
    typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  return (
    getCalendarDateParts(parsed, tzOffsetMinutes).dayKey <
    getCalendarDateParts(referenceMs, tzOffsetMinutes).dayKey
  );
}

function dayDiffFromParts(
  todayParts: CalendarDateParts,
  targetParts: CalendarDateParts
): number {
  const todayUtcDay = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
  const targetUtcDay = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day);
  return Math.round((todayUtcDay - targetUtcDay) / 86_400_000);
}

export function buildDayLabels(
  parts: CalendarDateParts | null,
  todayParts: CalendarDateParts
): {
  dateKey: string;
  monthKey: string;
  monthLabel: string;
  title: string;
  subtitle: string;
  isToday: boolean;
  isYesterday: boolean;
  isPastDay: boolean;
} {
  if (!parts) {
    return {
      dateKey: 'unknown',
      monthKey: 'unknown',
      monthLabel: 'Không rõ thời gian',
      title: 'Không rõ ngày',
      subtitle: 'Chưa có mốc thời gian từ máy chủ',
      isToday: false,
      isYesterday: false,
      isPastDay: false,
    };
  }

  const diffDays = dayDiffFromParts(todayParts, parts);
  const weekdayName = WEEKDAY_LABELS[parts.weekday] || 'Ngày';

  if (diffDays === 0) {
    return {
      dateKey: parts.dayKey,
      monthKey: parts.monthKey,
      monthLabel: parts.monthLabel,
      title: 'Hôm nay',
      subtitle: `${weekdayName}, ${parts.shortDateLabel}`,
      isToday: true,
      isYesterday: false,
      isPastDay: false,
    };
  }

  if (diffDays === 1) {
    return {
      dateKey: parts.dayKey,
      monthKey: parts.monthKey,
      monthLabel: parts.monthLabel,
      title: 'Hôm qua',
      subtitle: `${weekdayName}, ${parts.shortDateLabel}`,
      isToday: false,
      isYesterday: true,
      isPastDay: true,
    };
  }

  const isPastDay = parts.dayKey < todayParts.dayKey;
  return {
    dateKey: parts.dayKey,
    monthKey: parts.monthKey,
    monthLabel: parts.monthLabel,
    title: `${weekdayName}, ${parts.shortDateLabel}`,
    subtitle: diffDays > 1 ? `${diffDays} ngày trước` : parts.shortDateLabel,
    isToday: false,
    isYesterday: false,
    isPastDay,
  };
}

function resolveNotificationEventLabel(item: NormalDeliveryFeedItem): string {
  switch (String(item.notificationType || '').trim().toUpperCase()) {
    case 'DELIVERY_ARRIVED':
      return 'Robot đã tới';
    case 'DELIVERY_APPROACHING':
      return 'Robot sắp tới';
    case 'DELIVERY_CREATED':
      return 'Đơn giao mới';
    default:
      return item.typeLabel || 'Thông báo giao nhận';
  }
}

function getRepresentativeRank(item: NormalDeliveryFeedItem): number {
  if (item.isReceived) return 4;
  if (item.hasArrived || item.notificationType === 'DELIVERY_ARRIVED') return 3;
  if (item.notificationType === 'DELIVERY_APPROACHING') return 2;
  if (item.notificationType === 'DELIVERY_CREATED') return 1;
  return 0;
}

function resolveItemNameAndQuantity(
  groupItems: NormalDeliveryFeedItem[],
  job?: JobResponse,
  delivery?: DeliveryResponse
): { itemName: string | null; itemQuantityLabel: string | null } {
  let itemName: string | null = null;
  let quantityVal: number | null = null;
  let unitVal: string | null = null;

  const firstDeliveryItem = delivery?.items?.[0];
  if (firstDeliveryItem) {
    if (firstDeliveryItem.itemName?.trim()) {
      itemName = firstDeliveryItem.itemName.trim();
    } else if (firstDeliveryItem.itemCode?.trim()) {
      itemName = firstDeliveryItem.itemCode.trim();
    }
    if (
      typeof firstDeliveryItem.quantity === 'number' &&
      Number.isFinite(firstDeliveryItem.quantity) &&
      firstDeliveryItem.quantity > 0
    ) {
      quantityVal = firstDeliveryItem.quantity;
    }
    if (typeof firstDeliveryItem.unit === 'string' && firstDeliveryItem.unit.trim()) {
      unitVal = firstDeliveryItem.unit.trim();
    }
  }

  const input = (job?.inputJson || {}) as Record<string, unknown>;
  const inputItems = Array.isArray(input.items) ? input.items : [];
  const firstInputItem =
    inputItems.length > 0 && inputItems[0] && typeof inputItems[0] === 'object'
      ? (inputItems[0] as Record<string, unknown>)
      : null;

  if (!itemName && firstInputItem) {
    const rawName = firstInputItem.item_name ?? firstInputItem.itemName ?? firstInputItem.item_code;
    if (typeof rawName === 'string' && rawName.trim()) {
      itemName = rawName.trim();
    }
  }

  if (quantityVal === null && firstInputItem) {
    const rawQty = Number(firstInputItem.quantity);
    if (Number.isFinite(rawQty) && rawQty > 0) {
      quantityVal = rawQty;
    }
    const rawUnit = firstInputItem.unit;
    if (!unitVal && typeof rawUnit === 'string' && rawUnit.trim()) {
      unitVal = rawUnit.trim();
    }
  }

  if (!itemName && delivery?.request?.requestNote?.trim()) {
    itemName = delivery.request.requestNote.trim();
  }

  if (!itemName) {
    for (const candidate of groupItems) {
      const rawTitle = (candidate.title || '').trim();
      if (!rawTitle) continue;
      if (rawTitle.startsWith('Đơn hàng mới: ')) {
        const extracted = rawTitle.slice('Đơn hàng mới: '.length).trim();
        if (extracted) {
          itemName = extracted;
          break;
        }
      }
      if (!GENERIC_NOTIFICATION_TITLES.has(rawTitle.toLowerCase())) {
        itemName = rawTitle;
        break;
      }
    }
  }

  const itemQuantityLabel =
    quantityVal !== null ? `SL: ${quantityVal}${unitVal ? ` ${unitVal}` : ''}` : null;

  return { itemName, itemQuantityLabel };
}

function isActionableLifecycle(state: DeliveryOrderLifecycleState): boolean {
  return (
    state === 'ARRIVED_ACTIONABLE' ||
    state === 'APPROACHING_ACTIONABLE' ||
    state === 'CREATED_ACTIONABLE' ||
    state === 'RECEIVED_PENDING_FINISH'
  );
}

export function organizeNormalStaffDeliveryFeed(params: {
  feed: NormalDeliveryFeedItem[];
  jobsById?: Record<string, JobResponse | undefined> | null;
  deliveriesByRequestId?: Record<string, DeliveryResponse | undefined> | null;
  missingJobIds?: Record<string, true> | Iterable<string> | null;
  missingDeliveryRequestIds?: Record<string, true> | Iterable<string> | null;
  lockedKeys?: Iterable<string> | null;
  nowMs?: number;
  tzOffsetMinutes?: number;
  staleTodayThresholdMs?: number;
}): OrganizedDeliveryFeedResult {
  const {
    feed = [],
    jobsById,
    deliveriesByRequestId,
    tzOffsetMinutes,
  } = params;

  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs)
      ? params.nowMs
      : Date.now();
  const staleTodayThresholdMs =
    typeof params.staleTodayThresholdMs === 'number' &&
    Number.isFinite(params.staleTodayThresholdMs) &&
    params.staleTodayThresholdMs > 0
      ? params.staleTodayThresholdMs
      : STALE_TODAY_ORDER_MS;

  const missingJobSet = toNormalizedIdSet(params.missingJobIds);
  const missingDeliverySet = toNormalizedIdSet(params.missingDeliveryRequestIds);
  const lockedKeySet = toNormalizedIdSet(params.lockedKeys);
  const todayParts = getCalendarDateParts(nowMs, tzOffsetMinutes);

  // 1. Gom thông báo theo từng đơn (ưu tiên jobId -> serviceRequestId -> alertId)
  const groupsByOrderKey = new Map<string, NormalDeliveryFeedItem[]>();
  for (const item of feed) {
    if (!item) continue;
    const jobKey = normalizeId(item.jobId);
    const reqKey = normalizeId(item.serviceRequestId);
    const alertKey = normalizeId(item.alertId || item.id);
    const orderKey = jobKey
      ? `job:${jobKey}`
      : reqKey
      ? `req:${reqKey}`
      : `alert:${alertKey}`;

    const list = groupsByOrderKey.get(orderKey);
    if (list) {
      list.push(item);
    } else {
      groupsByOrderKey.set(orderKey, [item]);
    }
  }

  const organizedItems: OrganizedDeliveryNotificationItem[] = [];

  for (const [orderKey, groupItems] of groupsByOrderKey.entries()) {
    // Sắp xếp event cũ -> mới cho timeline lịch sử
    const chronological = [...groupItems].sort((a, b) => {
      const tA = parseIsoMs(a.createdAt || a.alert?.createdAt) ?? 0;
      const tB = parseIsoMs(b.createdAt || b.alert?.createdAt) ?? 0;
      return tA - tB;
    });

    const seenEventAlerts = new Set<string>();
    const eventHistory: DeliveryOrderEventItem[] = [];
    for (const ev of chronological) {
      const evAlertId = normalizeId(ev.alertId || ev.id);
      if (evAlertId && seenEventAlerts.has(evAlertId)) continue;
      if (evAlertId) seenEventAlerts.add(evAlertId);
      const evMs = parseIsoMs(ev.createdAt || ev.alert?.createdAt);
      const evParts = evMs !== null ? getCalendarDateParts(evMs, tzOffsetMinutes) : null;
      eventHistory.push({
        alertId: ev.alertId || ev.id,
        notificationType: ev.notificationType,
        typeLabel: resolveNotificationEventLabel(ev),
        timeDisplay: evParts ? evParts.timeLabel : '--:--',
        createdAt: ev.createdAt || ev.alert?.createdAt,
      });
    }

    // Chọn item đại diện tốt nhất: ưu tiên trạng thái tiến xa nhất -> mới nhất
    const representative = [...groupItems].sort((a, b) => {
      const rankDiff = getRepresentativeRank(b) - getRepresentativeRank(a);
      if (rankDiff !== 0) return rankDiff;
      const tA = parseIsoMs(a.createdAt || a.alert?.createdAt) ?? 0;
      const tB = parseIsoMs(b.createdAt || b.alert?.createdAt) ?? 0;
      return tB - tA;
    })[0];

    const siblingAlertIds: string[] = [];
    const siblingAlertIdSeen = new Set<string>();
    const siblingAlerts: AlertResponse[] = [];
    let resolvedJobId: string | undefined = representative.jobId;
    let resolvedReqId: string | undefined = representative.serviceRequestId;
    let resolvedRouteSummary: string | null = representative.routeSummary || null;
    let anyIsReceived = false;
    let anyHasArrived = false;
    let anyIsCompleted = false;
    let latestAlertMs: number | null = null;
    let latestAlertIso: string | undefined;

    for (const item of groupItems) {
      const aId = item.alertId || item.id;
      const aNorm = normalizeId(aId);
      if (aNorm && !siblingAlertIdSeen.has(aNorm)) {
        siblingAlertIdSeen.add(aNorm);
        siblingAlertIds.push(aId);
      }
      if (item.alert) {
        siblingAlerts.push(item.alert);
      }
      if (!resolvedJobId && item.jobId) resolvedJobId = item.jobId;
      if (!resolvedReqId && item.serviceRequestId) resolvedReqId = item.serviceRequestId;
      if (!resolvedRouteSummary && item.routeSummary) resolvedRouteSummary = item.routeSummary;
      if (item.isReceived) anyIsReceived = true;
      if (item.hasArrived) anyHasArrived = true;
      if (item.isCompleted) anyIsCompleted = true;

      const candidateIso = item.createdAt || item.alert?.createdAt;
      const candidateMs = parseIsoMs(candidateIso);
      if (candidateMs !== null && (latestAlertMs === null || candidateMs > latestAlertMs)) {
        latestAlertMs = candidateMs;
        latestAlertIso = candidateIso;
      }
    }

    const job = findJobByIdOrServiceRequest(jobsById, resolvedJobId, resolvedReqId);
    if (!resolvedJobId && job?.jobId) resolvedJobId = job.jobId;
    if (!resolvedReqId && job?.serviceRequestId) resolvedReqId = job.serviceRequestId;

    const delivery = resolvedReqId
      ? findByIdNormalized(deliveriesByRequestId, resolvedReqId)
      : undefined;

    const reqMeta = delivery?.request as
      | {
          status?: string;
          requestedAt?: string;
          createdAt?: string;
          completedAt?: string;
          cancelledAt?: string | null;
        }
      | undefined;

    const jobSteps = allJobSteps(job);

    const fallbackTimestamps = [
      job?.endedAt,
      job?.startedAt,
      job?.queuedAt,
      reqMeta?.requestedAt,
      reqMeta?.createdAt,
    ];
    let fallbackIso: string | undefined;
    let fallbackMs: number | null = null;
    for (const ts of fallbackTimestamps) {
      const ms = parseIsoMs(ts);
      if (ms !== null) {
        fallbackMs = ms;
        fallbackIso = ts || undefined;
        break;
      }
    }

    const canonicalTimestampIso = latestAlertIso || fallbackIso;
    const canonicalTimestampMs =
      latestAlertMs !== null ? latestAlertMs : fallbackMs;

    const activityTimestamps = [
      latestAlertMs,
      parseIsoMs(job?.acceptedAt),
      parseIsoMs(job?.startedAt),
      parseIsoMs(job?.queuedAt),
      parseIsoMs(reqMeta?.requestedAt || reqMeta?.createdAt),
      ...jobSteps.flatMap((s) => [
        parseIsoMs(s?.startedAt),
        parseIsoMs(s?.endedAt),
        parseIsoMs(s?.selectedAt),
      ]),
    ].filter((v): v is number => v !== null);
    const latestActivityMs =
      activityTimestamps.length > 0 ? Math.max(...activityTimestamps) : canonicalTimestampMs;

    const dateParts =
      canonicalTimestampMs !== null
        ? getCalendarDateParts(canonicalTimestampMs, tzOffsetMinutes)
        : null;
    const dayMeta = buildDayLabels(dateParts, todayParts);
    const isPastDay = dayMeta.isPastDay;
    const isAlertExpired = siblingAlerts.some((a) => {
      const expMs = parseIsoMs(a?.expiresAt);
      return expMs !== null && expMs <= nowMs;
    });
    const isDeadlinePastDay = isPastCalendarDay(
      delivery?.deliveryDeadline,
      nowMs,
      tzOffsetMinutes
    );
    const isExpired = isPastDay || isAlertExpired || isDeadlinePastDay;

    const runningStep = selectedRunningStep(job || null);
    const runningPhase = deliveryPhase(runningStep);
    const runningStepCode = String(runningStep?.stepCodeSnapshot || '')
      .trim()
      .toUpperCase();
    const hasPendingClosingStep = Boolean(
      job?.status === 'RUNNING' &&
        runningPhase === 'receiver' &&
        (runningStepCode === 'CLOSE_RECEIVER' ||
          runningStepCode === 'LOCK_RECEIVER' ||
          runningStepCode === 'VERIFY_RECEIVER')
    );

    const jobStatusUpper = String(job?.status || representative.jobStatus || '')
      .trim()
      .toUpperCase();
    const requestStatusUpper = String(reqMeta?.status || '')
      .trim()
      .toUpperCase();
    const stopStatusUpper = String(job?.stopStatus || '')
      .trim()
      .toUpperCase();

    const hasCancelledStep = jobSteps.some(
      (s) => String(s?.status || '').trim().toUpperCase() === 'CANCELLED'
    );
    const hasFailedOrInterruptedStep = jobSteps.some((s) => {
      const stepSt = String(s?.status || '').trim().toUpperCase();
      return (
        stepSt === 'FAILED' ||
        stepSt === 'INTERRUPTED' ||
        Boolean(s?.interruptionRequestedAt) ||
        Boolean(s?.errorCode)
      );
    });

    const isCancelled =
      jobStatusUpper === 'CANCELLED' ||
      Boolean(job?.cancelRequestedAt) ||
      Boolean(job?.stopRequestedAt) ||
      stopStatusUpper === 'CONFIRMED' ||
      requestStatusUpper === 'CANCELLED' ||
      Boolean(reqMeta?.cancelledAt) ||
      hasCancelledStep;

    const isFailedOrRecovery =
      jobStatusUpper === 'FAILED' ||
      jobStatusUpper === 'RECOVERY_REQUIRED' ||
      requestStatusUpper === 'FAILED' ||
      requestStatusUpper === 'DRAFT' ||
      Boolean(job?.errorCode) ||
      Boolean(job?.failureReason) ||
      hasFailedOrInterruptedStep;

    const normalizedJobId = normalizeId(resolvedJobId);
    const normalizedReqId = normalizeId(resolvedReqId);
    const isMissingOnServer =
      (Boolean(normalizedJobId) && missingJobSet.has(normalizedJobId)) ||
      (Boolean(normalizedReqId) && missingDeliverySet.has(normalizedReqId));

    const isOrphanAlert = !normalizedJobId && !anyIsReceived && !anyIsCompleted;

    const isManuallyLocked =
      (Boolean(normalizedJobId) && lockedKeySet.has(`job:${normalizedJobId}`)) ||
      siblingAlertIds.some((id) => lockedKeySet.has(`alert:${normalizeId(id)}`));

    const { itemName, itemQuantityLabel } = resolveItemNameAndQuantity(
      groupItems,
      job,
      delivery
    );

    let lifecycleState: DeliveryOrderLifecycleState;
    let isLocked = false;
    let canReceive = false;
    let isUnread = false;
    let isCompleted = anyIsCompleted;
    let isReceived = anyIsReceived;
    let badgeTone: DeliveryAlertTone = representative.badgeTone;
    let badgeLabel = representative.badgeLabel;
    let iconKind: DeliveryAlertIconKind = representative.iconKind;
    let message = representative.message;
    let primaryActionLabel = representative.primaryActionLabel;
    let lockReason: string | null = null;
    let lockedActionLabel: string | null = null;
    let isStaleToday = false;

    const manuallyRecovered = String(delivery?.handoverStatus || '').trim().toUpperCase() === 'MANUALLY_RECOVERED';
    const stopPending = stopStatusUpper === 'PENDING' ||
      (!!(job?.cancelRequestedAt || job?.stopRequestedAt) &&
        ['RUNNING', 'QUEUED', 'ACCEPTED', 'SUSPENDING', 'SUSPENDED'].includes(jobStatusUpper));
    if (stopPending || stopStatusUpper === 'RECOVERY_REQUIRED' || manuallyRecovered) {
      lifecycleState = isCancelled ? 'CANCELLED_LOCKED' : 'FAILED_STUCK_LOCKED';
      isLocked = true;
      badgeTone = 'slate';
      badgeLabel = stopPending ? 'Chờ robot dừng' : manuallyRecovered ? 'Đã thu hồi hàng' : 'Cần kiểm tra robot';
      lockedActionLabel = badgeLabel;
      lockReason = stopPending ? 'Đã yêu cầu dừng. Chờ robot xác nhận trước khi thao tác với thùng hàng.'
        : manuallyRecovered ? 'Nhân viên đã xác nhận lấy hàng và kiểm tra khóa thùng.'
        : 'Mở chi tiết nhiệm vụ để kiểm tra trạng thái dừng và hướng dẫn thu hồi hàng.';
      message = lockReason;
    } else if (isCancelled) {
      lifecycleState = 'CANCELLED_LOCKED';
      isLocked = true;
      canReceive = false;
      isUnread = false;
      badgeTone = 'slate';
      badgeLabel = 'Đã hủy · Đã khóa';
      lockedActionLabel = 'Đơn đã hủy · Đã khóa';
      lockReason =
        'Đơn hàng đã bị hủy trên hệ thống. Không thể thực hiện nhận hàng.';
      message = lockReason;
    } else if (
      isFailedOrRecovery ||
      isMissingOnServer ||
      isOrphanAlert ||
      isManuallyLocked
    ) {
      lifecycleState = 'FAILED_STUCK_LOCKED';
      isLocked = true;
      canReceive = false;
      isUnread = false;
      badgeTone = 'slate';
      const isRecoveredAtSos =
        String(delivery?.handoverStatus || '').trim().toUpperCase() === 'RECOVERED_AT_SOS' ||
        jobSteps.some(
          (s) =>
            s?.stepCodeSnapshot === 'VERIFY_SOS' &&
            String(s?.status || '').trim().toUpperCase() === 'SUCCEEDED'
        );
      const isReturningToSos =
        jobStatusUpper === 'RUNNING' && !isRecoveredAtSos &&
        jobSteps.some(
          (s) =>
            Boolean(s?.stepCodeSnapshot?.endsWith('_SOS')) &&
            !['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(String(s?.status).toUpperCase()) &&
            (s.jobStepId === job?.selectedJobStepId || Boolean(s.selectedAt) || Boolean(s.startedAt))
        );
      if (isManuallyLocked) {
        badgeLabel = 'Đã khóa lệnh treo';
        lockedActionLabel = 'Đã khóa lệnh nhận hàng';
        lockReason =
          'Lệnh nhận hàng bị treo đã được khóa để không gây nhầm lẫn.';
      } else if (isRecoveredAtSos) {
        badgeLabel = 'Đã thu hồi tại SOS';
        lockedActionLabel = 'Đã thu hồi tại phòng SOS';
        lockReason =
          'Đơn chưa bàn giao tại điểm nhận và đã được nhân viên trực SOS thu hồi an toàn.';
      } else if (isReturningToSos) {
        badgeLabel = 'Chuyển về SOS · Đã khóa';
        lockedActionLabel = 'Đang chuyển thu hồi về SOS';
        lockReason =
          'Người nhận đã từ chối hoặc quá thời gian chờ 30 giây tại điểm nhận. Robot đang giữ khóa ngăn và mang hàng về phòng SOS.';
      } else if (isMissingOnServer || isOrphanAlert) {
        badgeLabel = 'Lệnh treo · Đã khóa';
        lockedActionLabel = 'Lệnh lỗi · Đã khóa';
        lockReason =
          'Không tìm thấy đơn giao hàng trên hệ thống. Thông báo nhận hàng đã khóa.';
      } else if (jobStatusUpper === 'RECOVERY_REQUIRED') {
        badgeLabel = 'Treo · Đã khóa';
        lockedActionLabel = 'Đơn treo · Đã khóa';
        lockReason =
          'Robot gặp gián đoạn cần kiểm tra kỹ thuật. Đã tạm khóa thao tác nhận hàng.';
      } else {
        badgeLabel = 'Lỗi đơn · Đã khóa';
        lockedActionLabel = 'Đơn lỗi · Đã khóa';
        lockReason = job?.failureReason
          ? `Đơn gặp lỗi: ${job.failureReason} · Đã tự động khóa.`
          : job?.errorCode
          ? `Đơn gặp lỗi (${job.errorCode}) · Đã tự động khóa.`
          : 'Đơn giao hàng gặp lỗi. Hệ thống đã khóa thao tác nhận hàng.';
      }
      message = lockReason;
    } else if (
      (anyIsReceived && anyIsCompleted && !hasPendingClosingStep) ||
      (isExpired &&
        anyIsReceived &&
        (jobStatusUpper === 'SUCCEEDED' || requestStatusUpper === 'COMPLETED'))
    ) {
      lifecycleState = 'COMPLETED';
      isLocked = false;
      isCompleted = true;
      isReceived = true;
      canReceive = false;
      isUnread = false;
      badgeTone = 'emerald';
      badgeLabel = 'Đã hoàn thành';
      iconKind = 'arrived';
      primaryActionLabel = 'Hoàn thành đơn nhận hàng';
      message = 'Bạn đã nhận và hoàn tất đơn nhận hàng.';
    } else if (isExpired) {
      lifecycleState = 'EXPIRED_LOCKED';
      isLocked = true;
      canReceive = false;
      isUnread = false;
      badgeTone = 'slate';
      badgeLabel = isPastDay ? 'Quá ngày · Đã khóa' : 'Hết hạn · Đã khóa';
      lockedActionLabel = isPastDay
        ? 'Đã khóa nhận hàng (Qua ngày)'
        : 'Đã khóa nhận hàng (Hết hạn)';
      lockReason = isPastDay
        ? anyIsReceived
          ? 'Đơn từ ngày trước chưa hoàn tất bước đóng nắp. Hệ thống đã tự động khóa lưu trữ.'
          : 'Đơn giao nhận đã qua ngày nhưng chưa được nhận. Hệ thống đã tự động khóa và không cho phép nhận hàng nữa.'
        : isDeadlinePastDay
        ? 'Đơn giao nhận đã quá hạn giao theo lịch trên hệ thống. Đã tự động khóa không cho nhận nữa.'
        : 'Thông báo nhận hàng đã hết hiệu lực trên máy chủ. Đã tự động khóa.';
      message = lockReason;
    } else {
      isStaleToday = Boolean(
        !anyIsReceived &&
          latestActivityMs !== null &&
          nowMs - latestActivityMs >= staleTodayThresholdMs
      );
      if (anyIsReceived) {
        lifecycleState = 'RECEIVED_PENDING_FINISH';
        isLocked = false;
        canReceive = false;
        isReceived = true;
        isUnread = !anyIsCompleted;
        badgeTone = 'emerald';
        badgeLabel = 'Đã nhận hàng';
        iconKind = 'arrived';
        primaryActionLabel = 'Hoàn thành đơn nhận hàng';
      } else if (anyHasArrived) {
        lifecycleState = 'ARRIVED_ACTIONABLE';
        isLocked = false;
        canReceive = true;
        isUnread = true;
        badgeTone = 'emerald';
        badgeLabel = 'Đã tới nơi';
        iconKind = 'arrived';
        primaryActionLabel = 'Lấy hàng';
      } else if (representative.notificationType === 'DELIVERY_APPROACHING') {
        lifecycleState = 'APPROACHING_ACTIONABLE';
        isLocked = false;
        canReceive = true;
        isUnread = true;
        badgeTone = 'sky';
        badgeLabel = 'Sắp tới';
        iconKind = 'approaching';
        primaryActionLabel = 'Lấy hàng';
      } else {
        lifecycleState = 'CREATED_ACTIONABLE';
        isLocked = false;
        canReceive = true;
        isUnread = true;
        badgeTone = 'teal';
        badgeLabel = 'Đơn mới';
        iconKind = 'created';
        primaryActionLabel = 'Lấy hàng';
      }
    }

    organizedItems.push({
      ...representative,
      id: orderKey,
      jobId: resolvedJobId,
      serviceRequestId: resolvedReqId,
      jobStatus: jobStatusUpper || representative.jobStatus,
      routeSummary: resolvedRouteSummary,
      createdAt: canonicalTimestampIso,
      hasArrived: anyHasArrived,
      isReceived,
      isCompleted,
      isUnread,
      badgeTone,
      badgeLabel,
      iconKind,
      message,
      primaryActionLabel,
      orderKey,
      siblingAlertIds,
      siblingAlerts,
      itemName,
      itemQuantityLabel,
      jobCode: job?.jobCode || null,
      lifecycleState,
      isLocked,
      canReceive,
      isPastDay,
      isStaleToday,
      lockReason,
      lockedActionLabel,
      dateKey: dayMeta.dateKey,
      monthKey: dayMeta.monthKey,
      dateDisplay: dateParts ? dateParts.shortDateLabel : 'Không rõ ngày',
      timeDisplay: dateParts ? dateParts.timeLabel : '--:--',
      eventCount: eventHistory.length,
      eventHistory,
    });
  }

  // 2. Gom nhóm Tháng -> Ngày
  const monthMap = new Map<
    string,
    {
      monthKey: string;
      monthLabel: string;
      dayMap: Map<string, DeliveryDayGroup>;
    }
  >();

  for (const item of organizedItems) {
    const itemMs = parseIsoMs(item.createdAt);
    const parts = itemMs !== null ? getCalendarDateParts(itemMs, tzOffsetMinutes) : null;
    const dayMeta = buildDayLabels(parts, todayParts);

    let monthEntry = monthMap.get(dayMeta.monthKey);
    if (!monthEntry) {
      monthEntry = {
        monthKey: dayMeta.monthKey,
        monthLabel: dayMeta.monthLabel,
        dayMap: new Map<string, DeliveryDayGroup>(),
      };
      monthMap.set(dayMeta.monthKey, monthEntry);
    }

    let dayGroup = monthEntry.dayMap.get(dayMeta.dateKey);
    if (!dayGroup) {
      dayGroup = {
        dateKey: dayMeta.dateKey,
        monthKey: dayMeta.monthKey,
        title: dayMeta.title,
        subtitle: dayMeta.subtitle,
        isToday: dayMeta.isToday,
        isYesterday: dayMeta.isYesterday,
        isPastDay: dayMeta.isPastDay,
        actionableCount: 0,
        completedCount: 0,
        lockedCount: 0,
        items: [],
      };
      monthEntry.dayMap.set(dayMeta.dateKey, dayGroup);
    }

    dayGroup.items.push(item);
    if (item.isLocked) {
      dayGroup.lockedCount += 1;
    } else if (item.lifecycleState === 'COMPLETED') {
      dayGroup.completedCount += 1;
    } else {
      dayGroup.actionableCount += 1;
    }
  }

  const compareKeysDesc = (a: string, b: string) => {
    if (a === 'unknown' && b === 'unknown') return 0;
    if (a === 'unknown') return 1;
    if (b === 'unknown') return -1;
    return b.localeCompare(a);
  };

  const monthGroups: DeliveryMonthGroup[] = Array.from(monthMap.values())
    .sort((a, b) => compareKeysDesc(a.monthKey, b.monthKey))
    .map((m) => {
      const days = Array.from(m.dayMap.values())
        .sort((a, b) => compareKeysDesc(a.dateKey, b.dateKey))
        .map((day) => {
          const sortedItems = [...day.items].sort((a, b) => {
            if (day.isToday) {
              const rankDiff =
                LIFECYCLE_SORT_RANK[a.lifecycleState] -
                LIFECYCLE_SORT_RANK[b.lifecycleState];
              if (rankDiff !== 0) return rankDiff;
            }
            const tA = parseIsoMs(a.createdAt) ?? 0;
            const tB = parseIsoMs(b.createdAt) ?? 0;
            return tB - tA;
          });
          return {
            ...day,
            items: sortedItems,
          };
        });

      let totalOrders = 0;
      let actionableCount = 0;
      let completedCount = 0;
      let lockedCount = 0;
      for (const d of days) {
        totalOrders += d.items.length;
        actionableCount += d.actionableCount;
        completedCount += d.completedCount;
        lockedCount += d.lockedCount;
      }

      return {
        monthKey: m.monthKey,
        monthLabel: m.monthLabel,
        totalOrders,
        actionableCount,
        completedCount,
        lockedCount,
        days,
      };
    });

  const flatSortedItems = monthGroups.flatMap((m) =>
    m.days.flatMap((d) => d.items)
  );

  const counts = {
    total: flatSortedItems.length,
    actionable: flatSortedItems.filter((i) => isActionableLifecycle(i.lifecycleState))
      .length,
    arrivedNow: flatSortedItems.filter(
      (i) => i.lifecycleState === 'ARRIVED_ACTIONABLE'
    ).length,
    completed: flatSortedItems.filter((i) => i.lifecycleState === 'COMPLETED')
      .length,
    locked: flatSortedItems.filter((i) => i.isLocked).length,
    unread: flatSortedItems.filter((i) => i.isUnread && !i.isLocked).length,
  };

  const availableMonths = monthGroups.map((m) => ({
    monthKey: m.monthKey,
    monthLabel: m.monthLabel,
    count: m.totalOrders,
  }));

  return {
    items: flatSortedItems,
    monthGroups,
    counts,
    availableMonths,
  };
}

export function filterOrganizedDeliveryFeed(
  result: OrganizedDeliveryFeedResult,
  options: {
    filterTab: DeliveryFeedFilterTab;
    selectedMonthKey?: string | null;
  }
): DeliveryMonthGroup[] {
  const { filterTab, selectedMonthKey } = options;
  const monthFilter =
    selectedMonthKey && selectedMonthKey !== 'ALL' ? selectedMonthKey : null;

  const matchesFilter = (item: OrganizedDeliveryNotificationItem): boolean => {
    switch (filterTab) {
      case 'actionable':
        return isActionableLifecycle(item.lifecycleState);
      case 'completed':
        return item.lifecycleState === 'COMPLETED';
      case 'locked':
        return item.isLocked;
      case 'all':
      default:
        return true;
    }
  };

  const filteredMonths: DeliveryMonthGroup[] = [];
  for (const month of result.monthGroups) {
    if (monthFilter && month.monthKey !== monthFilter) continue;

    const filteredDays: DeliveryDayGroup[] = [];
    for (const day of month.days) {
      const items = day.items.filter(matchesFilter);
      if (items.length === 0) continue;

      let actionableCount = 0;
      let completedCount = 0;
      let lockedCount = 0;
      for (const item of items) {
        if (item.isLocked) lockedCount += 1;
        else if (item.lifecycleState === 'COMPLETED') completedCount += 1;
        else actionableCount += 1;
      }

      filteredDays.push({
        ...day,
        actionableCount,
        completedCount,
        lockedCount,
        items,
      });
    }

    if (filteredDays.length === 0) continue;

    let totalOrders = 0;
    let actionableCount = 0;
    let completedCount = 0;
    let lockedCount = 0;
    for (const day of filteredDays) {
      totalOrders += day.items.length;
      actionableCount += day.actionableCount;
      completedCount += day.completedCount;
      lockedCount += day.lockedCount;
    }

    filteredMonths.push({
      ...month,
      totalOrders,
      actionableCount,
      completedCount,
      lockedCount,
      days: filteredDays,
    });
  }

  return filteredMonths;
}
