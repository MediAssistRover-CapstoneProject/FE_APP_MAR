import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button } from '../components/common/Button';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types/navigation';
import { LoginScreen } from '../screens/auth/LoginScreen';
import { ForgotPasswordScreen } from '../screens/auth/ForgotPasswordScreen';
import { FirstLoginPasswordChangeScreen } from '../screens/auth/FirstLoginPasswordChangeScreen';
import { MainNavigator } from './MainNavigator';
import { Colors } from '../constants/theme';
import { useAuthStore } from '../store/useAuthStore';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator() {
  const status = useAuthStore((state) => state.restoreStatus);
  const restoreSession = useAuthStore((state) => state.restoreSession);
  const logout = useAuthStore((state) => state.logout);
  const signedIn = useAuthStore((state) => Boolean(state.token && state.user && !state.mustChangePassword));

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  if (status !== 'ready') {
    return (
      <View style={styles.sessionStatus}>
        {status === 'unavailable' ? (
          <>
            <Text style={styles.message}>Chưa thể kết nối để xác thực phiên đăng nhập.</Text>
            <Button title="Thử lại" onPress={() => void restoreSession()} />
            <Button title="Đăng xuất" variant="ghost" onPress={() => void logout()} />
          </>
        ) : (
          <>
            <ActivityIndicator color={Colors.primaryBrand} />
            <Text style={styles.message}>Đang khôi phục phiên đăng nhập…</Text>
          </>
        )}
      </View>
    );
  }

  return (
    <Stack.Navigator
      initialRouteName={signedIn ? 'MainTabs' : 'Login'}
      screenOptions={{ headerShown: false, animation: 'slide_from_right' }}
    >
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <Stack.Screen
        name="FirstLoginPasswordChange"
        component={FirstLoginPasswordChangeScreen}
        options={{ gestureEnabled: false }}
      />
      <Stack.Screen name="MainTabs" component={MainNavigator} />
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  sessionStatus: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  message: { color: Colors.textPrimary, textAlign: 'center' },
});
