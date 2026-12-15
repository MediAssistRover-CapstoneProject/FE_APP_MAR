import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { alertApi } from '../../api/modules/alert.api';
import type { AlertResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';

const EMPTY: AlertResponse[] = [];
type Snapshot = { scope: string; alerts: AlertResponse[]; error?: string };

export function useRestrictedIntrusions(scope: string, intervalMs: number) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const activeScope = useRef('');
  useLayoutEffect(() => {
    activeScope.current = scope;
    setSnapshot(null);
    return () => {
      activeScope.current = '';
      revision.current++;
      pending.current = false;
    };
  }, [scope]);

  const refresh = useCallback(async () => {
    if (!scope || activeScope.current !== scope || pending.current) return;
    pending.current = true;
    const request = ++revision.current;
    try {
      const alerts = await alertApi.getRestrictedIntrusions(() => request === revision.current);
      if (request === revision.current) setSnapshot({ scope, alerts });
    } catch (err) {
      if (request === revision.current) {
        const status = (err as { status?: number } | null)?.status;
        if (status === 401 || status === 403) {
          setSnapshot(null);
          return;
        }
        setSnapshot(previous => ({
          scope,
          alerts: previous?.scope === scope ? previous.alerts : EMPTY,
          error: userMessage(err, 'Chưa tải được cảnh báo vùng cấm.'),
        }));
      }
    } finally {
      if (request === revision.current) pending.current = false;
    }
  }, [scope]);

  useEffect(() => {
    if (!scope || intervalMs <= 0) return;
    void refresh();
    const timer = setInterval(refresh, intervalMs);
    return () => {
      clearInterval(timer);
      revision.current++;
      pending.current = false;
    };
  }, [scope, intervalMs, refresh]);

  const update = useCallback((alert: AlertResponse) => {
    if (!scope || activeScope.current !== scope) return;
    revision.current++;
    pending.current = false;
    setSnapshot(previous => {
      if (previous?.scope !== scope) return previous;
      const active = alert.status === 'OPEN' || alert.status === 'ACKNOWLEDGED';
      return { scope, alerts: active
        ? previous.alerts.map(item => item.alertId === alert.alertId ? alert : item)
        : previous.alerts.filter(item => item.alertId !== alert.alertId) };
    });
  }, [scope]);

  return {
    alerts: snapshot?.scope === scope ? snapshot.alerts : EMPTY,
    error: snapshot?.scope === scope ? snapshot.error : undefined,
    loaded: Boolean(scope && snapshot?.scope === scope),
    refresh,
    update,
  };
}
