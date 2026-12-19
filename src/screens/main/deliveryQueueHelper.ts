import type { DeliveryResponse as ApiDeliveryResponse } from '../../api/modules/delivery.api';
import type {
  DeliveryResponse as LegacyDeliveryResponse,
  EndpointResponse,
  JobResponse,
} from '../../api/types';

export type AnyDeliveryResponse = ApiDeliveryResponse | LegacyDeliveryResponse;

export const ACTIVE_PIPELINE_JOB_STATUSES = new Set<string>([
  'RUNNING',
  'ACCEPTED',
  'SUSPENDING',
  'SUSPENDED',
  'QUEUED',
]);

export const ACTIVE_SERVICE_REQUEST_STATUSES = new Set<string>([
  'SUBMITTED',
  'QUEUED',
  'IN_PROGRESS',
  'RUNNING',
]);

export interface JobStatusBadgeInfo {
  label: string;
  shortLabel: string;
  color: string;
  bg: string;
  borderColor: string;
  tone: 'running' | 'queued' | 'success' | 'danger' | 'warning' | 'neutral';
}

export interface PriorityBadgeInfo {
  label: string;
  color: string;
  bg: string;
}

export interface MissionTrackingSummary {
  runningCount: number;
  queuedCount: number;
  completedCount: number;
  attentionCount: number;
  hasActiveOrQueued: boolean;
}

export interface OrganizedMissionTrackingFeed<
  TDelivery extends AnyDeliveryResponse = AnyDeliveryResponse,
> {
  queuePositions: Record<string, number>;
  activeJobs: JobResponse[];
  unlinkedQueuedRequests: TDelivery[];
  historyJobs: JobResponse[];
  summary: MissionTrackingSummary;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return Number.NaN;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function compareQueuedOrder(a: JobResponse, b: JobResponse): number {
  const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
  if (priorityDiff !== 0) return priorityDiff;

  const aTime = parseTimestampMs(a.queuedAt);
  const bTime = parseTimestampMs(b.queuedAt);
  if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
    return aTime - bTime;
  }
  if (Number.isFinite(aTime) && !Number.isFinite(bTime)) return -1;
  if (!Number.isFinite(aTime) && Number.isFinite(bTime)) return 1;

  return String(a.jobId || '').localeCompare(String(b.jobId || ''));
}

function compareRecentDesc(a: JobResponse, b: JobResponse): number {
  const aTime =
    parseTimestampMs(a.startedAt) ||
    parseTimestampMs(a.queuedAt) ||
    parseTimestampMs(a.endedAt) ||
    0;
  const bTime =
    parseTimestampMs(b.startedAt) ||
    parseTimestampMs(b.queuedAt) ||
    parseTimestampMs(b.endedAt) ||
    0;
  const aMs = Number.isFinite(aTime) ? aTime : 0;
  const bMs = Number.isFinite(bTime) ? bTime : 0;
  if (bMs !== aMs) return bMs - aMs;
  return String(a.jobId || '').localeCompare(String(b.jobId || ''));
}

function compareHistoryDesc(a: JobResponse, b: JobResponse): number {
  const aRecovery = a.status === 'RECOVERY_REQUIRED' ? 1 : 0;
  const bRecovery = b.status === 'RECOVERY_REQUIRED' ? 1 : 0;
  if (bRecovery !== aRecovery) return bRecovery - aRecovery;

  const aTime = parseTimestampMs(a.endedAt) || parseTimestampMs(a.queuedAt) || 0;
  const bTime = parseTimestampMs(b.endedAt) || parseTimestampMs(b.queuedAt) || 0;
  const aMs = Number.isFinite(aTime) ? aTime : 0;
  const bMs = Number.isFinite(bTime) ? bTime : 0;
  if (bMs !== aMs) return bMs - aMs;
  return String(a.jobId || '').localeCompare(String(b.jobId || ''));
}

/**
 * Compute 1-based queue ranks matching BE `JobRepository.findUnassignedQueuedJobIds`:
 * `priority DESC, queuedAt ASC, jobId ASC`. Cancelled-requested jobs are excluded.
 */
export function computeQueuePositions(jobs: JobResponse[]): Record<string, number> {
  const queued = jobs.filter(
    (job) => Boolean(job?.jobId) && job.status === 'QUEUED' && !job.cancelRequestedAt
  );
  const sorted = [...queued].sort(compareQueuedOrder);
  const positions: Record<string, number> = {};
  sorted.forEach((job, idx) => {
    positions[job.jobId] = idx + 1;
  });
  return positions;
}

