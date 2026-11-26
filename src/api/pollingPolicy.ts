export type AppLifecycleState = 'active' | 'background' | 'inactive' | string;

export interface MapPollingInput {
  isFocused: boolean;
  isMonitorOpen: boolean;
  appState: AppLifecycleState;
  robotStatus?: string | null;
  hasActiveJob: boolean;
  sseConnected?: boolean;
}

export interface MapPollingPlan {
  active: boolean;
  intervalMs: number;
}

export const MAP_BUSY_POLL_MS = 3000;
export const MAP_IDLE_POLL_MS = 6000;
export const BATTERY_REFRESH_INTERVAL_MS = 15000;
export const BATTERY_SSE_REFRESH_INTERVAL_MS = 45000;
export const LOCATION_HISTORY_FALLBACK_COOLDOWN_MS = 15000;

export const ALERT_FOCUSED_POLL_MS = 5000;
export const ALERT_BACKGROUND_POLL_MS = 6000;
export const ALERT_FOCUSED_PAGE_SIZE = 30;
export const ALERT_BACKGROUND_PAGE_SIZE = 20;

export const MISSION_FAST_POLL_MS = 1500;
export const MISSION_NORMAL_POLL_MS = 3500;
export const MISSION_NOTIFICATION_POLL_MS = 8000;
export const QR_JOB_POLL_MS = 1500;
export const QR_WAITING_POLL_MS = 4000;
export const MQTT_PREVIEW_POLL_MS = 2500;

/**
 * Quyết định chu kỳ poll cho MapScreen:
 * - Tạm dừng hoàn toàn khi app xuống nền, người dùng chuyển tab khác (trừ khi modal Giám sát đang mở),
 *   hoặc luồng SSE realtime (`GET /api/v1/robots/{id}/stream`) đang kết nối ổn định.
 * - Khi SSE tạm ngắt và đang mở Map: tự động dự phòng bằng HTTP poll 3s lúc di chuyển / 6s lúc đứng yên.
 */
export function getMapPollingPlan(input: MapPollingInput): MapPollingPlan {
  const isForeground = input.appState === 'active';
  if (!isForeground || (!input.isFocused && !input.isMonitorOpen) || input.sseConnected) {
    return { active: false, intervalMs: 0 };
  }
  const isMovingOrMonitored =
    input.isMonitorOpen ||
    input.hasActiveJob ||
    input.robotStatus === 'BUSY' ||
    input.robotStatus === 'STARTING';
  return {
    active: true,
    intervalMs: isMovingOrMonitored ? MAP_BUSY_POLL_MS : MAP_IDLE_POLL_MS,
  };
}

/** Chỉ gọi lại `/robots/{id}/battery` theo ngưỡng làm mới (mặc định 15s khi poll HTTP, 45s khi chạy SSE). */
export function shouldFetchBatteryTelemetry(
  lastFetchedAt: number | null | undefined,
  nowMs: number,
  forceRefresh = false,
  intervalMs = BATTERY_REFRESH_INTERVAL_MS
): boolean {
  if (forceRefresh || typeof lastFetchedAt !== 'number' || !Number.isFinite(lastFetchedAt)) {
    return true;
  }
  return nowMs - lastFetchedAt >= intervalMs;
}

/** Nếu `snapshot` trả về 200 OK nhưng chưa có pose, tránh lặp `/location-history` mỗi 3s. */
export function shouldFetchLocationHistoryFallback(
  snapshotSucceeded: boolean,
  lastFallbackAt: number | null | undefined,
  nowMs: number
): boolean {
  if (!snapshotSucceeded) return true;
  if (typeof lastFallbackAt !== 'number' || !Number.isFinite(lastFallbackAt)) {
    return true;
  }
  return nowMs - lastFallbackAt >= LOCATION_HISTORY_FALLBACK_COOLDOWN_MS;
}

export interface AlertPollingPlan {
  mode: 'PAUSED' | 'FOCUSED_LIST' | 'BACKGROUND_WATCHDOG';
  intervalMs: number;
  pageSize: number;
}

/**
 * Khi đang mở tab Cảnh báo: tải trang mới nhất (30 bản ghi) mỗi 5s.
 * Khi ở tab khác: chuyển sang watchdog siêu nhẹ (chỉ cảnh báo `OPEN` + `media-sessions` mỗi 6s) để bắt SOS tức thì mà không kéo lại lịch sử cũ.
 */
