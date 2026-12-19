import { useCallback, useEffect, useRef, useState } from 'react';
import { fetch as streamFetch } from 'expo/fetch';
import { ENDPOINTS } from '../../api/endpoints';
import { alertApi } from '../../api/modules/alert.api';
import { deliveryApi } from '../../api/modules/delivery.api';
import type { AlertResponse } from '../../api/types';
import {
  extractSosHandoverJobIdsFromAlerts,
  isActiveSosHandoverView,
} from './deliverySosHandover';
import { DELIVERY_SOS_ARRIVAL, DELIVERY_SOS_RETURN_FAILED, isDeliverySosHandoverAlert } from './sosDecision';

const empty: AlertResponse[] = [];
const emptyJobIds: string[] = [];

async function watchAlerts(baseUrl: string, token: string, signal: AbortSignal, refresh: () => void) {
  const res = await streamFetch(baseUrl + ENDPOINTS.STAFF.NOTIFICATION_EVENTS, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` }, signal,
  });
  if (!res.ok || !res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      if (frames.some(frame => /^event:[ \t]*alerts[ \t]*\r?$/m.test(frame))) refresh();
    }
  } finally {
    reader.releaseLock();
  }
}

export function useDeliverySosAlerts(
  scope: string,
  active: boolean,
  baseUrl: string,
  token: string | null,
  currentAccountId?: string | null,
) {
  const [result, setResult] = useState<{ scope: string; rows: AlertResponse[]; activeJobIds: string[] } | null>(null);
  const refreshFnRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!scope || !active || !token) {
      refreshFnRef.current = async () => {};
      return;
    }
    const controller = new AbortController();
    const current = () => !controller.signal.aborted;
    let inFlight = false;
    let dirty = false;
    const refresh = async () => {
      if (!current()) return;
      if (inFlight) { dirty = true; return; }
      inFlight = true;
      try {
        // A failed return may require recovery at the robot, before it reaches SOS.
        const alerts = await Promise.allSettled(
          [DELIVERY_SOS_ARRIVAL, DELIVERY_SOS_RETURN_FAILED].map(type =>
            alertApi.getAllAlerts({ type }, current))
        );
        if (!current()) return;
        const rows = alerts.flatMap(result => result.status === 'fulfilled' ? result.value : []);
        if (alerts[0].status === 'rejected' && alerts[1].status === 'rejected') throw alerts[0].reason;
        const filteredRows = rows.filter(
          a => isDeliverySosHandoverAlert(a) && (a.status === 'OPEN' || a.status === 'ACKNOWLEDGED')
        );

        let activeJobIds: string[] = [];
        if (currentAccountId) {
          const candidates = extractSosHandoverJobIdsFromAlerts(filteredRows, currentAccountId).slice(0, 5);
          if (candidates.length > 0) {
            const checks = await Promise.allSettled(
              candidates.map(jobId => deliveryApi.getSosHandover(jobId))
            );
            activeJobIds = candidates.filter((jobId, idx) => {
              const check = checks[idx];
              if (check.status === 'fulfilled') {
                return check.value.jobId === jobId && isActiveSosHandoverView(check.value);
              }
              const errStatus = (check.reason as { status?: number } | null)?.status || 0;
              return ![403, 404, 422].includes(errStatus);
            });
          }
        }

        if (current()) {
          setResult({ scope, rows: filteredRows, activeJobIds });
        }
      } catch (e) {
        if (current() && [401, 403].includes((e as { status?: number })?.status || 0)) setResult(null);
      } finally {
        inFlight = false;
        if (dirty) { dirty = false; void refresh(); }
      }
    };
    refreshFnRef.current = refresh;
    let reconnect: ReturnType<typeof setTimeout>;
    const connect = async () => {
      try { await watchAlerts(baseUrl, token, controller.signal, refresh); }
      catch { /* The REST poll also catches up on interrupted streams. */ }
      if (current()) reconnect = setTimeout(connect, 30_000);
    };
    void refresh();
    void connect();
    const poll = setInterval(refresh, 8_000);
    return () => {
      controller.abort();
      clearTimeout(reconnect);
      clearInterval(poll);
      refreshFnRef.current = async () => {};
    };
  }, [scope, active, baseUrl, token, currentAccountId]);

  const refresh = useCallback(async () => {
    await refreshFnRef.current();
  }, []);

  return {
    alerts: scope && token && result?.scope === scope ? result.rows : empty,
    activeJobIds: scope && token && result?.scope === scope ? result.activeJobIds : emptyJobIds,
    loaded: Boolean(scope && token && result?.scope === scope),
    refresh,
  };
}
