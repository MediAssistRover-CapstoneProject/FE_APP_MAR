/**
 * swipeDismissHelper.ts
 * Bộ quy tắc vật lý, dự phóng quán tính (momentum projection) & đàn hồi cho Bottom Sheet:
 * - Khử giật (zero-jump) tại thời điểm chuyển giao cử chỉ bằng cách trừ độ trễ kích hoạt ban đầu (activationOffsetDy).
 * - Nhận diện đóng tự nhiên theo cả quãng đường kéo, dự phóng quán tính (dy + vy * 160ms) và cử chỉ hất tay nhẹ (vy >= 0.38 px/ms).
 * - Hủy đóng thông minh và bật đàn hồi ngược lại nếu người dùng đổi ý đẩy ngược lên trên (vy <= -0.25 px/ms).
 */

export const SWIPE_DISMISS_DEFAULTS = {
  minDistanceThresholdPx: 56,
  maxDistanceThresholdPx: 108,
  sheetHeightThresholdRatio: 0.2,
  defaultDistanceThresholdPx: 82,
  velocityThreshold: 0.38,
  cancelUpwardVelocityThreshold: -0.25,
  minVelocityDistancePx: 14,
  momentumProjectionMs: 160,
  rubberBandFactor: 0.15,
  headerActivationDyPx: 4,
  bodyTopActivationDyPx: 6,
  topScrollTolerancePx: 3,
} as const;

/**
 * Tính ngưỡng quãng đường đóng thích ứng theo chiều cao thực tế của từng Sheet (20% chiều cao, kẹp trong [56px, 108px]).
 */
export function computeAdaptiveDismissThreshold(sheetHeightPx?: number | null): number {
  if (typeof sheetHeightPx !== 'number' || !Number.isFinite(sheetHeightPx) || sheetHeightPx <= 0) {
    return SWIPE_DISMISS_DEFAULTS.defaultDistanceThresholdPx;
  }
  const adaptive = Math.round(sheetHeightPx * SWIPE_DISMISS_DEFAULTS.sheetHeightThresholdRatio);
  return Math.max(
    SWIPE_DISMISS_DEFAULTS.minDistanceThresholdPx,
    Math.min(SWIPE_DISMISS_DEFAULTS.maxDistanceThresholdPx, adaptive)
  );
}

/**
 * Tính vị trí dịch chuyển mượt không bị giật khung hình đầu tiên (khử bước nhảy ngưỡng kích hoạt)
 * và giảm chấn đàn hồi mượt kiểu iOS khi kéo vượt lên phía trên.
 */
export function clampSheetDragTranslateY(
  rawDy: number,
  rubberBandFactor = SWIPE_DISMISS_DEFAULTS.rubberBandFactor,
  baseTranslateY = 0
): number {
  const safeDy = Number.isFinite(rawDy) ? rawDy : 0;
  const safeBase = Number.isFinite(baseTranslateY) ? baseTranslateY : 0;
  const combined = safeBase + safeDy;
  if (combined >= 0) return combined;
  const k = Math.max(0, Math.min(0.35, rubberBandFactor));
  // Hàm giảm chấn tiệm cận mượt khi kéo ngược lên trên
  return -Math.log1p(Math.abs(combined) * k * 0.25) * 18;
}

export function shouldClaimHeaderSwipeDown(
  dx: number,
  dy: number,
  enabled = true
): boolean {
  if (!enabled) return false;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  return (
    Math.abs(dy) >= SWIPE_DISMISS_DEFAULTS.headerActivationDyPx &&
    Math.abs(dy) > Math.abs(dx) * 1.05
  );
}

export function shouldClaimBodyPullDownAtTop(params: {
  dx: number;
  dy: number;
  scrollOffsetY: number;
  enabled?: boolean;
}): boolean {
  const { dx, dy, scrollOffsetY, enabled = true } = params;
  if (!enabled) return false;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const safeScrollY = Number.isFinite(scrollOffsetY) ? scrollOffsetY : 0;
  if (safeScrollY > SWIPE_DISMISS_DEFAULTS.topScrollTolerancePx) {
    return false;
  }
  return (
    dy >= SWIPE_DISMISS_DEFAULTS.bodyTopActivationDyPx &&
    dy > Math.abs(dx) * 1.15
  );
}

/**
 * Quyết định đóng hay bật đàn hồi trở lại khi người dùng thả ngón tay:
 * 1. Nếu người dùng đổi ý hất ngược lên (vy <= -0.25) -> LUÔN bật đàn hồi mở lại.
 * 2. Nếu hất nhẹ xuống (vy >= 0.38 px/ms và dy >= 14px) -> Đóng mượt ngay.
 * 3. Nếu vị trí dự phóng quán tính (dy + vy * 160ms) hoặc dy vượt ngưỡng thích ứng -> Đóng mượt.
 * 4. Còn lại -> Bật đàn hồi (spring) quay về vị trí mở.
 */
export function shouldDismissSheetOnRelease(params: {
  dy: number;
  vy: number;
  enabled?: boolean;
  sheetHeightPx?: number | null;
  distanceThresholdPx?: number;
  velocityThreshold?: number;
  minVelocityDistancePx?: number;
}): boolean {
  const {
    dy,
    vy,
    enabled = true,
    sheetHeightPx,
    distanceThresholdPx,
    velocityThreshold = SWIPE_DISMISS_DEFAULTS.velocityThreshold,
    minVelocityDistancePx = SWIPE_DISMISS_DEFAULTS.minVelocityDistancePx,
  } = params;

  if (!enabled) return false;
  if (!Number.isFinite(dy) || dy <= 0) return false;

  const safeVy = Number.isFinite(vy) ? vy : 0;

  // Người dùng chủ động đẩy ngược lên trên để giữ lại bảng -> bật đàn hồi mở lại
  if (safeVy <= SWIPE_DISMISS_DEFAULTS.cancelUpwardVelocityThreshold) {
    return false;
  }

  const effectiveThreshold =
    typeof distanceThresholdPx === 'number' && Number.isFinite(distanceThresholdPx)
      ? distanceThresholdPx
      : computeAdaptiveDismissThreshold(sheetHeightPx);

  if (dy >= effectiveThreshold) return true;

  if (safeVy >= velocityThreshold && dy >= minVelocityDistancePx) {
    return true;
  }

  const projectedY = dy + Math.max(0, safeVy) * SWIPE_DISMISS_DEFAULTS.momentumProjectionMs;
  if (dy >= minVelocityDistancePx && projectedY >= effectiveThreshold) {
    return true;
  }

  return false;
}

/**
 * Tính thời lượng trượt thoát xuống đáy khớp với vận tốc ngón tay lúc nhả ra (115ms .. 220ms)
 * để chuyển động không bao giờ bị khựng hay chậm lại giữa chừng khi vuốt nhanh.
 */
export function computeDismissExitDurationMs(params: {
  currentTranslateY: number;
  targetExitY: number;
  vy: number;
  reduceMotion?: boolean;
}): number {
  const { currentTranslateY, targetExitY, vy, reduceMotion = false } = params;
  if (reduceMotion) return 110;
  const remaining = Math.max(0, targetExitY - Math.max(0, currentTranslateY));
  // vy có đơn vị px/ms; đảm bảo tốc độ thoát tối thiểu 1.85 px/ms để luôn dứt khoát
  const speedPxPerMs = Math.max(1.85, Number.isFinite(vy) ? vy * 1.15 : 1.85);
  const computed = Math.round(remaining / speedPxPerMs);
  return Math.max(115, Math.min(220, computed));
}
