export interface InterpolablePose {
  robotId?: string;
  mapId?: string | null;
  xM: number;
  yM: number;
  yawRad: number;
  fresh?: boolean;
  capturedAt?: string;
  receivedAt?: string;
  localizationConfidence?: number;
  navigationSessionId?: string | null;
  initializationRevision?: number | null;
  poseEpoch?: number;
}

export interface RenderedPoseState {
  xM: number;
  yM: number;
  yawRad: number;
  mapId?: string;
}

export interface PlanCoordPoint {
  xM: number;
  yM: number;
}

export interface SplitPlannedPathResult {
  traversed: PlanCoordPoint[];
  remaining: PlanCoordPoint[];
  destination: PlanCoordPoint | null;
}

export function parseFiniteCoord(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'string' && value.trim().length === 0) {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function parseFiniteYaw(value: unknown, fallback = 0): number {
  const parsed = parseFiniteCoord(value);
  return parsed === null ? fallback : parsed;
}

export function normalizeAngleRad(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  let wrapped = (angleRad + Math.PI) % (2 * Math.PI);
  if (wrapped < 0) {
    wrapped += 2 * Math.PI;
  }
  const normalized = wrapped - Math.PI;
  return normalized === -Math.PI ? Math.PI : normalized;
}

export function shortestAngleDeltaRad(fromRad: number, toRad: number): number {
  const from = normalizeAngleRad(fromRad);
  const to = normalizeAngleRad(toRad);
  let delta = to - from;
  if (delta > Math.PI) {
    delta -= 2 * Math.PI;
  } else if (delta < -Math.PI) {
    delta += 2 * Math.PI;
  }
  return delta;
}

export function interpolateAngleRad(fromRad: number, toRad: number, t: number): number {
  const clampedT = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 1));
  const delta = shortestAngleDeltaRad(fromRad, toRad);
  return normalizeAngleRad(fromRad + delta * clampedT);
}

const MIN_INTERPOLATION_MS = 120;
const MAX_INTERPOLATION_MS = 650;
const DEFAULT_INTERPOLATION_MS = 240;
const MAX_SAMPLE_GAP_FOR_INTERP_MS = 3_500;
const RELOCALIZATION_JUMP_THRESHOLD_M = 1.8;
const POSITION_EPSILON_M = 0.0005;
const ANGLE_EPSILON_RAD = 0.001;
const MAX_PATH_SNAP_DISTANCE_M = 1.25;

function normalizeId(val?: string | null): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Nội suy hiển thị 60 FPS thuần phía client cho vị trí & góc quay robot trên bản đồ.
 * Không thay đổi dữ liệu pose gốc dùng cho nghiệp vụ; tự snap ngay khi đổi map/phiên hoặc relocalization.
 */
export class PoseInterpolator {
  private fromPose: { xM: number; yM: number; yawRad: number } | null = null;
  private toPose: { xM: number; yM: number; yawRad: number } | null = null;
  private mapId: string | null = null;
  private rawMapId: string | undefined = undefined;
  private navigationSessionId: string | null = null;
  private initializationRevision: number | null = null;
  private poseEpoch: number | null = null;
  private wasLive = false;

  private startTimeMs = 0;
  private durationMs = 0;
  private lastSampleAtMs = 0;
  private _resetCount = 0;

  public get resetCount(): number {
    return this._resetCount;
  }

  public reset(): void {
    this.fromPose = null;
    this.toPose = null;
    this.mapId = null;
    this.rawMapId = undefined;
    this.navigationSessionId = null;
    this.initializationRevision = null;
    this.poseEpoch = null;
    this.wasLive = false;
    this.startTimeMs = 0;
    this.durationMs = 0;
    this.lastSampleAtMs = 0;
  }

