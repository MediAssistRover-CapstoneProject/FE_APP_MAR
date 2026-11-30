/**
 * swipeDismissHelper.ts
 * Bộ quy tắc vật lý & ngưỡng nhận diện cử chỉ kéo xuống để đóng Bottom Sheet / Overlay Modal:
 * - Chặn kéo vượt ngược lên trên bằng hệ số đàn hồi nhẹ (rubberBandFactor).
 * - Nhận diện kéo đóng trên vùng tay nắm/tiêu đề HOẶC kéo xuống khi ScrollView đang ở đỉnh (offsetY <= 2).
 * - Quyết định đóng dựa trên quãng đường kéo (dy) hoặc vận tốc vuốt nhanh (vy).
 */

export const SWIPE_DISMISS_DEFAULTS = {
  distanceThresholdPx: 82,
  velocityThreshold: 0.7,
  minVelocityDistancePx: 18,
  rubberBandFactor: 0.12,
  headerActivationDyPx: 5,
  bodyTopActivationDyPx: 9,
  topScrollTolerancePx: 2,
} as const;

export function clampSheetDragTranslateY(
  dy: number,
  rubberBandFactor = SWIPE_DISMISS_DEFAULTS.rubberBandFactor
): number {
  if (!Number.isFinite(dy)) return 0;
  if (dy >= 0) return dy;
  return dy * Math.max(0, Math.min(0.35, rubberBandFactor));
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
    Math.abs(dy) > Math.abs(dx) * 1.1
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
    dy > Math.abs(dx) * 1.25
  );
}

export function shouldDismissSheetOnRelease(params: {
  dy: number;
  vy: number;
  enabled?: boolean;
  distanceThresholdPx?: number;
  velocityThreshold?: number;
  minVelocityDistancePx?: number;
}): boolean {
  const {
    dy,
    vy,
    enabled = true,
    distanceThresholdPx = SWIPE_DISMISS_DEFAULTS.distanceThresholdPx,
    velocityThreshold = SWIPE_DISMISS_DEFAULTS.velocityThreshold,
    minVelocityDistancePx = SWIPE_DISMISS_DEFAULTS.minVelocityDistancePx,
  } = params;

  if (!enabled) return false;
  if (!Number.isFinite(dy) || dy <= 0) return false;
  if (dy >= distanceThresholdPx) return true;
  if (Number.isFinite(vy) && vy >= velocityThreshold && dy >= minVelocityDistancePx) {
    return true;
  }
  return false;
}
