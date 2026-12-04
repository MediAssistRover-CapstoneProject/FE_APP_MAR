import type { RobotPoseDto, RobotSnapshotResponse } from '../../api/modules/robot.api';
import { normalizeRobotPose } from './robotPose';
import { parseFiniteCoord, parseFiniteYaw } from './poseInterpolation';

export interface RobotPoseSsePayload {
  messageType?: string;
  robotId: string;
  transportSessionId?: string;
  producerSessionId?: string;
  navigationSessionId?: string;
  mapId: string;
  mapAssetHash?: string;
  initializationRevision?: number;
  sequenceNo?: number;
  capturedAt?: string;
  receivedAt?: string;
  pose: {
    xM: number;
    yM: number;
    yawRad: number;
  };
}

export type ParsedRobotRealtimeSseEvent =
  | { eventName: 'robot-pose'; data: RobotPoseSsePayload }
  | { eventName: 'robot-state'; data: RobotSnapshotResponse }
  | { eventName: string; data: unknown };

export interface OrderedRobotRealtimeUpdate {
  snapshot: RobotSnapshotResponse | null;
  pose: RobotPoseDto | null;
  isPoseLive: boolean;
  poseEpoch: number;
  navigationSessionId: string | null;
  initializationRevision: number | null;
  source: 'sse-pose' | 'sse-state' | 'http-snapshot';
}