  public pushSample(
    pose: InterpolablePose | null | undefined,
    options: {
      isPoseLive: boolean;
      nowMs?: number;
      poseEpoch?: number;
      navigationSessionId?: string | null;
      initializationRevision?: number | null;
    }
  ): RenderedPoseState | null {
    const nowMs = options.nowMs ?? Date.now();
    if (!pose) {
      if (this.toPose !== null) {
        this._resetCount += 1;
      }
      this.reset();
      return null;
    }

    const xM = parseFiniteCoord(pose.xM);
    const yM = parseFiniteCoord(pose.yM);
    if (xM === null || yM === null) {
      if (this.toPose !== null) {
        this._resetCount += 1;
      }
      this.reset();
      return null;
    }

    const yawRad = normalizeAngleRad(parseFiniteYaw(pose.yawRad, 0));
    const nextMapId = normalizeId(pose.mapId);
    const nextRawMapId =
      typeof pose.mapId === 'string' && pose.mapId.trim() ? pose.mapId.trim() : undefined;
    const nextNavSessionId = normalizeId(options.navigationSessionId ?? pose.navigationSessionId);
    const nextInitRev = options.initializationRevision ?? pose.initializationRevision ?? null;
    const nextEpoch = options.poseEpoch ?? pose.poseEpoch ?? null;

    if (!options.isPoseLive) {
      this.fromPose = { xM, yM, yawRad };
      this.toPose = { xM, yM, yawRad };
      this.mapId = nextMapId;
      this.rawMapId = nextRawMapId;
      this.navigationSessionId = nextNavSessionId;
      this.initializationRevision = nextInitRev;
      this.poseEpoch = nextEpoch;
      this.wasLive = false;
      this.startTimeMs = nowMs;
      this.durationMs = 0;
      this.lastSampleAtMs = nowMs;
      return { xM, yM, yawRad, mapId: nextRawMapId };
    }

    const currentVisual = this.sampleAt(nowMs);
    const mapChanged = this.mapId !== null && nextMapId !== null && this.mapId !== nextMapId;
    const sessionChanged =
      this.navigationSessionId !== null &&
      nextNavSessionId !== null &&
      this.navigationSessionId !== nextNavSessionId;
    const revisionChanged =
      this.initializationRevision !== null &&
      nextInitRev !== null &&
      this.initializationRevision !== nextInitRev;
    const epochChanged =
      this.poseEpoch !== null && nextEpoch !== null && this.poseEpoch !== nextEpoch;
    const gapMs = this.lastSampleAtMs > 0 ? Math.max(0, nowMs - this.lastSampleAtMs) : 0;
    const tooOldGap = this.lastSampleAtMs > 0 && gapMs > MAX_SAMPLE_GAP_FOR_INTERP_MS;
    const distFromCurrent = currentVisual
      ? Math.hypot(xM - currentVisual.xM, yM - currentVisual.yM)
      : 0;
    const relocalizedJump = distFromCurrent > RELOCALIZATION_JUMP_THRESHOLD_M;

    const mustSnap =
      !this.toPose ||
      !this.wasLive ||
      !currentVisual ||
      mapChanged ||
      sessionChanged ||
      revisionChanged ||
      epochChanged ||
      tooOldGap ||
      relocalizedJump;

    this.mapId = nextMapId ?? this.mapId;
    if (nextRawMapId !== undefined) this.rawMapId = nextRawMapId;
    if (nextNavSessionId !== null) this.navigationSessionId = nextNavSessionId;
    if (nextInitRev !== null) this.initializationRevision = nextInitRev;
    if (nextEpoch !== null) this.poseEpoch = nextEpoch;
    this.wasLive = true;

    if (mustSnap) {
      if (
        this.toPose !== null ||
        mapChanged ||
        sessionChanged ||
        revisionChanged ||
        epochChanged ||
        relocalizedJump
      ) {
        this._resetCount += 1;
      }
      this.fromPose = { xM, yM, yawRad };
      this.toPose = { xM, yM, yawRad };
      this.startTimeMs = nowMs;
      this.durationMs = 0;
      this.lastSampleAtMs = nowMs;
      return { xM, yM, yawRad, mapId: nextRawMapId };
    }

    const moved = Math.hypot(xM - currentVisual.xM, yM - currentVisual.yM) >= POSITION_EPSILON_M;
    const rotated =
      Math.abs(shortestAngleDeltaRad(currentVisual.yawRad, yawRad)) >= ANGLE_EPSILON_RAD;

    if (!moved && !rotated) {
      this.fromPose = { xM, yM, yawRad };
      this.toPose = { xM, yM, yawRad };
      this.startTimeMs = nowMs;
      this.durationMs = 0;
      this.lastSampleAtMs = nowMs;
      return { xM, yM, yawRad, mapId: nextRawMapId };
    }

    const adaptiveDuration =
      gapMs > 0
        ? Math.max(MIN_INTERPOLATION_MS, Math.min(MAX_INTERPOLATION_MS, gapMs * 1.1))
        : DEFAULT_INTERPOLATION_MS;

    this.fromPose = {
      xM: currentVisual.xM,
      yM: currentVisual.yM,
      yawRad: currentVisual.yawRad,
    };
    this.toPose = { xM, yM, yawRad };
    this.startTimeMs = nowMs;
    this.durationMs = adaptiveDuration;
    this.lastSampleAtMs = nowMs;

    return {
      xM: this.fromPose.xM,
      yM: this.fromPose.yM,
      yawRad: this.fromPose.yawRad,
      mapId: nextRawMapId,
    };
  }