export function formatJobStatusVi(
  status?: string | null,
  options?: { cancelRequestedAt?: string | null; queuePosition?: number; handoverStatus?: string | null }
): JobStatusBadgeInfo {
  const normalized = String(status || '').trim().toUpperCase();
  const handoverUpper = String(options?.handoverStatus || '').trim().toUpperCase();
  if (handoverUpper === 'RECOVERED_AT_SOS' || handoverUpper === 'MANUALLY_RECOVERED') {
    return {
      label: handoverUpper === 'RECOVERED_AT_SOS' ? 'Đã thu hồi tại SOS' : 'Đã thu hồi hàng',
      shortLabel: handoverUpper === 'RECOVERED_AT_SOS' ? 'Thu hồi SOS' : 'Đã thu hồi',
      color: '#0F766E',
      bg: '#CCFBF1',
      borderColor: '#99F6E4',
      tone: 'neutral',
    };
  }
  const isTerminal =
    normalized === 'CANCELLED' ||
    normalized === 'SUCCEEDED' ||
    normalized === 'FAILED' ||
    normalized === 'RECOVERY_REQUIRED';

  if (options?.cancelRequestedAt && !isTerminal) {
    return {
      label: 'Đang hủy...',
      shortLabel: 'Đang hủy...',
      color: '#B45309',
      bg: '#FEF3C7',
      borderColor: '#FDE68A',
      tone: 'warning',
    };
  }

  switch (normalized) {
    case 'RUNNING':
      return {
        label: 'Đang vận chuyển',
        shortLabel: 'Đang chạy',
        color: '#0369A1',
        bg: '#E0F2FE',
        borderColor: '#BAE6FD',
        tone: 'running',
      };
    case 'ACCEPTED':
      return {
        label: 'Robot đã nhận',
        shortLabel: 'Đã nhận lệnh',
        color: '#0284C7',
        bg: '#E0F2FE',
        borderColor: '#BAE6FD',
        tone: 'running',
      };
    case 'QUEUED': {
      const pos = options?.queuePosition;
      const queuedLabel = typeof pos === 'number' && pos > 0 ? `Hàng đợi #${pos}` : 'Trong hàng đợi';
      return {
        label: queuedLabel,
        shortLabel: queuedLabel,
        color: '#B45309',
        bg: '#FEF3C7',
        borderColor: '#FDE68A',
        tone: 'queued',
      };
    }
    case 'SUSPENDING':
      return {
        label: 'Đang tạm dừng',
        shortLabel: 'Tạm dừng',
        color: '#B45309',
        bg: '#FEF3C7',
        borderColor: '#FDE68A',
        tone: 'warning',
      };
    case 'SUSPENDED':
      return {
        label: 'Tạm hoãn chờ',
        shortLabel: 'Tạm hoãn',
        color: '#9A3412',
        bg: '#FFEDD5',
        borderColor: '#FED7AA',
        tone: 'warning',
      };
    case 'SUCCEEDED':
      return {
        label: 'Hoàn tất',
        shortLabel: 'Hoàn tất',
        color: '#047857',
        bg: '#D1FAE5',
        borderColor: '#A7F3D0',
        tone: 'success',
      };
    case 'FAILED':
      return {
        label: 'Thất bại',
        shortLabel: 'Thất bại',
        color: '#B42318',
        bg: '#FEE2E2',
        borderColor: '#FECACA',
        tone: 'danger',
      };
    case 'CANCELLED':
      return {
        label: 'Đã hủy',
        shortLabel: 'Đã hủy',
        color: '#475569',
        bg: '#F1F5F9',
        borderColor: '#CBD5E1',
        tone: 'neutral',
      };
    case 'RECOVERY_REQUIRED':
      return {
        label: 'Cần kiểm tra',
        shortLabel: 'Cần kiểm tra',
        color: '#B45309',
        bg: '#FFEDD5',
        borderColor: '#FED7AA',
        tone: 'warning',
      };
    default:
      return {
        label: 'Chờ cập nhật',
        shortLabel: 'Chờ cập nhật',
        color: '#475569',
        bg: '#F1F5F9',
        borderColor: '#E2E8F0',
        tone: 'neutral',
      };
  }
}

