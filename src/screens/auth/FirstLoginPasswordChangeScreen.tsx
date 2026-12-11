import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AlertCircle, ArrowLeft, Check, Circle, LogOut, UserRound } from 'lucide-react-native';
import { Alert } from '../../components/common/AppAlert';
import { RootStackParamList } from '../../types/navigation';
import { Colors } from '../../constants/theme';
import { useAuthStore } from '../../store/useAuthStore';
import { authStyles, AuthAction, AuthField, StaffAuthLayout } from './StaffAuthLayout';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'FirstLoginPasswordChange'>;
type ScreenRouteProp = RouteProp<RootStackParamList, 'FirstLoginPasswordChange'>;

export const FirstLoginPasswordChangeScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<ScreenRouteProp>();

  const [isActivation] = useState(() => useAuthStore.getState().mustChangePassword);
  const initialUsername = route.params?.username || '';
  const { changePassword, login, logout, isLoading, error: storeError, clearError } = useAuthStore();

  const [accountUsername, setAccountUsername] = useState(initialUsername);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Tiêu chuẩn kiểm tra
  const hasUsername = accountUsername.trim().length > 0;
  const hasMinLength = newPassword.length >= 8;
  const isDifferentFromCurrent = newPassword.length > 0 && newPassword !== currentPassword;
  const isMatchingConfirm = confirmPassword.length > 0 && newPassword === confirmPassword;
  const hasMixedChars = /[0-9]/.test(newPassword) && /[a-zA-Z]/.test(newPassword);

  // Đánh giá mức độ bảo mật
  const getPasswordStrength = () => {
    if (!newPassword) return { score: 0, text: 'Chưa nhập', color: '#94A3B8' };
    if (newPassword.length < 8) return { score: 1, text: 'Quá ngắn', color: '#EF4444' };
    if (!hasMixedChars) return { score: 2, text: 'Trung bình', color: '#F59E0B' };
    if (newPassword.length >= 10 && /[!@#$%^&*(),.?":{}|<>]/.test(newPassword)) {
      return { score: 4, text: 'Rất mạnh', color: '#059669' };
    }
    return { score: 3, text: 'Mạnh', color: '#10B981' };
  };

  const strength = getPasswordStrength();

  const handleLogout = async () => {
    Alert.alert(
      'Hủy kích hoạt tài khoản?',
      'Bạn chưa hoàn thành đổi mật khẩu lần đầu. Bạn sẽ không thể sử dụng ứng dụng cho đến khi cập nhật mật khẩu mới.',
      [
        { text: 'Tiếp tục đổi', style: 'cancel' },
        {
          text: 'Đăng xuất',
          style: 'destructive',
          onPress: async () => {
            await logout();
            navigation.reset({
              index: 0,
              routes: [{ name: 'Login' }],
            });
          },
        },
      ]
    );
  };

  const handleSubmit = async () => {
    setErrorMessage('');
    clearError();

    const cleanUsername = accountUsername.trim();
    if (!cleanUsername) {
      setErrorMessage('Vui lòng nhập tên tài khoản của bạn.');
      return;
    }
    if (!currentPassword) {
      setErrorMessage('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (!hasMinLength) {
      setErrorMessage('Mật khẩu mới phải có tối thiểu 8 ký tự.');
      return;
    }
    if (!isDifferentFromCurrent) {
      setErrorMessage('Mật khẩu mới phải khác mật khẩu hiện tại.');
      return;
    }
    if (!isMatchingConfirm) {
      setErrorMessage('Xác nhận mật khẩu mới không trùng khớp.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (!useAuthStore.getState().mustChangePassword || initialUsername !== cleanUsername) {
        const loggedIn = await login(cleanUsername, currentPassword);
        if (!loggedIn) {
          setErrorMessage(useAuthStore.getState().error || 'Hãy kiểm tra tài khoản và mật khẩu hiện tại.');
          return;
        }
      }

      // 2. Gọi API đổi mật khẩu (PUT /api/v1/auth/change-password)
      const changed = await changePassword(currentPassword, newPassword);
      if (!changed) {
        setErrorMessage(useAuthStore.getState().error || 'Không thể đổi mật khẩu. Vui lòng thử lại.');
        return;
      }

      // 3. Đăng nhập lại với mật khẩu mới để cấp token hoàn chỉnh không còn cờ mustChangePassword
      const reLoggedIn = await login(cleanUsername, newPassword);
      if (reLoggedIn) {
        Alert.alert(
          isActivation ? 'Kích hoạt tài khoản thành công' : 'Đã đổi mật khẩu',
          isActivation ? 'Bạn có thể bắt đầu ca trực bằng mật khẩu mới.' : 'Mật khẩu đăng nhập của bạn đã được cập nhật.',
          [
            {
              text: 'Bắt đầu sử dụng',
              onPress: () => {
                navigation.replace('MainTabs', { screen: 'Home' });
              },
            },
          ]
        );
      } else {
        Alert.alert(
          'Đổi mật khẩu thành công',
          'Mật khẩu mới đã được cập nhật. Vui lòng đăng nhập lại.',
          [
            {
              text: 'Đăng nhập',
              onPress: () => {
                navigation.reset({
                  index: 0,
                  routes: [{ name: 'Login' }],
                });
              },
            },
          ]
        );
      }
    } catch {
      setErrorMessage('Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const busy = isSubmitting || isLoading;
  const canSubmit = hasUsername && !!currentPassword && hasMinLength && isDifferentFromCurrent && isMatchingConfirm;
  const onBack = () => {
    if (busy) return;
    if (isActivation) void handleLogout();
    else if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace('MainTabs', { screen: 'Home' });
  };
  const criteria = [
    { label: 'Ít nhất 8 ký tự', met: hasMinLength },
    { label: 'Khác mật khẩu hiện tại', met: isDifferentFromCurrent },
    { label: 'Hai lần nhập mật khẩu mới khớp nhau', met: isMatchingConfirm },
  ];

  return (
    <StaffAuthLayout onBack={onBack} title={isActivation ? 'Kích hoạt tài khoản' : 'Đổi mật khẩu'}
      description={isActivation ? 'Đặt mật khẩu mới để vào ca trực.' : 'Cập nhật mật khẩu đăng nhập của bạn.'}>
      {(errorMessage || storeError) ? (
        <View style={authStyles.error} accessibilityLiveRegion="polite">
          <AlertCircle size={17} color={Colors.danger} />
          <Text style={authStyles.errorText}>{errorMessage || storeError}</Text>
        </View>
      ) : null}
      <View style={authStyles.panel}>
        <AuthField label="Tên tài khoản" value={accountUsername} onChangeText={setAccountUsername}
          icon={UserRound} autoComplete="username" placeholder="Nhập tên tài khoản" />
        <AuthField label={isActivation ? 'Mật khẩu tạm thời' : 'Mật khẩu hiện tại'}
          placeholder={isActivation ? 'Nhập mật khẩu tạm thời' : 'Nhập mật khẩu hiện tại'}
          value={currentPassword} onChangeText={setCurrentPassword} password autoComplete="current-password" />
        <AuthField label="Mật khẩu mới" placeholder="Ít nhất 8 ký tự" value={newPassword}
          onChangeText={setNewPassword} password autoComplete="new-password" />
        {!!newPassword && (
          <View style={styles.strength}>
            <View style={styles.bars}>
              {[1, 2, 3, 4].map((level) => (
                <View key={level} style={[styles.bar, level <= strength.score && { backgroundColor: strength.color }]} />
              ))}
            </View>
            <Text style={styles.strengthLabel}>{strength.text}</Text>
          </View>
        )}
        <AuthField label="Nhập lại mật khẩu mới" placeholder="Nhập lại mật khẩu" value={confirmPassword}
          onChangeText={setConfirmPassword} password autoComplete="new-password" returnKeyType="done"
          onSubmitEditing={() => { if (canSubmit && !busy) void handleSubmit(); }} />
      </View>
      <View style={styles.criteria}>
        {criteria.map(({ label, met }) => (
          <View key={label} style={styles.criterion}>
            {met ? <Check size={14} color={Colors.success} /> : <Circle size={10} color={Colors.textSecondary} />}
            <Text style={[styles.criterionLabel, met && styles.valid]}>{label}</Text>
          </View>
        ))}
      </View>
      <AuthAction label={isActivation ? 'Kích hoạt tài khoản' : 'Đổi mật khẩu'}
        icon={Check} onPress={handleSubmit} busy={busy} disabled={!canSubmit} />
      <AuthAction label={isActivation ? 'Hủy và đăng xuất' : 'Quay lại'}
        icon={isActivation ? LogOut : ArrowLeft} onPress={onBack} disabled={busy} secondary />
    </StaffAuthLayout>
  );
};

const styles = StyleSheet.create({
  strength: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -4 },
  bars: { flex: 1, flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: Colors.border },
  strengthLabel: { fontSize: 11, color: Colors.textSecondary, fontWeight: '600' },
  criteria: { padding: 12, gap: 5, borderRadius: 10, backgroundColor: Colors.primaryLight },
  criterion: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  criterionLabel: { flex: 1, color: Colors.textSecondary, fontSize: 12, lineHeight: 17 },
  valid: { color: Colors.successText },
});
