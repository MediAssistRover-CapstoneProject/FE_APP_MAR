import React, { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { apiClient } from '../../api/client';
import { getDeliveryNotificationPollingPlan } from '../../api/pollingPolicy';
import { buildDeliveryNotificationScopeKey } from '../../screens/main/deliveryNotifications';
import { useAuthStore } from '../../store/useAuthStore';
import { useDeliveryNotificationStore } from '../../store/useDeliveryNotificationStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';

/**
 * Bộ theo dõi thông báo đơn giao hàng mới (DELIVERY_CREATED) ở cấp toàn app sau đăng nhập.
 * Chạy nền nhẹ khi app đang ở foreground trên mọi tab (Bản đồ, Cảnh báo, Ca trực, Sự cố, Nhiệm vụ)
 * và chia sẻ chung dữ liệu qua `useDeliveryNotificationStore` để tránh gọi trùng API.
 */
export const DeliveryNotificationMonitor: React.FC = () => {
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState);
    });
    return () => sub.remove();
  }, []);

  const token = useAuthStore((s) => s.token);
  const authAccountId = useAuthStore((s) => s.user?.accountId);
  const staffAccountId = useStaffProfileStore((s) => s.staffMe?.account?.accountId);
  const syncNow = useDeliveryNotificationStore((s) => s.syncNow);
  const reset = useDeliveryNotificationStore((s) => s.reset);

  const actorId = (staffAccountId || authAccountId || '').trim().toLowerCase();
  const scopeKey = token
    ? buildDeliveryNotificationScopeKey(apiClient.getBaseUrl(), actorId)
    : '';
  const plan = getDeliveryNotificationPollingPlan({
    isAuthenticated: Boolean(token && scopeKey),
    appState,
  });

  useEffect(() => {
    if (!token || !scopeKey) {
      reset();
      return;
    }
    if (!plan.active) {
      return;
    }

    void syncNow();
    const timer = setInterval(() => {
      void syncNow();
    }, plan.intervalMs);

    return () => {
      clearInterval(timer);
    };
  }, [token, scopeKey, plan.active, plan.intervalMs, syncNow, reset]);

  return null;
};
