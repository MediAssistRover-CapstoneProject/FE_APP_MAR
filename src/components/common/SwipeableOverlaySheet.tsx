import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  ViewProps,
  ViewStyle,
} from 'react-native';
import {
  clampSheetDragTranslateY,
  shouldClaimBodyPullDownAtTop,
  shouldClaimHeaderSwipeDown,
  shouldDismissSheetOnRelease,
} from './swipeDismissHelper';

export interface SwipeableSheetRenderHelpers {
  /** Gắn vào <ScrollView onScroll={onScroll} scrollEventThrottle={16} bounces={false} /> để kéo xuống từ đầu danh sách cũng đóng được sheet */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Gắn vào vùng tiêu đề / header của sheet để chạm kéo xuống ở bất kỳ thời điểm nào cũng đóng mượt */
  headerPanHandlers: ViewProps;
  /** Thực hiện hiệu ứng trượt xuống rồi gọi onClose */
  requestDismiss: () => void;
}

export interface SwipeableOverlaySheetProps {
  visible: boolean;
  onClose: () => void;
  /** Tắt tạm thời thao tác đóng khi đang gửi API quan trọng */
  dismissEnabled?: boolean;
  /** 'bottom' cho Bottom Sheet trượt từ đáy, 'center' cho hộp thoại nổi giữa màn hình */
  variant?: 'bottom' | 'center';
  backdropColor?: string;
  sheetStyle?: StyleProp<ViewStyle>;
  wrapperStyle?: StyleProp<ViewStyle>;
  /** Tự động vẽ thanh nắm ngang (pill handle) ở mép trên của sheet */
  showHandle?: boolean;
  handleColor?: string;
  keyboardAvoiding?: boolean;
  children:
    | React.ReactNode
    | ((helpers: SwipeableSheetRenderHelpers) => React.ReactNode);
}

// Đường cong chuẩn iOS drawer theo hướng dẫn thiết kế chuyển động (cubic-bezier(0.32, 0.72, 0, 1))
const DRAWER_EASE_OUT = Easing.bezier(0.32, 0.72, 0, 1);