export function formatServiceRequestStatusVi(status?: string | null): JobStatusBadgeInfo {
  const normalized = String(status || '').trim().toUpperCase();
  switch (normalized) {
    case 'DRAFT':
      return {
        label: 'Bản nháp',
        shortLabel: 'Bản nháp',
        color: '#475569',
        bg: '#F1F5F9',
        borderColor: '#CBD5E1',
        tone: 'neutral',
      };
    case 'SUBMITTED':
      return {
        label: 'Đã gửi',
        shortLabel: 'Đã gửi',
        color: '#B45309',
        bg: '#FEF3C7',
        borderColor: '#FDE68A',
        tone: 'queued',
      };
    case 'QUEUED':
      return {
        label: 'Trong hàng đợi',
        shortLabel: 'Hàng đợi',
        color: '#B45309',
        bg: '#FEF3C7',
        borderColor: '#FDE68A',
        tone: 'queued',
      };
    case 'IN_PROGRESS':
    case 'RUNNING':
      return {
        label: 'Đang thực hiện',
        shortLabel: 'Đang chạy',
        color: '#0369A1',
        bg: '#E0F2FE',
        borderColor: '#BAE6FD',
        tone: 'running',
      };
    case 'COMPLETED':
      return {
        label: 'Hoàn tất',
        shortLabel: 'Hoàn tất',
        color: '#047857',
        bg: '#D1FAE5',
        borderColor: '#A7F3D0',
        tone: 'success',
      };
    case 'FAILED':
      return {
        label: 'Thất bại',
        shortLabel: 'Thất bại',
        color: '#B42318',
        bg: '#FEE2E2',
        borderColor: '#FECACA',
        tone: 'danger',
      };
    case 'CANCELLED':
      return {
        label: 'Đã hủy',
        shortLabel: 'Đã hủy',
        color: '#475569',
        bg: '#F1F5F9',
        borderColor: '#CBD5E1',
        tone: 'neutral',
      };
    case 'RECOVERY_REQUIRED':
      return {
        label: 'Cần kiểm tra',
        shortLabel: 'Cần kiểm tra',
        color: '#B45309',
        bg: '#FFEDD5',
        borderColor: '#FED7AA',
        tone: 'warning',
      };
    default:
      return {
        label: 'Chờ cập nhật',
        shortLabel: 'Chờ cập nhật',
        color: '#475569',
        bg: '#F1F5F9',
        borderColor: '#E2E8F0',
        tone: 'neutral',
      };
  }
}

export function formatPriorityVi(priority?: number | null): PriorityBadgeInfo {
  const value = typeof priority === 'number' && Number.isFinite(priority) ? priority : 50;
  if (value >= 80) {
    return {
      label: 'Ưu tiên cao',
      color: '#B45309',
      bg: '#FEF3C7',
    };
  }
  if (value < 40) {
    return {
      label: 'Ưu tiên thấp',
      color: '#475569',
      bg: '#F1F5F9',
    };
  }
  return {
    label: 'Bình thường',
    color: '#0369A1',
    bg: '#EDF5FA',
  };
}

export function resolveDeliveryRequestId(
  delivery?: { request?: { serviceRequestId?: string | null; requestId?: string | null } } | null
): string | undefined {
  const reqId = delivery?.request?.serviceRequestId || delivery?.request?.requestId;
  return typeof reqId === 'string' && reqId.trim().length > 0 ? reqId.trim() : undefined;
}

