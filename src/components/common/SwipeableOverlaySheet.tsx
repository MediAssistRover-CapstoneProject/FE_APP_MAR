import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  PanResponderGestureState,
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
  computeDismissExitDurationMs,
  shouldClaimBodyPullDownAtTop,
  shouldClaimHeaderSwipeDown,
  shouldDismissSheetOnRelease,
} from './swipeDismissHelper';

export interface SwipeableSheetRenderHelpers {
  /** Gắn vào <ScrollView onScroll={onScroll} scrollEventThrottle={16} bounces={false} /> để kéo xuống từ đầu danh sách đóng mượt */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Gắn vào thanh nắm (pill handle) tùy biến để bắt dính tức thì ở 0ms ngay khi chạm */
  handlePanHandlers: ViewProps;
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

// Đường cong chuẩn iOS Sheet / Drawer (cubic-bezier(0.32, 0.72, 0, 1))
const DRAWER_EASE_OUT = Easing.bezier(0.32, 0.72, 0, 1);
// Đường cong thoát khớp vận tốc ngón tay khi người dùng vuốt thả
const GESTURE_EXIT_EASE = Easing.out(Easing.cubic);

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
  const fallbackExitY = Math.max(420, Math.round(windowHeight * 0.85));

  const [rendered, setRendered] = useState(visible);
  const [reduceMotion, setReduceMotion] = useState(false);

  // Duy nhất 1 Animated.Value điều khiển vị trí Y và suy diễn nội suy độ mờ nền trực tiếp trên Native UI Thread
  const sheetTranslateY = useRef(new Animated.Value(visible ? 0 : fallbackExitY)).current;
  const reduceMotionOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;