export const SwipeableOverlaySheet: React.FC<SwipeableOverlaySheetProps> = ({
  visible,
  onClose,
  dismissEnabled = true,
  variant = 'bottom',
  backdropColor = 'rgba(15, 23, 42, 0.52)',
  sheetStyle,
  wrapperStyle,
  showHandle,
  handleColor = '#CBD5E1',
  keyboardAvoiding = false,
  children,
}) => {
  const { height: windowHeight } = useWindowDimensions();
  const offscreenY = Math.max(480, Math.round(windowHeight * 0.92));

  const [rendered, setRendered] = useState(visible);
  const [reduceMotion, setReduceMotion] = useState(false);

  const translateY = useRef(new Animated.Value(visible ? 0 : offscreenY)).current;
  const backdropProgress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  const scrollOffsetYRef = useRef(0);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const dismissEnabledRef = useRef(dismissEnabled);
  const reduceMotionRef = useRef(reduceMotion);
  const offscreenYRef = useRef(offscreenY);

  onCloseRef.current = onClose;
  dismissEnabledRef.current = dismissEnabled;
  reduceMotionRef.current = reduceMotion;
  offscreenYRef.current = offscreenY;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      scrollOffsetYRef.current = 0;
      setRendered(true);

      const startY = reduceMotionRef.current ? 0 : variant === 'center' ? 36 : offscreenYRef.current;
      translateY.setValue(startY);
      backdropProgress.setValue(0);

      Animated.parallel([
        Animated.timing(translateY, {
          toValue: 0,
          duration: reduceMotionRef.current ? 120 : 240,
          easing: DRAWER_EASE_OUT,
          useNativeDriver: true,
        }),
        Animated.timing(backdropProgress, {
          toValue: 1,
          duration: reduceMotionRef.current ? 120 : 210,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (!rendered) return;

    closingRef.current = true;
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: reduceMotionRef.current ? 0 : variant === 'center' ? 48 : offscreenYRef.current,
        duration: reduceMotionRef.current ? 110 : 185,
        easing: DRAWER_EASE_OUT,
        useNativeDriver: true,
      }),
      Animated.timing(backdropProgress, {
        toValue: 0,
        duration: reduceMotionRef.current ? 110 : 175,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(() => {
      closingRef.current = false;
      setRendered(false);
    });
  }, [visible, rendered, variant, translateY, backdropProgress]);

  const animateDismissAndClose = useCallback(() => {
    if (!dismissEnabledRef.current || closingRef.current) return;
    closingRef.current = true;
    Keyboard.dismiss();

    Animated.parallel([
      Animated.timing(translateY, {
        toValue: reduceMotionRef.current ? 0 : offscreenYRef.current,
        duration: reduceMotionRef.current ? 110 : 190,
        easing: DRAWER_EASE_OUT,
        useNativeDriver: true,
      }),
      Animated.timing(backdropProgress, {
        toValue: 0,
        duration: reduceMotionRef.current ? 110 : 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(() => {
      closingRef.current = false;
      setRendered(false);
      onCloseRef.current();
    });
  }, [translateY, backdropProgress]);

  const snapBackToOpen = useCallback(
    (vy = 0) => {
      if (reduceMotionRef.current) {
        translateY.setValue(0);
        backdropProgress.setValue(1);
        return;
      }
      Animated.parallel([
        Animated.spring(translateY, {
          toValue: 0,
          velocity: vy,
          tension: 125,
          friction: 15,
          useNativeDriver: true,
        }),
        Animated.timing(backdropProgress, {
          toValue: 1,
          duration: 160,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [translateY, backdropProgress]
  );

  const handlePanMove = useCallback(
    (_: unknown, gestureState: { dy: number }) => {
      if (!dismissEnabledRef.current || closingRef.current) return;
      const clampedY = clampSheetDragTranslateY(gestureState.dy);
      translateY.setValue(clampedY);
      const progress = Math.max(
        0.15,
        1 - Math.max(0, clampedY) / Math.max(260, offscreenYRef.current * 0.7)
      );
      backdropProgress.setValue(progress);
    },
    [translateY, backdropProgress]
  );

  const handlePanRelease = useCallback(
    (_: unknown, gestureState: { dy: number; vy: number }) => {
      if (closingRef.current) return;
      if (
        shouldDismissSheetOnRelease({
          dy: gestureState.dy,
          vy: gestureState.vy,
          enabled: dismissEnabledRef.current,
        })
      ) {
        animateDismissAndClose();
      } else {
        snapBackToOpen(gestureState.vy);
      }
    },
    [animateDismissAndClose, snapBackToOpen]
  );

  // PanResponder cho thanh nắm (drag handle) & vùng tiêu đề: luôn ưu tiên kéo xuống đóng sheet
  const headerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          shouldClaimHeaderSwipeDown(g.dx, g.dy, dismissEnabledRef.current && !closingRef.current),
        onMoveShouldSetPanResponderCapture: (_, g) =>
          shouldClaimHeaderSwipeDown(g.dx, g.dy, dismissEnabledRef.current && !closingRef.current),
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanRelease,
        onPanResponderTerminate: (_, g) => snapBackToOpen(g.vy),
      }),
    [handlePanMove, handlePanRelease, snapBackToOpen]
  );

  // PanResponder cho toàn bộ thân sheet:
  // - Vùng không cuộn: kéo xuống là đóng mượt ngay.
  // - Vùng có ScrollView đang ở đỉnh (scrollOffsetY <= 2): kéo xuống (dy > 0) tự động chuyển sang kéo đóng sheet!
  const bodyPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          shouldClaimBodyPullDownAtTop({
            dx: g.dx,
            dy: g.dy,
            scrollOffsetY: scrollOffsetYRef.current,
            enabled: dismissEnabledRef.current && !closingRef.current,
          }),
        onMoveShouldSetPanResponderCapture: (_, g) =>
          shouldClaimBodyPullDownAtTop({
            dx: g.dx,
            dy: g.dy,
            scrollOffsetY: scrollOffsetYRef.current,
            enabled: dismissEnabledRef.current && !closingRef.current,
          }),
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanRelease,
        onPanResponderTerminate: (_, g) => snapBackToOpen(g.vy),
      }),
    [handlePanMove, handlePanRelease, snapBackToOpen]
  );

  const handleInnerScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetYRef.current = Math.max(0, event.nativeEvent.contentOffset.y || 0);
  }, []);

  const renderHelpers = useMemo<SwipeableSheetRenderHelpers>(
    () => ({
      onScroll: handleInnerScroll,
      headerPanHandlers: headerPanResponder.panHandlers,
      requestDismiss: animateDismissAndClose,
    }),
    [handleInnerScroll, headerPanResponder.panHandlers, animateDismissAndClose]
  );

  if (!rendered) return null;

  const effectiveShowHandle = showHandle ?? variant === 'bottom';

  const sheetNode = (
    <Animated.View
      {...bodyPanResponder.panHandlers}
      style={[
        variant === 'bottom' ? styles.bottomSheetBase : styles.centerDialogBase,
        sheetStyle,
        {
          opacity: reduceMotion ? backdropProgress : 1,
          transform: [{ translateY }],
        },
      ]}
    >
      {effectiveShowHandle && (
        <View
          {...headerPanResponder.panHandlers}
          style={styles.dragHandleHitArea}
          accessibilityRole="button"
          accessibilityLabel="Kéo xuống để đóng"
        >
          <View style={[styles.dragHandlePill, { backgroundColor: handleColor }]} />
        </View>
      )}
      {typeof children === 'function' ? children(renderHelpers) : children}
    </Animated.View>
  );

  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      onRequestClose={() => {
        if (dismissEnabledRef.current) {
          animateDismissAndClose();
        }
      }}
    >
      <View
        style={[
          styles.overlayRoot,
          variant === 'center' ? styles.overlayCenter : styles.overlayBottom,
        ]}
      >
        <Animated.View
          pointerEvents="box-none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: backdropColor,
              opacity: backdropProgress,
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (dismissEnabledRef.current) {
                animateDismissAndClose();
              }
            }}
            accessibilityLabel="Chạm ra ngoài để đóng"
          />
        </Animated.View>

        {keyboardAvoiding ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            pointerEvents="box-none"
            style={[
              variant === 'bottom' ? styles.kbBottomWrapper : styles.kbCenterWrapper,
              wrapperStyle,
            ]}
          >
            {sheetNode}
          </KeyboardAvoidingView>
        ) : wrapperStyle ? (
          <View pointerEvents="box-none" style={wrapperStyle}>
            {sheetNode}
          </View>
        ) : (
          sheetNode
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlayRoot: {
    flex: 1,
  },
  overlayBottom: {
    justifyContent: 'flex-end',
  },
  overlayCenter: {
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  kbBottomWrapper: {
    width: '100%',
    justifyContent: 'flex-end',
  },
  kbCenterWrapper: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomSheetBase: {
    width: '100%',
  },
  centerDialogBase: {
    width: '100%',
  },
  dragHandleHitArea: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  dragHandlePill: {
    width: 42,
    height: 5,
    borderRadius: 999,
  },
});