  public isAnimating(nowMs = Date.now()): boolean {
    if (!this.wasLive || !this.fromPose || !this.toPose || this.durationMs <= 0) {
      return false;
    }
    return nowMs < this.startTimeMs + this.durationMs;
  }

  public sampleAt(nowMs = Date.now()): RenderedPoseState | null {
    if (!this.toPose) return null;
    if (!this.wasLive || !this.fromPose || this.durationMs <= 0) {
      return {
        xM: this.toPose.xM,
        yM: this.toPose.yM,
        yawRad: this.toPose.yawRad,
        mapId: this.rawMapId,
      };
    }
    const elapsed = nowMs - this.startTimeMs;
    if (elapsed >= this.durationMs) {
      return {
        xM: this.toPose.xM,
        yM: this.toPose.yM,
        yawRad: this.toPose.yawRad,
        mapId: this.rawMapId,
      };
    }
    const t = Math.max(0, Math.min(1, elapsed / this.durationMs));
    return {
      xM: this.fromPose.xM + (this.toPose.xM - this.fromPose.xM) * t,
      yM: this.fromPose.yM + (this.toPose.yM - this.fromPose.yM) * t,
      yawRad: interpolateAngleRad(this.fromPose.yawRad, this.toPose.yawRad, t),
      mapId: this.rawMapId,
    };
  }
}

/**
 * Tách tuyến đường Nav2 (`plannedPath`) ngay phía client thành:
 * - `traversed`: đoạn robot đã đi qua (vẽ mờ nhẹ)
 * - `remaining`: đoạn còn lại từ vị trí robot đang trượt 60 FPS tới đích (vẽ sáng nổi bật)
 * Không tốn thêm request API nào lên server.
 */
export function splitPlannedPathByProgress(
  points: PlanCoordPoint[] | null | undefined,
  robotPose: { xM: number; yM: number } | null | undefined
): SplitPlannedPathResult {
  if (!Array.isArray(points) || points.length < 2) {
    return { traversed: [], remaining: [], destination: null };
  }

  const destination = points[points.length - 1];
  const rx = robotPose ? parseFiniteCoord(robotPose.xM) : null;
  const ry = robotPose ? parseFiniteCoord(robotPose.yM) : null;
  if (rx === null || ry === null) {
    return { traversed: [], remaining: points, destination };
  }

  let bestDistSq = Infinity;
  let bestSegIdx = 0;
  let bestProj: PlanCoordPoint = points[0];

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.xM - a.xM;
    const dy = b.yM - a.yM;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-9) {
      t = Math.max(0, Math.min(1, ((rx - a.xM) * dx + (ry - a.yM) * dy) / lenSq));
    }
    const px = a.xM + dx * t;
    const py = a.yM + dy * t;
    const distSq = (rx - px) * (rx - px) + (ry - py) * (ry - py);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestSegIdx = i;
      bestProj = { xM: px, yM: py };
    }
  }

  if (Math.sqrt(bestDistSq) > MAX_PATH_SNAP_DISTANCE_M) {
    return { traversed: [], remaining: points, destination };
  }

  const traversed: PlanCoordPoint[] = [];
  for (let i = 0; i <= bestSegIdx; i++) {
    traversed.push(points[i]);
  }
  const lastTrav = traversed[traversed.length - 1];
  if (!lastTrav || Math.hypot(lastTrav.xM - bestProj.xM, lastTrav.yM - bestProj.yM) > 1e-4) {
    traversed.push(bestProj);
  }

  const remaining: PlanCoordPoint[] = [bestProj];
  for (let i = bestSegIdx + 1; i < points.length; i++) {
    const pt = points[i];
    const prev = remaining[remaining.length - 1];
    if (Math.hypot(pt.xM - prev.xM, pt.yM - prev.yM) > 1e-4) {
      remaining.push(pt);
    }
  }

  return {
    traversed: traversed.length >= 2 ? traversed : [],
    remaining: remaining.length >= 2 ? remaining : [],
    destination,
  };
}
