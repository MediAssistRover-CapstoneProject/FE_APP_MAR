import { userMessage } from '../api/userMessage';
import { staffApi } from '../api/modules/staff.api';
import { create } from 'zustand';
import { authApi } from '../api/modules/auth.api';
import { apiClient } from '../api/client';
import { UserProfileResponse } from '../api/types';

interface AuthState {
  token: string | null;
  refreshToken: string | null;
  user: UserProfileResponse | null;
  mustChangePassword: boolean;
  isLoading: boolean;
  error: string | null;

  login: (username: string, password: string) => Promise<boolean>;
  fetchMe: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
  setSession: (token: string, user: UserProfileResponse) => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  token: null,
  refreshToken: null,
  user: null,
  mustChangePassword: false,
  isLoading: false,
  error: null,

  clearError: () => set({ error: null }),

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
        let meRes: UserProfileResponse | null = null;
        try {
          meRes = await authApi.getMe();
        } catch {
          const staffRes = await staffApi.getStaffMe();
          meRes = staffRes?.account || null;
        }
        if (!meRes?.accountId) {
          throw new Error('Không lấy được hồ sơ tài khoản từ máy chủ.');
        }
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
    await authApi.logout(refreshToken || undefined);
    set({ token: null, refreshToken: null, user: null, mustChangePassword: false });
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