export function resolveMapJobEndpoints(
  job: JobResponse,
  epList: EndpointResponse[],
  delivery?: AnyDeliveryResponse | null
): {
  originEpId?: string;
  targetEpId?: string;
  originName: string | null;
  destinationName: string;
  isEscort: boolean;
  isDelivery: boolean;
  itemTitle?: string;
} {
  const input = (job.inputJson || {}) as Record<string, any>;
  const targetEpId: string | undefined =
    input.endpoint_id ||
    input.destination_endpoint_id ||
    input.destinationEndpointId ||
    input.delivery_endpoint_id ||
    input.deliveryEndpointId ||
    delivery?.resolvedDeliveryEndpointId ||
    delivery?.deliveryEndpointId ||
    undefined;

  const originEpId: string | undefined =
    input.origin_endpoint_id ||
    input.originEndpointId ||
    input.pickup_endpoint_id ||
    input.pickupEndpointId ||
    delivery?.pickupEndpointId ||
    undefined;

  const normalize = (id?: string) => (id ? id.trim().toLowerCase() : '');
  const targetEp = targetEpId
    ? epList.find((e) => normalize(e.endpointId) === normalize(targetEpId))
    : undefined;
  const originEp = originEpId
    ? epList.find((e) => normalize(e.endpointId) === normalize(originEpId))
    : undefined;

  const destinationName = targetEp
    ? targetEp.endpointName
    : input.target_mode === 'ENDPOINT_GROUP'
      ? 'Khu vực chỉ định'
      : targetEpId
        ? `Điểm ${String(targetEpId).substring(0, 8)}...`
        : 'Vị trí yêu cầu';

  const originName = originEp ? originEp.endpointName : null;

  const isEscort = Boolean(input.escort_mode || input.patient_reference || input.patientReference);
  const isDelivery = Boolean(
    delivery ||
      input.items ||
      input.pickup_endpoint_id ||
      input.pickupEndpointId ||
      input.delivery_endpoint_id ||
      input.deliveryEndpointId
  );

  const firstInputItem = Array.isArray(input.items) ? input.items[0] : undefined;
  const itemTitle =
    delivery?.items?.[0]?.itemName ||
    firstInputItem?.item_name ||
    firstInputItem?.itemName ||
    undefined;

  return {
    originEpId,
    targetEpId,
    originName,
    destinationName,
    isEscort,
    isDelivery,
    itemTitle: typeof itemTitle === 'string' && itemTitle.trim() ? itemTitle.trim() : undefined,
  };
}

export function organizeMissionTrackingFeed<
  TDelivery extends AnyDeliveryResponse = AnyDeliveryResponse,
>(
  jobs: JobResponse[],
  senderDeliveries: TDelivery[] = []
): OrganizedMissionTrackingFeed<TDelivery> {
  const dedupedJobsMap = new Map<string, JobResponse>();
  for (const job of jobs) {
    if (!job?.jobId) continue;
    const key = job.jobId.toLowerCase();
    if (!dedupedJobsMap.has(key)) {
      dedupedJobsMap.set(key, job);
    }
  }
  const dedupedJobs = Array.from(dedupedJobsMap.values());
  const queuePositions = computeQueuePositions(dedupedJobs);

  const linkedRequestIds = new Set<string>();
  for (const job of dedupedJobs) {
    if (job.serviceRequestId) {
      linkedRequestIds.add(job.serviceRequestId.toLowerCase());
    }
  }

  const runningMotionJobs: JobResponse[] = [];
  const queuedJobs: JobResponse[] = [];
  const historyJobs: JobResponse[] = [];

  for (const job of dedupedJobs) {
    if (job.status === 'QUEUED') {
      queuedJobs.push(job);
    } else if (ACTIVE_PIPELINE_JOB_STATUSES.has(job.status)) {
      runningMotionJobs.push(job);
    } else {
      historyJobs.push(job);
    }
  }

  runningMotionJobs.sort(compareRecentDesc);
  queuedJobs.sort(compareQueuedOrder);
  historyJobs.sort(compareHistoryDesc);

  const activeJobs = [...runningMotionJobs, ...queuedJobs];

  const seenReqIds = new Set<string>();
  const unlinkedQueuedRequests: TDelivery[] = [];
  for (const req of senderDeliveries) {
    const reqId = resolveDeliveryRequestId(req);
    if (!reqId) continue;
    const lowerId = reqId.toLowerCase();
    if (linkedRequestIds.has(lowerId) || seenReqIds.has(lowerId)) continue;
    seenReqIds.add(lowerId);

    const status = String(req.request?.status || '').toUpperCase();
    if (ACTIVE_SERVICE_REQUEST_STATUSES.has(status) && !req.request?.cancelledAt) {
      unlinkedQueuedRequests.push(req);
    }
  }

  const runningCount = runningMotionJobs.length;
  const queuedCount = queuedJobs.length + unlinkedQueuedRequests.length;
  const completedCount = historyJobs.filter((j) => j.status === 'SUCCEEDED').length;
  const attentionCount = historyJobs.filter((j) => j.status === 'RECOVERY_REQUIRED').length;

  return {
    queuePositions,
    activeJobs,
    unlinkedQueuedRequests,
    historyJobs,
    summary: {
      runningCount,
      queuedCount,
      completedCount,
      attentionCount,
      hasActiveOrQueued: runningCount + queuedCount > 0,
    },
  };
}

