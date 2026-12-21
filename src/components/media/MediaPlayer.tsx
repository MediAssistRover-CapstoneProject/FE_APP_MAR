import React, { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import WebView from 'react-native-webview';
import { secureMediaOrigin } from './secureMediaOrigin';
import { buildMediaCallHtml } from './nativeMediaHtml';
import type { MediaPlayerHandle, MediaPlayerProps } from './mediaPlayerTypes';

// Metro picks MediaPlayer.web.tsx in browsers. Expo Go keeps the native WebView.
export const MediaPlayer = forwardRef<MediaPlayerHandle, MediaPlayerProps>(function MediaPlayer(
  { mode, robotId, existingSessionId, incidentId, livekitUrl, livekitToken, onEvent }, ref
) {
  const webView = useRef<WebView<unknown>>(null);
  const isAssist = mode === 'ASSIST';
  const source = useMemo(() => ({
    html: buildMediaCallHtml({ mode, robotId, existingSessionId, incidentId,
      livekitUrl: secureMediaOrigin(livekitUrl) || undefined, livekitToken }),
    baseUrl: 'https://mediassistrover.duckdns.org',
  }), [mode, robotId, existingSessionId, incidentId, livekitUrl, livekitToken]);

  useImperativeHandle(ref, () => ({
    send(command) {
      const data = JSON.stringify(JSON.stringify(command));
      webView.current?.injectJavaScript(
        `window.dispatchEvent(new MessageEvent('message', { data: ${data} })); true;`
      );
    },
  }), []);

  return (
    <WebView<unknown>
      ref={webView}
      source={source}
      style={{ flex: 1, backgroundColor: '#000' }}
      originWhitelist={['https://*', 'about:blank']}
      mixedContentMode="never"
      javaScriptEnabled
      domStorageEnabled
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      mediaCapturePermissionGrantType={isAssist ? 'grant' : 'deny'}
      onMessage={({ nativeEvent }) => {
        try {
          onEvent(JSON.parse(nativeEvent.data));
        } catch {
          // Ignore malformed bridge messages.
        }
      }}
      onError={({ nativeEvent }) => {
        if (nativeEvent.code === -999) return;
        onEvent({ type: 'status', status: 'ERROR', error: 'Không thể kết nối camera robot. Vui lòng thử lại.' });
      }}
    />
  );
});
