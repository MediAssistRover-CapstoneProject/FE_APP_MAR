import { AppState, Platform } from 'react-native';
import { showWebNotice } from './useWebAlertStore';
import { create } from 'zustand';
import { apiClient } from '../api/client';
import { alertApi } from '../api/modules/alert.api';
import { deliveryApi, type DeliveryResponse } from '../api/modules/delivery.api';
import { dispatchApi } from '../api/modules/dispatch.api';
import type { JobResponse } from '../api/types';
import {
  createDeliveryNotificationController,
  type DeliveryNotificationControllerState,
  type VerifiedDeliveryNotification,
} from '../screens/main/deliveryNotifications';
import {
  loadSeenDeliveryNotificationKeys,
  saveSeenDeliveryNotificationKeys,
} from '../screens/main/deliveryNotificationStorage';
import { triggerNewDeliverySignal } from '../screens/main/deliverySignal';
import { useAuthStore } from './useAuthStore';
import { useStaffProfileStore } from './useStaffProfileStore';

export interface DeliveryNotificationStoreState extends DeliveryNotificationControllerState {
  syncNow: () => Promise<VerifiedDeliveryNotification[]>;
  reset: () => void;
}

export const useDeliveryNotificationStore = create<DeliveryNotificationStoreState>((set) => {
  const controller = createDeliveryNotificationController({
    getBaseUrl: () => apiClient.getBaseUrl(),
    getAccountId: () =>
      useStaffProfileStore.getState().staffMe?.account?.accountId ||
      useAuthStore.getState().user?.accountId ||
      null,
    isAuthenticated: () => Boolean(useAuthStore.getState().token),
    isForeground: () => !AppState.currentState || AppState.currentState === 'active',
    fetchDeliveryCreatedAlerts: (size = 30) => alertApi.getDeliveryCreatedAlerts(size),
    fetchJobDetail: (jobId: string): Promise<JobResponse> => dispatchApi.getJobDetail(jobId),
    fetchDeliveryById: (reqId: string): Promise<DeliveryResponse> =>
      deliveryApi.getDeliveryById(reqId),
    loadSeenKeys: loadSeenDeliveryNotificationKeys,
    saveSeenKeys: saveSeenDeliveryNotificationKeys,
    onSignal: () => {
      triggerNewDeliverySignal();
      if (Platform.OS === 'web') showWebNotice({ kind: 'delivery' });
    },
    onStateChange: (next) => set(next),
  });

  return {
    ...controller.getState(),
    syncNow: () => controller.syncNow(),
    reset: () => controller.reset(),
  };
});

useAuthStore.subscribe((state, prevState) => {
  if (!state.token && prevState.token) {
    useDeliveryNotificationStore.getState().reset();
  }
});