export function getAlertPollingPlan(input: {
  isFocused: boolean;
  appState: AppLifecycleState;
}): AlertPollingPlan {
  if (input.appState !== 'active') {
    return { mode: 'PAUSED', intervalMs: 0, pageSize: 0 };
  }
  if (input.isFocused) {
    return {
      mode: 'FOCUSED_LIST',
      intervalMs: ALERT_FOCUSED_POLL_MS,
      pageSize: ALERT_FOCUSED_PAGE_SIZE,
    };
  }
  return {
    mode: 'BACKGROUND_WATCHDOG',
    intervalMs: ALERT_BACKGROUND_POLL_MS,
    pageSize: ALERT_BACKGROUND_PAGE_SIZE,
  };
}

export interface MissionPollingPlan {
  active: boolean;
  intervalMs: number;
}

const FAST_HANDOFF_STEPS = new Set([
  'UNLOCK_SENDER',
  'UNLOCK_RECEIVER',
  'LOCK_SENDER',
  'LOCK_RECEIVER',
]);

/**
 * Điều phối poll cho MissionScreen:
 * - Tạm dừng khi app nền, không ở tab Nhiệm vụ, đơn không chạy, hoặc đang mở QRScannerModal (modal tự poll 1.5s tránh bắn trùng).
 * - Nhanh 1.5s lúc vừa quét QR / đang mở-khóa Servo; 3.5s ở các bước còn lại.
 */
export function getMissionPollingPlan(input: {
  isFocused: boolean;
  appState: AppLifecycleState;
  jobStatus?: string | null;
  stepCode?: string | null;
  isQrModalOpen: boolean;
  hasRecentQrVerified: boolean;
  hasPendingResponseButton: boolean;
}): MissionPollingPlan {
  if (
    input.appState !== 'active' ||
    !input.isFocused ||
    input.isQrModalOpen ||
    !input.jobStatus ||
    !['QUEUED', 'ACCEPTED', 'RUNNING', 'SUSPENDING', 'SUSPENDED'].includes(input.jobStatus)
  ) {
    return { active: false, intervalMs: 0 };
  }

  const waitingForHardware =
    (input.stepCode ? FAST_HANDOFF_STEPS.has(input.stepCode) : false) ||
    (input.hasRecentQrVerified && !input.hasPendingResponseButton);

  return {
    active: true,
    intervalMs: waitingForHardware ? MISSION_FAST_POLL_MS : MISSION_NORMAL_POLL_MS,
  };
}

export const MISSION_QUEUE_LIST_POLL_MS = 4000;

export function getMissionTrackingListPollingPlan(input: {
  isFocused: boolean;
  appState: AppLifecycleState;
  isModalOpen?: boolean;
  hasActiveOrQueuedItems: boolean;
}): MissionPollingPlan {
  if (
    input.appState !== 'active' ||
    !input.isFocused ||
    Boolean(input.isModalOpen) ||
    !input.hasActiveOrQueuedItems
  ) {
    return { active: false, intervalMs: 0 };
  }

  return {
    active: true,
    intervalMs: MISSION_QUEUE_LIST_POLL_MS,
  };
}

export interface DeliveryNotificationPollingInput {
  isAuthenticated?: boolean;
  appState: AppLifecycleState;
  isFocused?: boolean;
}

/**
 * Chu kỳ kiểm tra thông báo đơn giao hàng (DELIVERY_CREATED) ở cấp toàn app sau đăng nhập:
 * - Chạy khi đã đăng nhập và app đang ở foreground (`active`) bất kể người dùng đang xem Bản đồ hay tab nào.
 * - Tạm dừng khi app xuống nền hoặc chưa đăng nhập / đã đăng xuất.
 */
export function getDeliveryNotificationPollingPlan(
  input: DeliveryNotificationPollingInput
): MissionPollingPlan {
  if (input.isAuthenticated === false || input.appState !== 'active') {
    return { active: false, intervalMs: 0 };
  }
  return {
    active: true,
    intervalMs: MISSION_NOTIFICATION_POLL_MS,
  };
}
