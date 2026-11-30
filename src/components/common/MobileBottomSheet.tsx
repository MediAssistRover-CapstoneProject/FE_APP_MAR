/**
 * MobileBottomSheet.tsx
 * Container Bottom Sheet chuẩn phong cách Mobile:
 * - Trượt từ đáy màn hình lên, bo tròn góc trên 24dp.
 * - Hỗ trợ dùng tay kéo xuống để đóng (swipe-to-dismiss) hoặc chạm ra vùng tối bên ngoài để đóng.
 * - Header gồm thanh nắm kéo, tiêu đề (font 18/26), phụ đề và nút đóng (touch target 48dp).
 */
import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { X } from 'lucide-react-native';
import { Colors, BorderRadius, Shadows } from '../../constants/theme';
import {
  SwipeableOverlaySheet,
  SwipeableSheetRenderHelpers,
} from './SwipeableOverlaySheet';

export interface MobileBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children:
    | React.ReactNode
    | ((helpers: SwipeableSheetRenderHelpers) => React.ReactNode);
  maxHeight?: string | number;
  dismissEnabled?: boolean;
}

export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  visible,
  onClose,
  title,
  subtitle,
  children,
  maxHeight = '88%',
  dismissEnabled = true,
}) => {
  return (
    <SwipeableOverlaySheet
      visible={visible}
      onClose={onClose}
      dismissEnabled={dismissEnabled}
      variant="bottom"
      backdropColor="rgba(0, 0, 0, 0.45)"
      showHandle
      handleColor="#D4D4D8"
      keyboardAvoiding
      sheetStyle={[styles.sheetContainer, { maxHeight: maxHeight as any }]}
    >
      {(helpers) => (
        <>
          {/* Header hỗ trợ kéo xuống trực tiếp để đóng */}
          <View {...helpers.headerPanHandlers} style={styles.header}>
            <View style={styles.titleCol}>
              <Text style={styles.title}>{title}</Text>
              {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={helpers.requestDismiss}
              disabled={!dismissEnabled}
              accessibilityLabel="Đóng"
              accessibilityRole="button"
              activeOpacity={0.7}
            >
              <X size={20} color={Colors.hero} />
            </TouchableOpacity>
          </View>

          {/* Body */}
          <View style={styles.body}>
            {typeof children === 'function' ? children(helpers) : children}
          </View>
        </>
      )}
    </SwipeableOverlaySheet>
  );
};

const styles = StyleSheet.create({
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: BorderRadius.hero, // 24dp
    borderTopRightRadius: BorderRadius.hero, // 24dp
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    paddingHorizontal: 20,
    ...Shadows.floating,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F4F4F5',
  },
  titleCol: {
    flex: 1,
    paddingRight: 12,
  },
  title: {
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: '#71717A',
    marginTop: 2,
  },
  closeBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#F4F4F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    marginTop: 12,
  },
});
