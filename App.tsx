import React, { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { RootNavigator } from './src/navigation/RootNavigator';
import { Colors } from './src/constants/theme';
import { WebUpdateNotice } from './src/components/common/WebUpdateNotice';
import { AppAlertHost } from './src/components/common/AppAlert';
import { installStaffAudio } from './src/utils/staffAudio';

function formatClockNow(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function WebPhoneFrame({ children }: { children: React.ReactNode }) {
  const { width, height } = useWindowDimensions();
  const [clock, setClock] = useState(formatClockNow);

  useEffect(() => {
    const timer = setInterval(() => {
      setClock(formatClockNow());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  if (!showDesktopFrame(width)) {
    return <>{children}</>;
  }

  const phoneWidth = 390;
  const phoneHeight = Math.min(844, Math.max(460, Math.round(height - 44)));

  return (
    <View style={styles.webBackdrop}>
      <View style={styles.phoneChassis}>
        {/* Nút cứng trang trí viền máy */}
        <View style={[styles.sideBtnLeft, { top: 108, height: 28 }]} pointerEvents="none" />
        <View style={[styles.sideBtnLeft, { top: 152, height: 48 }]} pointerEvents="none" />
        <View style={[styles.sideBtnLeft, { top: 212, height: 48 }]} pointerEvents="none" />
        <View style={[styles.sideBtnRight, { top: 172, height: 68 }]} pointerEvents="none" />

        <View style={[styles.phoneScreen, { width: phoneWidth, height: phoneHeight }]}>
          {/* Thanh trạng thái mô phỏng iPhone */}
          <View style={styles.phoneStatusBar} pointerEvents="none">
            <Text style={styles.phoneClock}>{clock}</Text>
            <View style={styles.dynamicIsland}>
              <View style={styles.islandCameraDot} />
            </View>
            <Text style={styles.phoneSignal}>5G · 100%</Text>
          </View>

          <View style={styles.phoneAppBody}>{children}</View>

          <View style={styles.homeIndicatorWrap} pointerEvents="none">
            <View style={styles.homeIndicator} />
          </View>
        </View>
      </View>
    </View>
  );
}

function showDesktopFrame(width: number) {
  return Platform.OS === 'web' && width >= 520 && typeof window !== 'undefined' &&
    !window.matchMedia?.('(pointer: coarse)').matches;
}

export default function App() {
  useEffect(() => {
    if (Platform.OS === 'web') return installStaffAudio();
  }, []);
  const { width, height } = useWindowDimensions();
  const isWebDesktopFrame = showDesktopFrame(width);
  const frameHeight = Math.min(844, Math.max(460, Math.round(height - 44)));

  return (
    <WebPhoneFrame>
      <SafeAreaProvider
        initialMetrics={
          isWebDesktopFrame
            ? {
                frame: { x: 0, y: 0, width: 390, height: frameHeight - 36 },
                insets: { top: 0, left: 0, right: 0, bottom: 12 },
              }
            : undefined
        }
      >
        <SafeAreaView
          style={styles.container}
          edges={isWebDesktopFrame ? ['left', 'right'] : ['top', 'left', 'right']}
        >
          <StatusBar style="dark" />
          {Platform.OS === 'web' && <WebUpdateNotice />}
          <NavigationContainer>
            <RootNavigator />
          </NavigationContainer>
          <AppAlertHost />
        </SafeAreaView>
      </SafeAreaProvider>
    </WebPhoneFrame>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.surface,
  },
  webBackdrop: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  phoneChassis: {
    position: 'relative',
    backgroundColor: '#111827',
    borderRadius: 50,
    padding: 11,
    borderWidth: 2,
    borderColor: '#334155',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.45,
    shadowRadius: 32,
    elevation: 16,
  },
  sideBtnLeft: {
    position: 'absolute',
    left: -5,
    width: 4,
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    backgroundColor: '#475569',
  },
  sideBtnRight: {
    position: 'absolute',
    right: -5,
    width: 4,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: '#475569',
  },
  phoneScreen: {
    borderRadius: 38,
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    position: 'relative',
  },
  phoneStatusBar: {
    height: 36,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface,
  },
  phoneClock: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    width: 56,
  },
  dynamicIsland: {
    width: 94,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0B1120',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingRight: 8,
  },
  islandCameraDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  phoneSignal: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#334155',
    width: 56,
    textAlign: 'right',
  },
  phoneAppBody: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  homeIndicatorWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 6,
    alignItems: 'center',
    zIndex: 999,
  },
  homeIndicator: {
    width: 118,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(15, 23, 42, 0.28)',
  },
});