function normalizeId(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function parseIsoMs(iso?: string | null): number | null {
  if (typeof iso !== 'string' || !iso.trim()) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function extractNavSessionId(snapshot?: RobotSnapshotResponse | null): string | null {
  if (!snapshot) return null;
  const nav = snapshot.navigationSession as Record<string, unknown> | null | undefined;
  const raw =
    nav?.navigationSessionId ??
    nav?.sessionId ??
    snapshot.navigationPlan?.sessionId ??
    null;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function extractInitRevision(snapshot?: RobotSnapshotResponse | null): number | null {
  if (!snapshot) return null;
  const nav = snapshot.navigationSession as Record<string, unknown> | null | undefined;
  return (
    parseFiniteCoord(nav?.initializationRevision) ??
    parseFiniteCoord(snapshot.navigationPlan?.initializationRevision) ??
    null
  );
}

/**
 * Tách từng khung sự kiện SSE (`text/event-stream`) từ `GET /api/v1/robots/{id}/stream`.
 * Hỗ trợ `event: robot-pose`, `event: robot-state`, nhiều dòng `data:`, comment keepalive và gói bị cắt nửa chừng.
 */
export function parseRobotRealtimeSseChunk(rawChunk: string): {
  events: ParsedRobotRealtimeSseEvent[];
  remainder: string;
} {
  const normalized = String(rawChunk || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: ParsedRobotRealtimeSseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) continue;
    const rawJson = dataLines.join('\n').trim();
    if (!rawJson) continue;

    try {
      const parsed = JSON.parse(rawJson);
      if (eventName === 'robot-pose') {
        events.push({ eventName: 'robot-pose', data: parsed as RobotPoseSsePayload });
      } else if (eventName === 'robot-state') {
        events.push({ eventName: 'robot-state', data: parsed as RobotSnapshotResponse });
      } else {
        events.push({ eventName, data: parsed });
      }
    } catch {
      // Bỏ qua frame JSON lỗi nhẹ để không làm ngắt luồng SSE
    }
  }

  return { events, remainder };
}

/**
 * Bộ sắp xếp & hợp nhất 3 nguồn vị trí (`sse-pose`, `sse-state`, `http-snapshot`) cho UI Staff:
 * - Không để `http-snapshot` cũ về muộn ghi đè `sse-pose`/`sse-state` mới hơn.
 * - Không để `sequenceNo` hoặc `capturedAt` bị giật lùi trong cùng phiên điều hướng.
 * - Tăng `poseEpoch` khi đổi map / phiên Nav2 để bộ nội suy snap ngay thay vì trượt sai.
 */
export class RobotPoseOrderingGuard {
  private readonly expectedRobotId: string | null;
  private current: OrderedRobotRealtimeUpdate | null = null;
  private poseEpoch = 0;

  private lastNavSessionId: string | null = null;
  private lastInitRev: number | null = null;
  private lastSeqNo: number | null = null;
  private lastMapId: string | null = null;
  private lastPoseCapturedAtMs: number | null = null;
  private lastSsePose: RobotPoseDto | null = null;
  private lastSsePoseAtMs = 0;
  private lastSseStateAtMs = 0;

  constructor(expectedRobotId?: string | null) {
    this.expectedRobotId = normalizeId(expectedRobotId);
  }

  public getState(): OrderedRobotRealtimeUpdate | null {
    return this.current;
  }

  public applySsePose(
    payload: RobotPoseSsePayload | null | undefined,
    nowMs = Date.now()
  ): { accepted: boolean; update: OrderedRobotRealtimeUpdate | null; reason?: string } {
    if (!payload || typeof payload !== 'object') {
      return { accepted: false, update: this.current, reason: 'invalid_payload' };
    }

    const robotIdNorm = normalizeId(payload.robotId);
    if (this.expectedRobotId && robotIdNorm && robotIdNorm !== this.expectedRobotId) {
      return { accepted: false, update: this.current, reason: 'robot_mismatch' };
    }

    const xM = parseFiniteCoord(payload.pose?.xM);
    const yM = parseFiniteCoord(payload.pose?.yM);
    if (xM === null || yM === null) {
      return { accepted: false, update: this.current, reason: 'missing_coords' };
    }

    const rawMapId = typeof payload.mapId === 'string' ? payload.mapId.trim() : '';
    const mapIdNorm = normalizeId(rawMapId);
    if (!mapIdNorm) {
      return { accepted: false, update: this.current, reason: 'missing_map_id' };
    }

    const navSessionNorm = normalizeId(payload.navigationSessionId);
    const initRev = parseFiniteCoord(payload.initializationRevision);
    const seqNo = parseFiniteCoord(payload.sequenceNo);
    const capturedAt =
      typeof payload.capturedAt === 'string' && payload.capturedAt.trim()
        ? payload.capturedAt
        : new Date(nowMs).toISOString();
    const capturedAtMs = parseIsoMs(payload.capturedAt);

    const sameSession =
      navSessionNorm !== null &&
      this.lastNavSessionId !== null &&
      navSessionNorm === this.lastNavSessionId &&
      (initRev === null || this.lastInitRev === null || initRev === this.lastInitRev);

    const sessionOrMapChanged =
      (this.lastMapId !== null && this.lastMapId !== mapIdNorm) ||
      (navSessionNorm !== null &&
        this.lastNavSessionId !== null &&
        navSessionNorm !== this.lastNavSessionId) ||
      (initRev !== null && this.lastInitRev !== null && initRev !== this.lastInitRev);

    if (!sessionOrMapChanged && sameSession && seqNo !== null && this.lastSeqNo !== null) {
      if (seqNo <= this.lastSeqNo) {
        return { accepted: false, update: this.current, reason: 'sequence_regression' };
      }
    } else if (
      !sessionOrMapChanged &&
      capturedAtMs !== null &&
      this.lastPoseCapturedAtMs !== null &&
      capturedAtMs < this.lastPoseCapturedAtMs
    ) {
      return { accepted: false, update: this.current, reason: 'timestamp_regression' };
    }

    if (sessionOrMapChanged || this.poseEpoch === 0) {
      this.poseEpoch += 1;
    }

    this.lastMapId = mapIdNorm;
    if (navSessionNorm !== null) this.lastNavSessionId = navSessionNorm;
    if (initRev !== null) this.lastInitRev = initRev;
    if (seqNo !== null) this.lastSeqNo = seqNo;
    if (capturedAtMs !== null) this.lastPoseCapturedAtMs = capturedAtMs;
    this.lastSsePoseAtMs = nowMs;

    const nextPose: RobotPoseDto = {
      robotId: payload.robotId || this.current?.snapshot?.robot?.robotId || '',
      mapId: rawMapId,
      xM,
      yM,
      yawRad: parseFiniteYaw(payload.pose?.yawRad, 0),
      fresh: true,
      capturedAt,
      receivedAt: payload.receivedAt,
    };
    this.lastSsePose = nextPose;

    const nextSnapshot: RobotSnapshotResponse | null = this.current?.snapshot
      ? {
          ...this.current.snapshot,
          mqttConnected: true,
          heartbeatFresh: true,
          latestPose: nextPose,
        }
      : null;

    this.current = {
      snapshot: nextSnapshot,
      pose: nextPose,
      isPoseLive: true,
      poseEpoch: this.poseEpoch,
      navigationSessionId:
        payload.navigationSessionId ?? this.current?.navigationSessionId ?? null,
      initializationRevision: initRev ?? this.current?.initializationRevision ?? null,
      source: 'sse-pose',
    };

    return { accepted: true, update: this.current };
  }

  public applySnapshot(
    snapshot: RobotSnapshotResponse | null | undefined,
    options: {
      source: 'sse-state' | 'http-snapshot';
      requestStartedAtMs?: number;
      nowMs?: number;
    }
  ): { accepted: boolean; update: OrderedRobotRealtimeUpdate | null; reason?: string } {
    if (!snapshot || typeof snapshot !== 'object') {
      return { accepted: false, update: this.current, reason: 'invalid_snapshot' };
    }
    const nowMs = options.nowMs ?? Date.now();
    const incomingRobotId = normalizeId(snapshot.robot?.robotId);
    if (this.expectedRobotId && incomingRobotId && incomingRobotId !== this.expectedRobotId) {
      return { accepted: false, update: this.current, reason: 'robot_mismatch' };
    }

    // Không cho HTTP snapshot khởi phát trước khi sse-state mới nhất tới ghi đè lại trạng thái
    if (
      options.source === 'http-snapshot' &&
      typeof options.requestStartedAtMs === 'number' &&
      this.lastSseStateAtMs > options.requestStartedAtMs
    ) {
      return { accepted: false, update: this.current, reason: 'stale_http_snapshot' };
    }

    if (options.source === 'sse-state') {
      this.lastSseStateAtMs = nowMs;
    }

    const incomingPose = normalizeRobotPose(snapshot.latestPose);
    const incomingCapturedMs = parseIsoMs(incomingPose?.capturedAt);
    const incomingMapNorm = normalizeId(
      incomingPose?.mapId ?? snapshot.navigationPlan?.mapId ?? null
    );
    const incomingNavSession = extractNavSessionId(snapshot);
    const incomingNavNorm = normalizeId(incomingNavSession);
    const incomingInitRev = extractInitRevision(snapshot);

    const sessionOrMapChanged =
      (this.lastMapId !== null && incomingMapNorm !== null && this.lastMapId !== incomingMapNorm) ||
      (this.lastNavSessionId !== null &&
        incomingNavNorm !== null &&
        this.lastNavSessionId !== incomingNavNorm) ||
      (this.lastInitRev !== null &&
        incomingInitRev !== null &&
        this.lastInitRev !== incomingInitRev);

    const transportAlive = Boolean(snapshot.mqttConnected && snapshot.heartbeatFresh);
    const hasRecentSsePose =
      this.lastSsePoseAtMs > 0 && nowMs - this.lastSsePoseAtMs <= 3_500;
    const incomingPoseOlder =
      incomingCapturedMs !== null &&
      this.lastPoseCapturedAtMs !== null &&
      incomingCapturedMs < this.lastPoseCapturedAtMs;
    const requestPredatesSsePose =
      options.source === 'http-snapshot' &&
      typeof options.requestStartedAtMs === 'number' &&
      this.lastSsePoseAtMs > options.requestStartedAtMs;

    const keepRecentSsePose =
      !sessionOrMapChanged &&
      Boolean(this.lastSsePose) &&
      hasRecentSsePose &&
      transportAlive &&
      (this.lastMapId === null || incomingMapNorm === null || this.lastMapId === incomingMapNorm) &&
      (requestPredatesSsePose || incomingPoseOlder || !incomingPose || incomingPose.fresh === false);

    const chosenPose = keepRecentSsePose ? this.lastSsePose : incomingPose;
    const chosenLive = keepRecentSsePose
      ? true
      : Boolean(transportAlive && incomingPose && incomingPose.fresh !== false);

    if (sessionOrMapChanged || this.poseEpoch === 0) {
      this.poseEpoch += 1;
    }
    if (sessionOrMapChanged) {
      this.lastSsePose = null;
      this.lastSeqNo = null;
    }

    if (!keepRecentSsePose) {
      if (incomingMapNorm !== null) this.lastMapId = incomingMapNorm;
      if (incomingCapturedMs !== null) this.lastPoseCapturedAtMs = incomingCapturedMs;
    }
    if (incomingNavNorm !== null) this.lastNavSessionId = incomingNavNorm;
    if (incomingInitRev !== null) this.lastInitRev = incomingInitRev;

    const mergedSnapshot: RobotSnapshotResponse = {
      ...snapshot,
      latestPose: chosenPose ?? snapshot.latestPose,
    };

    this.current = {
      snapshot: mergedSnapshot,
      pose: chosenPose,
      isPoseLive: chosenLive,
      poseEpoch: this.poseEpoch,
      navigationSessionId: incomingNavSession ?? this.current?.navigationSessionId ?? null,
      initializationRevision: incomingInitRev ?? this.current?.initializationRevision ?? null,
      source: options.source,
    };

    return { accepted: true, update: this.current };
  }
}

export interface StaffRobotRealtimeStreamOptions {
  robotId: string;
  getBaseUrl: () => string;
  getToken: () => string | null;
  onUnauthorized?: () => Promise<boolean>;
  onUpdate: (update: OrderedRobotRealtimeUpdate) => void;
  onConnectionChange?: (connected: boolean) => void;
  staleMs?: number;
}

/**
 * Kết nối SSE gọn nhẹ tới `GET /api/v1/robots/{robotId}/stream` cho cả React Native (XHR) và Web (Fetch stream).
 * - Khi SSE đang hoạt động tốt, MapScreen tắt hẳn vòng poll `GET /snapshot` mỗi 3-6s để tiết kiệm server.
 * - Tự đóng sạch khi rời tab Bản đồ / ẩn app, và tự reconnect có backoff khi đứt mạng hoặc hết TTL 300s.
 */
export class StaffRobotRealtimeStream {
  private readonly options: StaffRobotRealtimeStreamOptions;
  private readonly guard: RobotPoseOrderingGuard;
  private readonly staleMs: number;

  private started = false;
  private disposed = false;
  private sseConnected = false;
  private lastActivityMs = 0;
  private reconnectAttempts = 0;

  private activeAbortController: AbortController | null = null;
  private activeXhr: XMLHttpRequest | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stalenessTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: StaffRobotRealtimeStreamOptions) {
    this.options = options;
    this.guard = new RobotPoseOrderingGuard(options.robotId);
    this.staleMs = options.staleMs ?? 30_000;
  }

  public start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.connect();
    this.stalenessTimer = setInterval(() => {
      if (!this.started || this.disposed) return;
      if (this.sseConnected && this.lastActivityMs > 0 && Date.now() - this.lastActivityMs > this.staleMs) {
        this.setConnected(false);
        this.teardownTransport();
        this.scheduleReconnect(1_000);
      }
    }, 5_000);
  }

  public stop(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.started = false;
    this.teardownTransport();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stalenessTimer) {
      clearInterval(this.stalenessTimer);
      this.stalenessTimer = null;
    }
    this.setConnected(false);
  }

  public isConnected(): boolean {
    return this.sseConnected;
  }

  public applyHttpSnapshot(
    snapshot: RobotSnapshotResponse,
    requestStartedAtMs: number
  ): OrderedRobotRealtimeUpdate | null {
    const res = this.guard.applySnapshot(snapshot, {
      source: 'http-snapshot',
      requestStartedAtMs,
    });
    return res.accepted ? res.update : null;
  }

  private setConnected(next: boolean): void {
    if (this.sseConnected === next) return;
    this.sseConnected = next;
    this.options.onConnectionChange?.(next);
  }

  private teardownTransport(): void {
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch {}
      this.activeAbortController = null;
    }
    if (this.activeXhr) {
      const xhr = this.activeXhr;
      this.activeXhr = null;
      xhr.onreadystatechange = null;
      xhr.onprogress = null;
      xhr.onerror = null;
      try {
        xhr.abort();
      } catch {}
    }
  }

  private scheduleReconnect(explicitDelayMs?: number): void {
    if (this.disposed || !this.started) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    const waitMs =
      explicitDelayMs ??
      Math.min(10_000, 1_200 * Math.pow(2, Math.min(3, this.reconnectAttempts)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.started) {
        this.connect();
      }
    }, waitMs);
  }

  private handleEvents(events: ParsedRobotRealtimeSseEvent[]): void {
    if (this.disposed || !this.started) return;
    if (events.length > 0) {
      this.lastActivityMs = Date.now();
      this.reconnectAttempts = 0;
      this.setConnected(true);
    }

    for (const evt of events) {
      if (this.disposed || !this.started) break;
      if (evt.eventName === 'robot-pose') {
        const res = this.guard.applySsePose(evt.data as RobotPoseSsePayload);
        if (res.accepted && res.update) {
          this.options.onUpdate(res.update);
        }
      } else if (evt.eventName === 'robot-state') {
        const res = this.guard.applySnapshot(evt.data as RobotSnapshotResponse, {
          source: 'sse-state',
        });
        if (res.accepted && res.update) {
          this.options.onUpdate(res.update);
        }
      }
    }
  }

  private connect(): void {
    if (this.disposed || !this.started) return;
    this.teardownTransport();

    const token = this.options.getToken();
    const baseUrl = this.options.getBaseUrl().replace(/\/+$/, '');
    if (!token || !baseUrl) {
      this.setConnected(false);
      this.reconnectAttempts += 1;
      this.scheduleReconnect();
      return;
    }

    const streamUrl = `${baseUrl}/robots/${encodeURIComponent(this.options.robotId)}/stream`;
    const g = globalThis as Record<string, any>;
    const isReactNative =
      (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') ||
      g.RN$Bridgeless === true ||
      typeof g.__fbBatchedBridgeConfig !== 'undefined' ||
      (typeof XMLHttpRequest !== 'undefined' &&
        typeof g.document === 'undefined' &&
        typeof g.process?.versions?.node === 'undefined');

    if (isReactNative && typeof XMLHttpRequest !== 'undefined') {
      this.startXhrSse(streamUrl, token);
      return;
    }

    if (typeof fetch === 'function') {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      this.activeAbortController = controller;
      void this.startFetchSse(streamUrl, token, controller?.signal).catch(() => {
        if (!this.disposed && this.started && this.activeAbortController === controller) {
          this.setConnected(false);
          this.reconnectAttempts += 1;
          this.scheduleReconnect();
        }
      });
      return;
    }

    if (typeof XMLHttpRequest !== 'undefined') {
      this.startXhrSse(streamUrl, token);
    }
  }

  private startXhrSse(url: string, token: string): void {
    const xhr = new XMLHttpRequest();
    this.activeXhr = xhr;
    let offset = 0;
    let buffer = '';

    const drain = () => {
      if (this.disposed || this.activeXhr !== xhr) return;
      const text = xhr.responseText || '';
      if (text.length <= offset) return;
      const slice = text.slice(offset);
      offset = text.length;
      this.lastActivityMs = Date.now();
      const { events, remainder } = parseRobotRealtimeSseChunk(buffer + slice);
      buffer = remainder;
      this.handleEvents(events);
    };

    const cleanup = () => {
      xhr.onreadystatechange = null;
      xhr.onprogress = null;
      xhr.onerror = null;
      if (this.activeXhr === xhr) {
        this.activeXhr = null;
      }
    };

    xhr.open('GET', url, true);
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Cache-Control', 'no-cache');

    xhr.onprogress = drain;
    xhr.onreadystatechange = () => {
      if (this.disposed || this.activeXhr !== xhr) return;
      if ((xhr.readyState === 2 || xhr.readyState === 3) && xhr.status >= 200 && xhr.status < 300) {
        this.lastActivityMs = Date.now();
        this.setConnected(true);
      }
      if (xhr.readyState === 3 || xhr.readyState === 4) {
        if (xhr.status === 401) {
          cleanup();
          this.setConnected(false);
          this.reconnectAttempts += 1;
          void (this.options.onUnauthorized?.() ?? Promise.resolve(false)).finally(() => {
            this.scheduleReconnect(600);
          });
          return;
        }
        if (xhr.readyState === 4 && xhr.status >= 400) {
          cleanup();
          this.setConnected(false);
          this.reconnectAttempts += 1;
          this.scheduleReconnect();
          return;
        }
        drain();
        if (xhr.readyState === 4) {
          if (buffer.trim()) {
            const { events } = parseRobotRealtimeSseChunk(`${buffer}\n\n`);
            buffer = '';
            this.handleEvents(events);
          }
          cleanup();
          this.setConnected(false);
          this.reconnectAttempts = 0;
          // Kết thúc sạch theo TTL 300s của BE -> nối lại nhẹ nhàng
          this.scheduleReconnect(500);
        }
      }
    };

    xhr.onerror = () => {
      cleanup();
      if (!this.disposed && this.started) {
        this.setConnected(false);
        this.reconnectAttempts += 1;
        this.scheduleReconnect();
      }
    };

    try {
      xhr.send();
    } catch {
      cleanup();
      if (!this.disposed && this.started) {
        this.setConnected(false);
        this.reconnectAttempts += 1;
        this.scheduleReconnect();
      }
    }
  }

  private async startFetchSse(
    url: string,
    token: string,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
      },
      signal,
    });

    if (this.disposed || !this.started || signal?.aborted) return;

    if (res.status === 401) {
      this.setConnected(false);
      this.reconnectAttempts += 1;
      await this.options.onUnauthorized?.().catch(() => false);
      this.scheduleReconnect(600);
      return;
    }

    if (!res.ok) {
      this.setConnected(false);
      this.reconnectAttempts += 1;
      this.scheduleReconnect();
      return;
    }

    this.lastActivityMs = Date.now();
    this.reconnectAttempts = 0;
    this.setConnected(true);

    const reader = res.body?.getReader?.();
    if (!reader) {
      const fullText = await res.text();
      if (this.disposed || !this.started || signal?.aborted) return;
      const { events } = parseRobotRealtimeSseChunk(`${fullText}\n\n`);
      this.handleEvents(events);
      this.setConnected(false);
      this.scheduleReconnect(500);
      return;
    }

    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
    let buffer = '';

    try {
      while (!this.disposed && this.started && !signal?.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        this.lastActivityMs = Date.now();
        const chunk = decoder
          ? decoder.decode(value, { stream: true })
          : String.fromCharCode(...value);
        const { events, remainder } = parseRobotRealtimeSseChunk(buffer + chunk);
        buffer = remainder;
        this.handleEvents(events);
      }
      if (buffer.trim() && !this.disposed && this.started) {
        const { events } = parseRobotRealtimeSseChunk(`${buffer}\n\n`);
        this.handleEvents(events);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }

    if (!this.disposed && this.started && !signal?.aborted) {
      this.setConnected(false);
      this.reconnectAttempts = 0;
      this.scheduleReconnect(500);
    }
  }
}
