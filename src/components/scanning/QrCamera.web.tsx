import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type { QrCameraProps } from './QrCamera';
import { startWebQrCamera } from './webQrCamera';

export function QrCamera(props: QrCameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!video.current) return;
    return startWebQrCamera(video.current, {
      onReady: () => setReady(true),
      onScan: raw => callbacks.current.onScan(raw),
      onError: message => callbacks.current.onError(message),
    });
  }, []);
  return (
    <>
      <video ref={video} muted autoPlay playsInline aria-label="Camera quét mã QR trên robot"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
      {!ready && (
        <View style={{ alignItems: 'center', gap: 10, paddingHorizontal: 24, paddingVertical: 16,
          maxWidth: '82%', borderRadius: 12, backgroundColor: 'rgba(15,23,42,0.85)' }}>
          <ActivityIndicator color="#FFFFFF" />
          <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', color: '#FFFFFF' }}>
            Cho phép dùng camera khi trình duyệt hỏi.
          </Text>
        </View>
      )}
    </>
  );
}
