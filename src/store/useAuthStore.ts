import { userMessage } from '../api/userMessage';
import { staffApi } from '../api/modules/staff.api';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { authApi } from '../api/modules/auth.api';
import { apiClient } from '../api/client';
import { ApiError, UserProfileResponse } from '../api/types';
import { readWebAuthSession, writeWebAuthSession } from './webAuthSession';

type RestoreStatus = 'pending' | 'restoring' | 'unavailable' | 'ready';

interface AuthState {
  token: string | null;
  refreshToken: string | null;
  user: UserProfileResponse | null;
  mustChangePassword: boolean;
  isLoading: boolean;
  error: string | null;
  restoreStatus: RestoreStatus;

  restoreSession: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  fetchMe: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
  setSession: (token: string, user: UserProfileResponse) => void;
}

async function loadAccount(): Promise<UserProfileResponse> {
  let account: UserProfileResponse | null;
  try {
    account = await authApi.getMe();
  } catch (error) {
    if (!apiClient.getToken() || (error as ApiError)?.status === 401) throw error;
    account = (await staffApi.getStaffMe())?.account || null;
  }
  if (!account?.accountId) throw new Error('Không lấy được hồ sơ tài khoản từ máy chủ.');
  return account;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  token: null,
  refreshToken: null,
  user: null,
  mustChangePassword: false,
  isLoading: false,
  error: null,
  restoreStatus: Platform.OS === 'web' ? 'pending' : 'ready',

  clearError: () => set({ error: null }),

  restoreSession: async () => {
    const { restoreStatus } = get();
    if (restoreStatus !== 'pending' && restoreStatus !== 'unavailable') return;
    const saved = readWebAuthSession(apiClient.getBaseUrl());
    if (!saved) {
      set({ restoreStatus: 'ready' });
      return;
    }

    set({ restoreStatus: 'restoring' });
    apiClient.setSession(saved.token, saved.refreshToken);
    try {
      const user = await loadAccount();
      if (user.mustChangePassword || user.status !== 'ACTIVE') {
        apiClient.setSession(null, null);
        set({ restoreStatus: 'ready' });
        return;
      }
      set({ user, restoreStatus: 'ready' });
    } catch (error) {
      const status = (error as ApiError)?.status;
      const token = apiClient.getToken();
      if (!token || status === 403 || (status === 401 && token !== saved.token)) {
        apiClient.setSession(null, null);
        set({ restoreStatus: 'ready' });
      } else {
        set({ restoreStatus: 'unavailable' });
      }
    }
  },

  login: async (username: string, password: string) => {
    set({ isLoading: true, error: null, mustChangePassword: false });
    try {
      const loginRes = await authApi.login({
        username: username.trim(),
        password,
        deviceInfo: 'StaffApp-Mobile',
      });

      set({
        user: null,
        token: loginRes.accessToken,
        refreshToken: loginRes.refreshToken,
        mustChangePassword: loginRes.mustChangePassword,
      });

      // Backend chỉ cho phép gọi /auth/change-password khi tài khoản còn dùng mật khẩu tạm.
      if (loginRes.mustChangePassword) {
        set({ user: null, isLoading: false });
        return true;
      }

      // Lấy thông tin tài khoản người dùng
      try {
        const meRes = await loadAccount();
        set({ user: meRes, isLoading: false });
      } catch (profileError: any) {
        apiClient.setSession(null, null);
        set({
          token: null,
          refreshToken: null,
          user: null,
          isLoading: false,
          error: userMessage(profileError, 'Không thể lấy hồ sơ tài khoản từ máy chủ.'),
        });
        return false;
      }

      return true;
    } catch (err: any) {
      set({
        isLoading: false,
        error: userMessage(err, 'Đăng nhập không thành công. Hãy kiểm tra tài khoản và mật khẩu.'),
      });
      return false;
    }
  },

  fetchMe: async () => {
    const { user, token } = get();
    if (!user?.accountId || !token) return;
    const sameSession = () => get().token === token && get().user?.accountId === user.accountId;
    try {
      const me = await authApi.getMe();
      if (sameSession() && me?.accountId === user.accountId) {
        set({ user: me });
        return;
      }
    } catch (err) {
      // Fallback sang staffApi.getStaffMe nếu /auth/me lỗi
    }
    try {
      if (!sameSession()) return;
      const staffRes = await staffApi.getStaffMe();
      if (sameSession() && staffRes?.account?.accountId === user.accountId) {
        set({ user: staffRes.account });
      }
    } catch (err) {
      // Keep the last valid profile when the connection is interrupted.
    }
  },

  changePassword: async (currentPassword: string, newPassword: string) => {
    set({ isLoading: true, error: null });
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      apiClient.setSession(null, null);
      set({
        token: null,
        refreshToken: null,
        user: null,
        mustChangePassword: false,
        isLoading: false,
      });
      return true;
    } catch (err: any) {
      set({
        isLoading: false,
        error: userMessage(err, 'Không thể đổi mật khẩu. Hãy kiểm tra mật khẩu hiện tại và thử lại.'),
      });
      return false;
    }
  },

  logout: async () => {
    const refreshToken = apiClient.getRefreshToken() || get().refreshToken;
    const revokeSession = authApi.logout(refreshToken || undefined);
    set({ mustChangePassword: false, restoreStatus: 'ready' });
    await revokeSession;
  },

  setSession: (token, user) => set({ token, user }),
}));

apiClient.setSessionListener((token, refreshToken) => {
  useAuthStore.setState((state) => ({
    token,
    refreshToken,
    user: token ? state.user : null,
  }));
});

useAuthStore.subscribe((state, previous) => {
  if (state.token === previous.token && state.refreshToken === previous.refreshToken &&
      Boolean(state.user) === Boolean(previous.user)) return;
  if (!state.token || !state.refreshToken) {
    writeWebAuthSession(apiClient.getBaseUrl(), null);
  } else if (state.restoreStatus === 'restoring' || (state.user && !state.mustChangePassword)) {
    writeWebAuthSession(apiClient.getBaseUrl(), {
      token: state.token,
      refreshToken: state.refreshToken,
    });
  }
});
