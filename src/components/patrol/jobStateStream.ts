import type { JobDetailResponse, JobResponse, JobStepResponse } from '../../api/types';

export type ParsedJobRealtimeSseEvent =
  | { eventName: 'job-state'; data: JobDetailResponse }
  | { eventName: string; data: unknown };

function normalizeRawDetail(raw: unknown): JobDetailResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<JobDetailResponse> & Partial<JobResponse>;
  if (candidate.job && typeof candidate.job === 'object' && candidate.job.jobId) {
    const steps =
      Array.isArray(candidate.steps) && candidate.steps.length > 0
        ? candidate.steps
        : Array.isArray(candidate.tasks)
        ? candidate.tasks.flatMap((t) => t?.steps || [])
        : [];
    return {
      job: candidate.job,
      tasks: Array.isArray(candidate.tasks) ? candidate.tasks : [],
      steps,
      patrol: candidate.patrol ?? null,
    };
  }
  if (typeof candidate.jobId === 'string' && candidate.jobId.trim()) {
    const asJob = candidate as JobResponse;
    return {
      job: asJob,
      tasks: Array.isArray(asJob.tasks) ? asJob.tasks : [],
      steps: Array.isArray(asJob.steps) ? asJob.steps : [],
      patrol: null,
    };
  }
  return null;
}

/**
 * Tách từng khung sự kiện SSE (`text/event-stream`) từ `GET /api/v1/jobs/{jobId}/stream`.
 * BE `JobUiEventStream` phát `event: job-state` kèm JSON `JobDetailResponse` và đóng sau TTL 300s.
 */
export function parseJobRealtimeSseChunk(rawChunk: string): {
  events: ParsedJobRealtimeSseEvent[];
  remainder: string;
} {
  const normalized = String(rawChunk || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: ParsedJobRealtimeSseEvent[] = [];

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
      if (eventName === 'job-state' || eventName === 'message') {
        const detail = normalizeRawDetail(parsed);
        if (detail) {
          events.push({ eventName: 'job-state', data: detail });
          continue;
        }
      }
      events.push({ eventName, data: parsed });
    } catch {
      // Bỏ qua gói JSON lỗi nhẹ để không ngắt luồng SSE
    }
  }

  return { events, remainder };
}

const TERMINAL_STEP_STATUSES = new Set([
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
]);

function measureStepListFreshness(steps: JobStepResponse[] | null | undefined): [number, number, number, number] {
  if (!Array.isArray(steps) || steps.length === 0) return [0, 0, 0, 0];
  let maxSeq = 0;
  let terminalCount = 0;
  let sumRev = 0;
  for (const step of steps) {
    if (!step) continue;
    const seq = Number(step.executionSequenceNo || 0);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    if (TERMINAL_STEP_STATUSES.has(String(step.status || '').toUpperCase())) {
      terminalCount += 1;
    }
    const rev = Number(step.rowVersion);
    if (Number.isFinite(rev)) sumRev += rev;
  }
  return [steps.length, maxSeq, terminalCount, sumRev];
}