  const liveTranslateYRef = useRef(visible ? 0 : fallbackExitY);
  const measuredHeightRef = useRef<number>(0);
  const gestureBaseYRef = useRef<number>(0);
  const gestureOriginDyRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);

  const scrollOffsetYRef = useRef(0);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const dismissEnabledRef = useRef(dismissEnabled);
  const reduceMotionRef = useRef(reduceMotion);
  const fallbackExitYRef = useRef(fallbackExitY);

  onCloseRef.current = onClose;
  dismissEnabledRef.current = dismissEnabled;
  reduceMotionRef.current = reduceMotion;
  fallbackExitYRef.current = fallbackExitY;

  // Theo dõi vị trí thực tế của sheet để bắt dính mượt ngay cả khi người dùng chạm giữa lúc đang đàn hồi
  useEffect(() => {
    const subId = sheetTranslateY.addListener(({ value }) => {
      liveTranslateYRef.current = value;
    });
    return () => {
      sheetTranslateY.removeListener(subId);
    };
  }, [sheetTranslateY]);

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

  const getTargetExitY = useCallback((): number => {
    if (variant === 'center') {
      return Math.max(260, Math.round(windowHeight * 0.58));
    }
    const measured = measuredHeightRef.current;
    if (measured > 80) {
      return Math.round(measured + 44);
    }
    return fallbackExitYRef.current;
  }, [variant, windowHeight]);

  // Nội suy độ mờ nền thuần Native UI Thread (không tốn thêm cầu nối JS -> Native khi kéo tay)
  const nativeBackdropOpacity = useMemo(
    () =>
      sheetTranslateY.interpolate({
        inputRange: [-120, 0, Math.max(240, Math.round(windowHeight * 0.6))],
        outputRange: [1, 1, 0],
        extrapolate: 'clamp',
      }),
    [sheetTranslateY, windowHeight]
  );

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      isDraggingRef.current = false;
      scrollOffsetYRef.current = 0;
      setRendered(true);

      if (reduceMotionRef.current) {
        sheetTranslateY.setValue(0);
        reduceMotionOpacity.setValue(0);
        Animated.timing(reduceMotionOpacity, {
          toValue: 1,
          duration: 130,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start();
        return;
      }

      const entryY = variant === 'center' ? 56 : getTargetExitY();
      sheetTranslateY.stopAnimation();
      sheetTranslateY.setValue(entryY);
      liveTranslateYRef.current = entryY;

      Animated.spring(sheetTranslateY, {
        toValue: 0,
        stiffness: 340,
        damping: 32,
        mass: 0.9,
        restDisplacementThreshold: 0.5,
        restSpeedThreshold: 2,
        useNativeDriver: true,
      }).start();
      return;
    }

    if (!rendered || closingRef.current) return;

    closingRef.current = true;
    isDraggingRef.current = false;

    if (reduceMotionRef.current) {
      Animated.timing(reduceMotionOpacity, {
        toValue: 0,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        closingRef.current = false;
        setRendered(false);
      });
      return;
    }

    const exitY = getTargetExitY();
    Animated.timing(sheetTranslateY, {
      toValue: exitY,
      duration: 195,
      easing: DRAWER_EASE_OUT,
      useNativeDriver: true,
    }).start(() => {
      closingRef.current = false;
      setRendered(false);
    });
  }, [visible, rendered, variant, getTargetExitY, sheetTranslateY, reduceMotionOpacity]);

  const animateDismissAndClose = useCallback(
    (releaseVy = 0) => {
      if (!dismissEnabledRef.current || closingRef.current) return;
      closingRef.current = true;
      isDraggingRef.current = false;
      Keyboard.dismiss();

      if (reduceMotionRef.current) {
        Animated.timing(reduceMotionOpacity, {
          toValue: 0,
          duration: 110,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start(() => {
          closingRef.current = false;
          setRendered(false);
          onCloseRef.current();
        });
        return;
      }

      const exitY = getTargetExitY();
      const currentY = liveTranslateYRef.current;
      const duration = computeDismissExitDurationMs({
        currentTranslateY: currentY,
        targetExitY: exitY,
        vy: releaseVy,
        reduceMotion: false,
      });

      Animated.timing(sheetTranslateY, {
        toValue: exitY,
        duration,
        easing: releaseVy > 0.35 ? GESTURE_EXIT_EASE : DRAWER_EASE_OUT,
        useNativeDriver: true,
      }).start(() => {
        closingRef.current = false;
        setRendered(false);
        onCloseRef.current();
      });
    },
    [getTargetExitY, sheetTranslateY, reduceMotionOpacity]
  );

  const snapBackToOpen = useCallback(
    (releaseVyPxPerMs = 0) => {
      isDraggingRef.current = false;
      if (reduceMotionRef.current) {
        sheetTranslateY.setValue(0);
        reduceMotionOpacity.setValue(1);
        return;
      }
      // Chuyển vận tốc ngón tay từ px/ms (PanResponder) sang px/s (Animated.spring) để liền mạch quán tính
      const velocityPxPerSec = Math.max(-2400, Math.min(2400, releaseVyPxPerMs * 1000));
      Animated.spring(sheetTranslateY, {
        toValue: 0,
        velocity: velocityPxPerSec,
        stiffness: 380,
        damping: 28,
        mass: 0.85,
        restDisplacementThreshold: 0.5,
        restSpeedThreshold: 2,
        useNativeDriver: true,
      }).start();
    },
    [sheetTranslateY, reduceMotionOpacity]
  );

  const handlePanGrant = useCallback(
    (_: unknown, gestureState: PanResponderGestureState) => {
      if (!dismissEnabledRef.current || closingRef.current) return;
      isDraggingRef.current = true;
      sheetTranslateY.stopAnimation((stoppedValue) => {
        liveTranslateYRef.current = stoppedValue;
      });
      gestureBaseYRef.current = Math.max(0, liveTranslateYRef.current);
      // Khử hoàn toàn độ giật khung hình đầu tiên (bước nhảy từ 0 -> ngưỡng kích hoạt 4..6px)
      gestureOriginDyRef.current = gestureState.dy;
    },
    [sheetTranslateY]
  );

  const handlePanMove = useCallback(
    (_: unknown, gestureState: PanResponderGestureState) => {
      if (!dismissEnabledRef.current || closingRef.current) return;
      if (!isDraggingRef.current) {
        isDraggingRef.current = true;
        gestureBaseYRef.current = Math.max(0, liveTranslateYRef.current);
        gestureOriginDyRef.current = gestureState.dy;
      }
      const effectiveDy = gestureState.dy - gestureOriginDyRef.current;
      const nextY = clampSheetDragTranslateY(
        effectiveDy,
        undefined,
        gestureBaseYRef.current
      );
      liveTranslateYRef.current = nextY;
      sheetTranslateY.setValue(nextY);
    },
    [sheetTranslateY]
  );

  const handlePanRelease = useCallback(
    (_: unknown, gestureState: PanResponderGestureState) => {
      if (closingRef.current) return;
      const effectiveDy =
        gestureBaseYRef.current + (gestureState.dy - gestureOriginDyRef.current);
      isDraggingRef.current = false;

      if (
        shouldDismissSheetOnRelease({
          dy: effectiveDy,
          vy: gestureState.vy,
          sheetHeightPx: measuredHeightRef.current || undefined,
          enabled: dismissEnabledRef.current,
        })
      ) {
        animateDismissAndClose(gestureState.vy);
      } else {
        snapBackToOpen(gestureState.vy);
      }
    },
    [animateDismissAndClose, snapBackToOpen]
  );

  const handlePanTerminate = useCallback(
    (_: unknown, gestureState: PanResponderGestureState) => {
      if (closingRef.current) return;
      snapBackToOpen(gestureState.vy);
    },
    [snapBackToOpen]
  );

  // 1. PanResponder cho thanh nắm ngang (pill handle): bắt dính tức thì ở 0ms ngay khi chạm ngón tay
  const handlePillPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () =>
          dismissEnabledRef.current && !closingRef.current,
        onMoveShouldSetPanResponder: () =>
          dismissEnabledRef.current && !closingRef.current,
        onMoveShouldSetPanResponderCapture: () =>
          dismissEnabledRef.current && !closingRef.current,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: handlePanGrant,
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanRelease,
        onPanResponderTerminate: handlePanTerminate,
      }),
    [handlePanGrant, handlePanMove, handlePanRelease, handlePanTerminate]
  );

  // 2. PanResponder cho vùng tiêu đề / thanh tab: cho phép bấm nút bình thường, nhưng vuốt dọc là bắt dính ngay
  const headerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          shouldClaimHeaderSwipeDown(g.dx, g.dy, dismissEnabledRef.current && !closingRef.current),
        onMoveShouldSetPanResponderCapture: (_, g) =>
          shouldClaimHeaderSwipeDown(g.dx, g.dy, dismissEnabledRef.current && !closingRef.current),
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: handlePanGrant,
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanRelease,
        onPanResponderTerminate: handlePanTerminate,
      }),
    [handlePanGrant, handlePanMove, handlePanRelease, handlePanTerminate]
  );

  // 3. PanResponder cho thân Sheet: khi ScrollView ở đầu danh sách (scrollOffsetY <= 3), kéo xuống chuyển mượt sang kéo Sheet
  // và khóa giữ cử chỉ (onPanResponderTerminationRequest: false) để ScrollView không bao giờ cướp lại giữa chừng!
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
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: handlePanGrant,
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanRelease,
        onPanResponderTerminate: handlePanTerminate,
      }),
    [handlePanGrant, handlePanMove, handlePanRelease, handlePanTerminate]
  );

  const handleInnerScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetYRef.current = Math.max(0, event.nativeEvent.contentOffset.y || 0);
  }, []);

  const handleSheetLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) {
      measuredHeightRef.current = h;
    }
  }, []);

  const requestDismiss = useCallback(() => {
    animateDismissAndClose(0);
  }, [animateDismissAndClose]);

  const renderHelpers = useMemo<SwipeableSheetRenderHelpers>(
    () => ({
      onScroll: handleInnerScroll,
      handlePanHandlers: handlePillPanResponder.panHandlers,
      headerPanHandlers: headerPanResponder.panHandlers,
      requestDismiss,
    }),
    [
      handleInnerScroll,
      handlePillPanResponder.panHandlers,
      headerPanResponder.panHandlers,
      requestDismiss,
    ]
  );

  if (!rendered) return null;

  const effectiveShowHandle = showHandle ?? variant === 'bottom';
  const activeBackdropOpacity = reduceMotion ? reduceMotionOpacity : nativeBackdropOpacity;

  const sheetNode = (
    <Animated.View
      onLayout={handleSheetLayout}
      {...bodyPanResponder.panHandlers}
      style={[
        variant === 'bottom' ? styles.bottomSheetBase : styles.centerDialogBase,
        sheetStyle,
        {
          opacity: reduceMotion ? reduceMotionOpacity : 1,
          transform: [{ translateY: sheetTranslateY }],
        },
      ]}
    >
      {effectiveShowHandle && (
        <View
          {...handlePillPanResponder.panHandlers}
          hitSlop={{ top: 14, bottom: 12, left: 48, right: 48 }}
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
          animateDismissAndClose(0);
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
              opacity: activeBackdropOpacity,
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (dismissEnabledRef.current) {
                animateDismissAndClose(0);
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
    flex: 1,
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
    minHeight: 26,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 8,
  },
  dragHandlePill: {
    width: 32,
    height: 4,
    borderRadius: 999,
  },
});
