import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { MediaPlayerHandle, MediaPlayerProps } from './mediaPlayerTypes';
import type { startWebRoom } from './webRoom';

export const MediaPlayer = forwardRef<MediaPlayerHandle, MediaPlayerProps>(function MediaPlayer(
  { livekitUrl, livekitToken, robotId, mode, existingSessionId, onEvent }, ref
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const room = useRef<ReturnType<typeof startWebRoom> | null>(null);
  const listener = useRef(onEvent);
  listener.current = onEvent;

  useImperativeHandle(ref, () => ({
    send(command) {
      if (command.type === 'toggleAudio') room.current?.toggleAudio();
      else if (command.type === 'toggleMic') void room.current?.toggleMic();
      else room.current?.close();
    },
  }), []);

  useEffect(() => {
    let disposed = false;
    let wakeLock: WakeLockSentinel | undefined;
    let wakeLockPending = false;
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video) return;
    if (!window.isSecureContext || typeof RTCPeerConnection !== 'function') {
      listener.current({ type: 'status', status: 'ERROR', error: 'Trình duyệt chưa hỗ trợ cuộc gọi trực tiếp. Hãy mở trang HTTPS trong Safari hoặc Chrome.' });
      return;
    }
    const acquireWakeLock = async () => {
      if (
        disposed ||
        typeof navigator === 'undefined' ||
        typeof document === 'undefined' ||
        document.hidden ||
        wakeLockPending ||
        (wakeLock && !wakeLock.released) ||
        typeof navigator.wakeLock?.request !== 'function'
      ) {
        return;
      }
      wakeLockPending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (disposed || document.hidden) {
          void lock.release().catch(() => {});
          return;
        }
        wakeLock = lock;
        lock.addEventListener('release', () => {
          if (wakeLock === lock) wakeLock = undefined;
        }, { once: true });
      } catch {
        // Silent fallback when browser denies wake lock
      } finally {
        wakeLockPending = false;
      }
    };
    const releaseWakeLock = () => {
      const current = wakeLock;
      wakeLock = undefined;
      void current?.release().catch(() => {});
    };
    const onVisibility = () => {
      if (!document.hidden && !disposed) void acquireWakeLock();
    };
    const leave = () => {
      disposed = true;
      releaseWakeLock();
      room.current?.close();
      room.current = null;
    };
    const pageHidden = () => {
      leave();
      listener.current({ type: 'status', status: 'ERROR', error: 'Đã rời phiên. Nhấn Thử lại để kết nối.' });
    };
    void acquireWakeLock();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pageHidden);
    // Only load LiveKit for staff who actually open a camera or answer an SOS.
    void import('./webRoom').then(({ startWebRoom }) => {
      if (disposed) return;
      room.current = startWebRoom({
        video, audio, livekitUrl, livekitToken, robotId, mode, existingSessionId,
        onEvent: event => { if (!disposed) listener.current(event); },
      });
    }).catch(() => {
      if (!disposed) listener.current({ type: 'status', status: 'ERROR', error: 'Không thể tải trình phát camera. Tải lại trang và thử lại.' });
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pageHidden);
      leave();
    };
  }, [livekitUrl, livekitToken, robotId, mode, existingSessionId]);

  return (
    <>
      <video ref={videoRef} muted autoPlay playsInline aria-label="Camera trực tiếp của robot"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' }} />
      {mode === 'ASSIST' && <audio ref={audioRef} autoPlay />}
    </>
  );
});
