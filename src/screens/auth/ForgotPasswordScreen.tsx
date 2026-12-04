import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ArrowLeft, ShieldCheck } from 'lucide-react-native';
import { BorderRadius, Colors, Shadows, Spacing, Typography } from '../../constants/theme';
import { RootStackParamList } from '../../types/navigation';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'ForgotPassword'>;

export const ForgotPasswordScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={styles.backButton}
        onPress={() => navigation.goBack()}
        accessibilityRole="button"
        accessibilityLabel="Quay lại đăng nhập"
      >
        <ArrowLeft size={20} color={Colors.textPrimary} />
      </TouchableOpacity>

      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <ShieldCheck size={28} color={Colors.primaryBrand} />
        </View>
        <Text style={styles.title}>Cần đặt lại mật khẩu?</Text>
        <Text style={styles.body}>
          Liên hệ quản trị viên hoặc điều phối ca trực để được hỗ trợ. Ứng dụng chưa gửi mã khôi
          phục tự động.
        </Text>
        <TouchableOpacity
          style={styles.button}
          onPress={() => navigation.navigate('Login')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Quay lại đăng nhập</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.lg,
    backgroundColor: Colors.background,
  },
  backButton: {
    position: 'absolute',
    top: 48,
    left: Spacing.lg,
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: BorderRadius.pill,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
  },
  card: {
    padding: Spacing.xl,
    borderRadius: BorderRadius.hero,
    borderColor: Colors.border,
    borderWidth: 1,
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  iconWrap: {
    width: 56,
    height: 56,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: BorderRadius.lg,
    backgroundColor: Colors.primaryLight,
    marginBottom: Spacing.md,
  },
  title: {
    ...Typography.h2,
    color: Colors.textPrimary,
  },
  body: {
    ...Typography.bodySecondary,
    marginTop: Spacing.sm,
  },
  button: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.lg,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.actionSurface,
  },
  buttonText: {
    color: Colors.textInverse,
    fontSize: 14,
    fontWeight: '700',
  },
});