export interface HistoryDeliveryEntry {
  job: JobResponse;
  timestampIso: string | null;
  timeLabel: string;
}

export interface HistoryDeliveryDayGroup {
  dateKey: string;
  monthKey: string;
  dayNumberLabel: string;
  weekdayShortLabel: string;
  title: string;
  subtitle: string;
  shortDateLabel: string;
  isToday: boolean;
  isYesterday: boolean;
  totalCount: number;
  succeededCount: number;
  cancelledOrFailedCount: number;
  attentionCount: number;
  entries: HistoryDeliveryEntry[];
}

export interface HistoryDeliveryMonthGroup {
  monthKey: string;
  monthLabel: string;
  shortMonthLabel: string;
  dayCount: number;
  totalCount: number;
  succeededCount: number;
  cancelledOrFailedCount: number;
  attentionCount: number;
  days: HistoryDeliveryDayGroup[];
}

export interface GroupedDeliveryHistoryResult {
  monthGroups: HistoryDeliveryMonthGroup[];
  availableMonths: Array<{
    monthKey: string;
    monthLabel: string;
    shortMonthLabel: string;
    count: number;
  }>;
  visibleMonthGroups: HistoryDeliveryMonthGroup[];
}

interface HistoryDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  monthKey: string;
  dayKey: string;
  dayNumberLabel: string;
  weekdayShortLabel: string;
  monthLabel: string;
  shortMonthLabel: string;
  shortDateLabel: string;
  timeLabel: string;
}

const HISTORY_WEEKDAY_FULL = [
  'Chủ nhật',
  'Thứ 2',
  'Thứ 3',
  'Thứ 4',
  'Thứ 5',
  'Thứ 6',
  'Thứ 7',
];

const HISTORY_WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function getHistoryDateParts(ms: number, tzOffsetMinutes?: number): HistoryDateParts {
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
  const dayNumberLabel = pad2(day);
  const dayKey = `${monthKey}-${dayNumberLabel}`;
  const mm = pad2(month);

  return {
    year,
    month,
    day,
    weekday,
    monthKey,
    dayKey,
    dayNumberLabel,
    weekdayShortLabel: HISTORY_WEEKDAY_SHORT[weekday] || '--',
    monthLabel: `Tháng ${mm} / ${year}`,
    shortMonthLabel: `T${mm}/${year}`,
    shortDateLabel: `${dayNumberLabel}/${mm}/${year}`,
    timeLabel: `${pad2(hours)}:${pad2(minutes)}`,
  };
}

function dayDiffUtc(todayParts: HistoryDateParts, targetParts: HistoryDateParts): number {
  const todayUtc = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
  const targetUtc = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day);
  return Math.round((todayUtc - targetUtc) / 86_400_000);
}

function compareGroupKeyDesc(a: string, b: string): number {
  if (a === 'unknown' && b === 'unknown') return 0;
  if (a === 'unknown') return 1;
  if (b === 'unknown') return -1;
  return b.localeCompare(a);
}

