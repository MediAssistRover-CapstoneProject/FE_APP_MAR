import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  maxHeight?: ViewStyle['maxHeight'];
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
  const insets = useSafeAreaInsets();
  return (
    <SwipeableOverlaySheet
      visible={visible}
      onClose={onClose}
      dismissEnabled={dismissEnabled}
      variant="bottom"
      backdropColor="rgba(16, 39, 53, 0.38)"
      showHandle
      handleColor="#B7CBD5"
      keyboardAvoiding
      sheetStyle={[styles.sheetContainer, { maxHeight, paddingBottom: Math.max(16, insets.bottom) }]}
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
    backgroundColor: Colors.surface,
    borderTopLeftRadius: BorderRadius.hero,
    borderTopRightRadius: BorderRadius.hero,
    paddingHorizontal: 16,
    ...Shadows.floating,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  titleCol: {
    flex: 1,
    paddingRight: 12,
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: Colors.textMuted,
    marginTop: 2,
  },
  closeBtn: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flexShrink: 1,
    minHeight: 0,
    marginTop: 12,
  },
});
