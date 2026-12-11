import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ArrowRight, AlertCircle, UserRound } from 'lucide-react-native';
import { RootStackParamList } from '../../types/navigation';
import { Colors } from '../../constants/theme';
import { useAuthStore } from '../../store/useAuthStore';
import { authStyles, AuthAction, AuthField, StaffAuthLayout } from './StaffAuthLayout';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Login'>;

export const LoginScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const { login, isLoading, error, clearError } = useAuthStore();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const validate = (): boolean => {
    let valid = true;
    if (!username.trim()) {
      setUsernameError('Vui lòng nhập tên tài khoản hoặc mã nhân viên');
      valid = false;
    } else {
      setUsernameError('');
    }

    if (!password) {
      setPasswordError('Vui lòng nhập mật khẩu');
      valid = false;
    } else if (password.length < 6) {
      setPasswordError('Mật khẩu tối thiểu 6 ký tự');
      valid = false;
    } else {
      setPasswordError('');
    }

    return valid;
  };

  const handleLogin = async () => {
    if (!validate()) return;
    clearError();

    const success = await login(username, password);
    if (success) {
      if (useAuthStore.getState().mustChangePassword) {
        setPassword('');
        navigation.replace('FirstLoginPasswordChange', {
          username: username.trim(),
        });
      } else {
        navigation.replace('MainTabs', { screen: 'Home' });
      }
    }
  };

  const handleForgotPassword = () => {
    navigation.navigate('ForgotPassword');
  };

  return (
    <StaffAuthLayout title="Đăng nhập ca trực" description="Dùng tài khoản nhân viên của bạn.">
      <View style={authStyles.panel}>
        {!!error && (
          <View accessibilityLiveRegion="polite" style={authStyles.error}>
            <AlertCircle size={17} color={Colors.danger} />
            <Text style={authStyles.errorText}>{error}</Text>
          </View>
        )}
        <AuthField label="Tên tài khoản hoặc mã nhân viên" placeholder="Nhập tên tài khoản"
          value={username} icon={UserRound} autoComplete="username" error={usernameError}
          onChangeText={(text) => { setUsername(text); if (usernameError) setUsernameError(''); }} />
        <AuthField label="Mật khẩu" placeholder="Nhập mật khẩu ca trực" password
          value={password} autoComplete="current-password" returnKeyType="go" error={passwordError}
          onSubmitEditing={() => { if (!isLoading) void handleLogin(); }}
          onChangeText={(text) => { setPassword(text); if (passwordError) setPasswordError(''); }} />
        <TouchableOpacity style={styles.recover} accessibilityRole="button" onPress={handleForgotPassword}>
          <Text style={styles.link}>Quên mật khẩu?</Text>
        </TouchableOpacity>
      </View>
      <AuthAction label="Vào ca trực" accessibilityLabel="Đăng nhập" icon={ArrowRight} trailingIcon
        onPress={handleLogin} busy={isLoading} />
    </StaffAuthLayout>
  );
};

const styles = StyleSheet.create({
  recover: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-end', marginTop: -6, marginBottom: -8 },
  link: { fontSize: 13, fontWeight: '700', color: Colors.primary },
});