export function groupDeliveryHistoryByMonthAndDay(
  jobs: JobResponse[],
  options?: {
    nowMs?: number;
    tzOffsetMinutes?: number;
    selectedMonthKey?: string | null;
  }
): GroupedDeliveryHistoryResult {
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const tzOffsetMinutes = options?.tzOffsetMinutes;
  const todayParts = getHistoryDateParts(nowMs, tzOffsetMinutes);

  const monthBuckets = new Map<
    string,
    {
      monthKey: string;
      monthLabel: string;
      shortMonthLabel: string;
      dayBuckets: Map<string, HistoryDeliveryDayGroup>;
    }
  >();

  for (const job of jobs) {
    if (!job?.jobId) continue;
    const timestampIso = job.endedAt || job.startedAt || job.queuedAt || null;
    const ms = parseTimestampMs(timestampIso);
    const parts = Number.isFinite(ms) ? getHistoryDateParts(ms, tzOffsetMinutes) : null;

    let monthKey = 'unknown';
    let monthLabel = 'Chưa rõ thời gian';
    let shortMonthLabel = 'Khác';
    let dateKey = 'unknown';
    let dayNumberLabel = '--';
    let weekdayShortLabel = '--';
    let title = 'Chưa rõ ngày';
    let subtitle = 'Chưa có mốc giờ từ máy chủ';
    let shortDateLabel = '--';
    let isToday = false;
    let isYesterday = false;
    let timeLabel = '';

    if (parts) {
      monthKey = parts.monthKey;
      monthLabel = parts.monthLabel;
      shortMonthLabel = parts.shortMonthLabel;
      dateKey = parts.dayKey;
      dayNumberLabel = parts.dayNumberLabel;
      weekdayShortLabel = parts.weekdayShortLabel;
      shortDateLabel = parts.shortDateLabel;
      timeLabel = parts.timeLabel;

      const weekdayFull = HISTORY_WEEKDAY_FULL[parts.weekday] || 'Ngày';
      const diffDays = dayDiffUtc(todayParts, parts);
      if (diffDays === 0) {
        isToday = true;
        title = 'Hôm nay';
        subtitle = `${weekdayFull} · ${shortDateLabel}`;
      } else if (diffDays === 1) {
        isYesterday = true;
        title = 'Hôm qua';
        subtitle = `${weekdayFull} · ${shortDateLabel}`;
      } else {
        title = `${weekdayFull}, ${shortDateLabel}`;
        subtitle = diffDays > 1 ? `${diffDays} ngày trước` : shortDateLabel;
      }
    }

    let monthBucket = monthBuckets.get(monthKey);
    if (!monthBucket) {
      monthBucket = {
        monthKey,
        monthLabel,
        shortMonthLabel,
        dayBuckets: new Map<string, HistoryDeliveryDayGroup>(),
      };
      monthBuckets.set(monthKey, monthBucket);
    }

    let dayGroup = monthBucket.dayBuckets.get(dateKey);
    if (!dayGroup) {
      dayGroup = {
        dateKey,
        monthKey,
        dayNumberLabel,
        weekdayShortLabel,
        title,
        subtitle,
        shortDateLabel,
        isToday,
        isYesterday,
        totalCount: 0,
        succeededCount: 0,
        cancelledOrFailedCount: 0,
        attentionCount: 0,
        entries: [],
      };
      monthBucket.dayBuckets.set(dateKey, dayGroup);
    }

    dayGroup.entries.push({ job, timestampIso, timeLabel });
    dayGroup.totalCount += 1;
    if (job.status === 'SUCCEEDED') {
      dayGroup.succeededCount += 1;
    } else if (job.status === 'RECOVERY_REQUIRED') {
      dayGroup.attentionCount += 1;
    } else if (job.status === 'CANCELLED' || job.status === 'FAILED') {
      dayGroup.cancelledOrFailedCount += 1;
    }
  }

  const monthGroups: HistoryDeliveryMonthGroup[] = Array.from(monthBuckets.values())
    .sort((a, b) => compareGroupKeyDesc(a.monthKey, b.monthKey))
    .map((m) => {
      const days = Array.from(m.dayBuckets.values())
        .sort((a, b) => compareGroupKeyDesc(a.dateKey, b.dateKey))
        .map((day) => ({
          ...day,
          entries: [...day.entries].sort((a, b) => compareHistoryDesc(a.job, b.job)),
        }));

      let totalCount = 0;
      let succeededCount = 0;
      let cancelledOrFailedCount = 0;
      let attentionCount = 0;
      for (const d of days) {
        totalCount += d.totalCount;
        succeededCount += d.succeededCount;
        cancelledOrFailedCount += d.cancelledOrFailedCount;
        attentionCount += d.attentionCount;
      }

      return {
        monthKey: m.monthKey,
        monthLabel: m.monthLabel,
        shortMonthLabel: m.shortMonthLabel,
        dayCount: days.length,
        totalCount,
        succeededCount,
        cancelledOrFailedCount,
        attentionCount,
        days,
      };
    });

  const availableMonths = monthGroups.map((m) => ({
    monthKey: m.monthKey,
    monthLabel: m.monthLabel,
    shortMonthLabel: m.shortMonthLabel,
    count: m.totalCount,
  }));

  const selectedKey = options?.selectedMonthKey;
  const matchedMonth =
    selectedKey && selectedKey !== 'ALL'
      ? monthGroups.find((m) => m.monthKey === selectedKey)
      : undefined;
  const visibleMonthGroups = matchedMonth ? [matchedMonth] : monthGroups;

  return {
    monthGroups,
    availableMonths,
    visibleMonthGroups,
  };
}
