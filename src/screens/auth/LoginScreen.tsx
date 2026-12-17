import React, { useRef, useState } from 'react';
import {
  Dimensions, Keyboard, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TouchableOpacity, View, type TextInputInstance,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight, AlertCircle, LockKeyhole, UserRound } from 'lucide-react-native';
import { RootStackParamList } from '../../types/navigation';
import { Button } from '../../components/common/Button';
import { Colors } from '../../constants/theme';
import { useAuthStore } from '../../store/useAuthStore';
import { authStyles, AuthField } from './StaffAuthLayout';
import { LoginRobot } from './LoginRobot';
import { playStaffTone } from '../../utils/staffAudio';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Login'>;

export const LoginScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const { login, isLoading, error, clearError } = useAuthStore();
  const { top, bottom } = useSafeAreaInsets();
  const [height, setHeight] = useState(() => Dimensions.get('window').height);
  const [formHeight, setFormHeight] = useState(0);
  const usernameInput = useRef<TextInputInstance>(null);
  const passwordInput = useRef<TextInputInstance>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const handleLogin = async () => {
    if (useAuthStore.getState().isLoading) return;
    const name = username.trim();
    const nameError = name ? '' : 'Vui lòng nhập tên đăng nhập.';
    const secretError = !password ? 'Vui lòng nhập mật khẩu.'
      : password.length < 6 ? 'Mật khẩu cần ít nhất 6 ký tự.' : '';
    setUsernameError(nameError);
    setPasswordError(secretError);
    if (nameError || secretError) {
      if (Platform.OS === 'web') playStaffTone('error');
      const firstInvalid = nameError ? usernameInput : passwordInput;
      firstInvalid.current?.focus();
      return;
    }

    Keyboard.dismiss();
    if (!await login(name, password)) {
      if (Platform.OS === 'web') playStaffTone('error');
      return;
    }
    if (useAuthStore.getState().mustChangePassword) {
      setPassword('');
      navigation.replace('FirstLoginPasswordChange', { username: name });
    } else {
      navigation.replace('MainTabs', { screen: 'Home' });
    }
  };

  // Reserve room for the actual form, including scaled text and validation messages.
  const available = height - bottom;
  const compact = available < 720;
  const headerHeight = Math.min(344, available * 0.38, available - formHeight - 16);
  const showRobot = headerHeight >= 154;

  return (
    <KeyboardAvoidingView style={styles.screen} keyboardVerticalOffset={top}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, !showRobot && styles.centered, { paddingBottom: bottom + 16 }]}>
        {showRobot && (
          <View>
            <LoginRobot height={headerHeight} />
            <Text maxFontSizeMultiplier={1.2} style={[styles.brand, { top: headerHeight * 0.105 }, compact && styles.smallBrand]}>
              MediAssist<Text style={styles.brandAccent}> Staff</Text>
            </Text>
          </View>
        )}
        <View onLayout={({ nativeEvent }) => setFormHeight(nativeEvent.layout.height)}
          style={[styles.form, compact && styles.compactForm, showRobot && styles.sheet]}>
          {available >= 420 && (
            <View style={[styles.intro, compact && styles.compactIntro]}>
              <Text accessibilityRole="header" style={[styles.title, compact && styles.smallTitle]}>
                Chào mừng trở lại
              </Text>
              <Text style={styles.description}>Đăng nhập bằng tài khoản nhân viên.</Text>
            </View>
          )}
          {!!error && (
            <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={[authStyles.error, styles.alert]}>
              <AlertCircle size={18} color={Colors.danger} />
              <Text style={authStyles.errorText}>{error}</Text>
            </View>
          )}
          <View style={{ gap: compact ? 14 : 20 }}>
            <AuthField ref={usernameInput} label="Tên đăng nhập" placeholder="Nhập tên đăng nhập"
              large icon={UserRound} autoComplete="username" returnKeyType="next" submitBehavior="submit"
              onSubmitEditing={() => passwordInput.current?.focus()} editable={!isLoading}
              value={username} error={usernameError} onChangeText={(text) => {
                setUsername(text);
                if (usernameError) setUsernameError('');
                if (error) clearError();
              }} />
            <AuthField ref={passwordInput} label="Mật khẩu" placeholder="Nhập mật khẩu" password
              large icon={LockKeyhole} autoComplete="current-password" returnKeyType="go"
              onSubmitEditing={handleLogin} editable={!isLoading}
              value={password} error={passwordError} onChangeText={(text) => {
                setPassword(text);
                if (passwordError) setPasswordError('');
                if (error) clearError();
              }} />
          </View>
          <Button title="Đăng nhập" size="lg" loading={isLoading} onPress={handleLogin}
            style={[styles.submit, compact && styles.compactSubmit]}
            rightIcon={<ArrowRight size={20} color={Colors.textInverse} />} />
          <TouchableOpacity style={[styles.recover, compact && styles.compactRecover]} accessibilityRole="button"
            disabled={isLoading} onPress={() => navigation.navigate('ForgotPassword')}>
            <Text style={styles.link}>Quên mật khẩu?</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.surface },
  content: { flexGrow: 1, width: '100%', maxWidth: 480, alignSelf: 'center' },
  centered: { justifyContent: 'center' },
  brand: {
    position: 'absolute', alignSelf: 'center', fontSize: 23, lineHeight: 30,
    fontWeight: '700', letterSpacing: -0.7, color: Colors.textPrimary,
  },
  smallBrand: { fontSize: 19, lineHeight: 24 },
  brandAccent: { color: Colors.primary },
  form: { paddingHorizontal: 26, paddingTop: 32, backgroundColor: Colors.surface },
  compactForm: { paddingHorizontal: 22, paddingTop: 20 },
  sheet: { borderTopLeftRadius: 30, borderTopRightRadius: 30 },
  intro: { marginBottom: 28, gap: 6 },
  compactIntro: { marginBottom: 18, gap: 4 },
  title: { fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.7, color: Colors.textPrimary },
  smallTitle: { fontSize: 26, lineHeight: 34 },
  description: { fontSize: 15, lineHeight: 22, color: Colors.textSecondary },
  alert: { marginBottom: 16 },
  submit: { marginTop: 28, boxShadow: '0 5px 14px rgba(0, 95, 110, 0.16)' },
  compactSubmit: { marginTop: 18, paddingVertical: 12, minHeight: 52 },
  recover: { minHeight: 48, justifyContent: 'center', alignSelf: 'center', marginTop: 12, paddingHorizontal: 12 },
  compactRecover: { minHeight: 44, marginTop: 4 },
  link: { fontSize: 15, fontWeight: '600', color: Colors.primary },
});
