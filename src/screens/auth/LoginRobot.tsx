import React, { useCallback, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

// Match the LiDAR centre in the Admin illustration's 912 × 644 source image.
const scanColor = '#1687ED';

function LidarScan({ width }: { width: number }) {
  const rotation = useRef(new Animated.Value(0)).current;
  useFocusEffect(useCallback(() => {
    const spin = Animated.loop(Animated.timing(rotation, {
      toValue: 1, duration: 3000, easing: Easing.linear,
      isInteraction: false, useNativeDriver: Platform.OS !== 'web',
    }));
    let active = true;
    const motionChanged = (reduced: boolean) => {
      if (!active) return;
      if (reduced) spin.stop();
      else {
        spin.reset();
        spin.start();
      }
    };
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', motionChanged);
    AccessibilityInfo.isReduceMotionEnabled().then(motionChanged).catch(() => motionChanged(true));
    return () => {
      active = false;
      subscription?.remove();
      spin.stop();
    };
  }, [rotation]));

  const size = width * 0.48;
  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <View style={[styles.scan, { width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }]}>
      <Svg width="100%" height="100%" viewBox="0 0 200 200" fill="none" stroke={scanColor}>
        <Circle cx="100" cy="100" r="82" strokeWidth="2" opacity={0.4} />
        <Circle cx="100" cy="100" r="58" strokeWidth="1.5" strokeDasharray="4 8" opacity={0.4} />
        <Circle cx="100" cy="100" r="4" fill="#E0F5FF" strokeWidth="2" />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
        <Svg width="100%" height="100%" viewBox="0 0 200 200" fill="none">
          <Path d="M100 100V18a82 82 0 0 1 82 82Z" fill="#1F8FFF" fillOpacity={0.16} />
          <Path d="M100 100V18" stroke={scanColor} strokeWidth="2.5" strokeLinecap="round" />
          <Path d="M100 18a82 82 0 0 1 82 82" stroke={scanColor} strokeWidth="4" strokeLinecap="round" />
          <Circle cx="100" cy="18" r="4" fill={scanColor} />
        </Svg>
      </Animated.View>
    </View>
  );
}

export function LoginRobot({ height }: { height: number }) {
  const width = Math.min(222, height * 0.73);
  return (
    <View pointerEvents="none" style={[styles.stage, { height, paddingBottom: height * 0.12 }]}>
      <Image source={require('../../../assets/staff-hospital.jpg')} accessible={false}
        style={[styles.hall, { height: height + 32 }]} resizeMode="cover" />
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="loginLight" x1="0" y1="0" x2="0" y2="100%">
            <Stop offset="0" stopColor="white" />
            <Stop offset="0.42" stopColor="#F5FFFF" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#loginLight)" />
      </Svg>
      <View style={{ width, aspectRatio: 912 / 644 }}>
        <Svg style={styles.shadow} width="120%" height="40%" viewBox="0 0 1100 260">
          <Defs>
            <RadialGradient id="loginShadow" cx="50%" cy="50%" rx="50%" ry="50%">
              <Stop offset="0" stopColor="#142C3A" stopOpacity="0.65" />
              <Stop offset="1" stopColor="#142C3A" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Ellipse cx="556" cy="132" rx="542" ry="106" fill="url(#loginShadow)" />
          <Ellipse cx="215" cy="139" rx="115" ry="22" fill="url(#loginShadow)" />
          <Ellipse cx="661" cy="186" rx="126" ry="22" fill="url(#loginShadow)" />
          <Ellipse cx="891" cy="107" rx="118" ry="23" fill="url(#loginShadow)" />
        </Svg>
        <Image source={require('../../../assets/mentorpi-m1.png')} accessible={false}
          style={styles.robot} resizeMode="contain" />
        <LidarScan width={width} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { alignItems: 'center', justifyContent: 'flex-end' },
  hall: { position: 'absolute', width: '100%', top: 0 },
  shadow: { position: 'absolute', left: '-10%', bottom: '-9%' },
  robot: { width: '100%', height: '100%' },
  scan: { position: 'absolute', left: '52.96%', top: '3.15%', transform: [{ scaleY: 0.28 }] },
});
