import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ArrowLeft, ShieldCheck } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { RootStackParamList } from '../../types/navigation';
import { authStyles, AuthAction, StaffAuthLayout } from './StaffAuthLayout';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'ForgotPassword'>;

export const ForgotPasswordScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const backToLogin = () => navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Login');

  return (
    <StaffAuthLayout title="Quên mật khẩu?" description="Yêu cầu hỗ trợ từ người phụ trách." onBack={backToLogin}>
      <View style={[authStyles.panel, styles.card]}>
        <ShieldCheck size={23} color={Colors.primary} />
        <View style={styles.copy}>
          <Text style={styles.heading}>Liên hệ quản trị viên</Text>
          <Text style={styles.description}>Bạn cũng có thể nhờ điều phối ca trực hỗ trợ cấp lại mật khẩu.</Text>
        </View>
      </View>
      <AuthAction label="Quay lại đăng nhập" icon={ArrowLeft} onPress={backToLogin} />
    </StaffAuthLayout>
  );
};

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start' },
  copy: { flex: 1, gap: 4 },
  heading: { fontSize: 15, fontWeight: '700', color: Colors.textPrimary },
  description: { fontSize: 13, lineHeight: 19, color: Colors.textSecondary },
});
