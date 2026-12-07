import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { facilityApi } from '../../api/modules/facility.api';
import type { MapResponse } from '../../api/types';

const EMPTY_MAPS: MapResponse[] = [];

export function usePatrolMaps(scope: string, watch: boolean) {
  const [snapshot, setSnapshot] = useState<{ scope: string; maps: MapResponse[]; error: string }>();
  const pending = useRef<Promise<void> | null>(null);

  useEffect(() => () => { pending.current = null; }, [scope]);

  const refreshMaps = useCallback(() => {
    if (pending.current) return pending.current;
    const request = facilityApi.getAllMaps().then(
      maps => {
        if (pending.current === request) setSnapshot({ scope, maps, error: '' });
      },
      () => {
        if (pending.current === request) setSnapshot({
          scope, maps: EMPTY_MAPS, error: 'Chưa xác nhận được bản đồ đang hoạt động. Vui lòng tải lại.',
        });
      }
    ).finally(() => {
      if (pending.current === request) pending.current = null;
    });
    pending.current = request;
    return request;
  }, [scope]);

  useEffect(() => {
    if (!watch) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshMaps();
    }, 30_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refreshMaps();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [watch, refreshMaps]);

  const current = snapshot?.scope === scope ? snapshot : undefined;
  return { maps: current?.maps ?? EMPTY_MAPS, error: current?.error ?? '', refreshMaps };
}