function compareStepListsFreshness(
  currentSteps: JobStepResponse[] | null | undefined,
  incomingSteps: JobStepResponse[] | null | undefined
): number {
  const a = measureStepListFreshness(currentSteps);
  const b = measureStepListFreshness(incomingSteps);
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Hợp nhất `JobDetailResponse` từ SSE và REST mà không bao giờ để bản ghi `rowVersion` cũ ghi đè bản mới hơn.
 */
export function pickNewerJobDetail(
  current: JobDetailResponse | null | undefined,
  incoming: JobDetailResponse | null | undefined
): JobDetailResponse | null {
  if (!incoming?.job?.jobId) return current ?? null;
  if (!current?.job?.jobId) return incoming;

  const sameJob =
    current.job.jobId.trim().toLowerCase() === incoming.job.jobId.trim().toLowerCase();
  if (!sameJob) return incoming;

  const currentRev = Number(current.job.rowVersion);
  const incomingRev = Number(incoming.job.rowVersion);
  if (Number.isFinite(currentRev) && Number.isFinite(incomingRev)) {
    if (incomingRev < currentRev) {
      return current;
    }
    if (incomingRev === currentRev) {
      const stepDiff = compareStepListsFreshness(current.steps, incoming.steps);
      if (stepDiff > 0) {
        const mergedJob: JobResponse = {
          ...incoming.job,
          ...current.job,
          selectedJobStepId: current.job.selectedJobStepId || incoming.job.selectedJobStepId,
        };
        return {
          job: mergedJob,
          tasks: current.tasks?.length ? current.tasks : incoming.tasks || [],
          steps: current.steps || [],
          patrol: current.patrol ?? incoming.patrol ?? null,
        };
      }
      return {
        job: { ...current.job, ...incoming.job },
        tasks: incoming.tasks?.length ? incoming.tasks : current.tasks || [],
        steps: incoming.steps?.length ? incoming.steps : current.steps || [],
        patrol: incoming.patrol ?? current.patrol ?? null,
      };
    }
  }

  return {
    job: incoming.job,
    tasks: incoming.tasks?.length ? incoming.tasks : current.tasks || [],
    steps: incoming.steps?.length ? incoming.steps : current.steps || [],
    patrol: incoming.patrol ?? current.patrol ?? null,
  };
}

export interface JobRealtimeStreamOptions {
  jobId: string;
  getBaseUrl: () => string;
  getToken: () => string | null;
  onJobState: (detail: JobDetailResponse) => void;
  onConnectionChange?: (connected: boolean) => void;
  onResyncNeeded?: () => void;
  onUnauthorized?: () => Promise<boolean>;
}

/**
 * Client SSE cho `GET /api/v1/jobs/{jobId}/stream` trên React Native & Web:
 * - Dùng `XMLHttpRequest` streaming trên React Native để đọc từng khung `event: job-state` ngay lập tức.
 * - Tự động nối lại sau TTL 300s của BE và gọi `onResyncNeeded()` để đồng bộ REST `GET /jobs/{jobId}`.
 */
export class JobRealtimeStream {
  private readonly options: JobRealtimeStreamOptions;
  private started = false;
  private disposed = false;
  private connected = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private activeXhr: XMLHttpRequest | null = null;
  private activeAbortController: AbortController | null = null;

  constructor(options: JobRealtimeStreamOptions) {
    this.options = options;
  }

  public start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.connect();
  }

  public stop(): void {
    this.started = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownTransport();
    this.setConnected(false);
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) return;
    this.connected = next;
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
    const delayMs =
      explicitDelayMs ??
      Math.min(10_000, 1_500 * Math.pow(2, Math.min(3, this.reconnectAttempts)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.started) {
        this.options.onResyncNeeded?.();
        this.connect();
      }
    }, delayMs);
  }

  private handleEvents(events: ParsedJobRealtimeSseEvent[]): void {
    if (this.disposed || !this.started) return;
    if (events.length > 0) {
      this.reconnectAttempts = 0;
      this.setConnected(true);
    }
    for (const evt of events) {
      if (this.disposed || !this.started) break;
      if (evt.eventName === 'job-state') {
        const detail = evt.data as JobDetailResponse;
        const expected = this.options.jobId.trim().toLowerCase();
        const actual = String(detail?.job?.jobId || '').trim().toLowerCase();
        if (!actual || actual === expected) {
          this.options.onJobState(detail);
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

    const streamUrl = `${baseUrl}/jobs/${encodeURIComponent(this.options.jobId)}/stream`;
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
      const { events, remainder } = parseJobRealtimeSseChunk(buffer + slice);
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
            const { events } = parseJobRealtimeSseChunk(`${buffer}\n\n`);
            buffer = '';
            this.handleEvents(events);
          }
          cleanup();
          this.setConnected(false);
          this.reconnectAttempts = 0;
          this.scheduleReconnect(600);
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

    this.reconnectAttempts = 0;
    this.setConnected(true);

    const reader = res.body?.getReader?.();
    if (!reader) {
      const fullText = await res.text();
      if (this.disposed || !this.started || signal?.aborted) return;
      const { events } = parseJobRealtimeSseChunk(`${fullText}\n\n`);
      this.handleEvents(events);
      this.setConnected(false);
      this.scheduleReconnect(600);
      return;
    }

    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
    let buffer = '';

    try {
      while (!this.disposed && this.started && !signal?.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const chunk = decoder
          ? decoder.decode(value, { stream: true })
          : String.fromCharCode(...value);
        const { events, remainder } = parseJobRealtimeSseChunk(buffer + chunk);
        buffer = remainder;
        this.handleEvents(events);
      }
      if (buffer.trim() && !this.disposed && this.started) {
        const { events } = parseJobRealtimeSseChunk(`${buffer}\n\n`);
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
      this.scheduleReconnect(600);
    }
  }
}
