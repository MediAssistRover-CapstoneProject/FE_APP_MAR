import type { MediaSessionMode } from '../../api/modules/mediaSession.api';

export function buildMediaCallHtml(params: {
  livekitUrl?: string;
  livekitToken?: string;
  robotId?: string;
  mode: MediaSessionMode;
  incidentId?: string;
  existingSessionId?: string;
}): string {
  const { livekitUrl, livekitToken, robotId, mode, incidentId, existingSessionId } = params;
  const scriptValue = (value: string | undefined) =>
    JSON.stringify(value || '')
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  const isViewOnly = mode !== 'ASSIST';
  // LiveKit Client kết nối trực tiếp phòng media.
  // Chế độ MONITOR (isViewOnly === true): không tạo <audio>, autoSubscribe = false, chỉ subscribe track Video từ đúng robot-<robotId>.
  // WebView only receives the short-lived, session-scoped LiveKit credentials.
  return `
<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>Camera Robot</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #000; font-family: system-ui, sans-serif; }
  #video-container {
    width: 100%; height: 100%;
    display: flex; align-items: center; justify-content: center;
    position: relative; background: #111;
  }
  video {
    width: 100%; height: 100%;
    object-fit: contain; background: #000;
  }
  #status-overlay {
    position: absolute; top: 50%; left: 50%;
    transform: translate(-50%, -50%);
    color: #fff; text-align: center;
    font-size: 14px; padding: 20px;
    background: rgba(0,0,0,0.7); border-radius: 12px;
    max-width: 90%;
  }
  #status-overlay.hidden { display: none; }
  .spinner {
    width: 32px; height: 32px; border: 3px solid rgba(255,255,255,0.3);
    border-top-color: #fff; border-radius: 50%;
    animation: spin 0.8s linear infinite; margin: 0 auto 10px;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  #live-badge {
    position: absolute; top: 8px; left: 8px;
    background: #EF4444; color: #fff; padding: 3px 8px;
    border-radius: 4px; font-size: 11px; font-weight: 700;
    display: none;
  }
  #live-badge.show { display: block; animation: pulse 1.5s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
</style>
</head>
<body>
<div id="video-container">
  <div id="live-badge">● LIVE</div>
  <div id="status-overlay">
    <div class="spinner"></div>
    <div id="status-text">Đang khởi tạo...</div>
  </div>
  <video id="remote-video" autoplay muted playsinline webkit-playsinline></video>
  ${isViewOnly ? '' : '<audio id="remote-audio" autoplay playsinline webkit-playsinline></audio>'}
</div>

<script src="https://mediassistrover.duckdns.org/vendor/livekit-client.umd.min.js"></script>
<script>
(function() {
  window.onerror = function(msg, url, line) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'status',
        status: 'ERROR',
        error: 'Không thể kết nối camera robot.'
      }));
    } catch(e) {}
  };
  const DIRECT_URL = ${scriptValue(livekitUrl)};
  const DIRECT_TOKEN = ${scriptValue(livekitToken)};
  const ROBOT_ID = ${scriptValue(robotId)};
  const MODE = ${scriptValue(mode)};
  const IS_VIEW_ONLY = ${isViewOnly ? 'true' : 'false'};
  const INCIDENT_ID = ${scriptValue(incidentId)};
  const EXISTING_SESSION = ${scriptValue(existingSessionId)};

  const videoEl = document.getElementById('remote-video');
  const audioEl = IS_VIEW_ONLY ? null : document.getElementById('remote-audio');
  const statusOverlay = document.getElementById('status-overlay');
  const statusText = document.getElementById('status-text');
  const liveBadge = document.getElementById('live-badge');

  let room = null;
  let currentSessionId = EXISTING_SESSION || null;
  let micTrack = null;
  let isMicEnabled = false;
  let hasVideoFrame = false;
  let videoTimeoutTimer = null;
  let attachedVideoTrack = null;

  function sendToApp(type, data) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type, ...data }));
    } catch(e) {}
  }

  function setStatus(text, isConnected) {
    statusText.textContent = text;
    if (isConnected) {
      statusOverlay.classList.add('hidden');
      liveBadge.classList.add('show');
    } else {
      statusOverlay.classList.remove('hidden');
      liveBadge.classList.remove('show');
    }
  }

  function onFirstFrame() {
    if (!hasVideoFrame) {
      hasVideoFrame = true;
      if (videoTimeoutTimer) {
        clearTimeout(videoTimeoutTimer);
        videoTimeoutTimer = null;
      }
      sendToApp('status', { status: 'CONNECTED' });
      setStatus('', true);
    }
  }

  videoEl.addEventListener('playing', onFirstFrame);
  videoEl.addEventListener('loadeddata', onFirstFrame);
  videoEl.addEventListener('timeupdate', onFirstFrame);
  if (videoEl.requestVideoFrameCallback) {
    function rVFC() {
      onFirstFrame();
      if (room) videoEl.requestVideoFrameCallback(rVFC);
    }
    videoEl.requestVideoFrameCallback(rVFC);
  }

  async function startCall() {
    try {
      const joinUrl = DIRECT_URL;
      const joinToken = DIRECT_TOKEN;
      if (!joinUrl || !joinToken) {
        throw new Error('SESSION_NOT_READY');
      }
      if (currentSessionId) {
        sendToApp('session', { sessionId: currentSessionId });
      }

      sendToApp('status', { status: 'CONNECTING' });
      setStatus('Đang kết nối camera robot...', false);

      room = new LivekitClient.Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: { resolution: LivekitClient.VideoPresets.h720.resolution }
      });

      function isTargetRobotParticipant(participant) {
        if (!participant || !participant.identity) return false;
        if (ROBOT_ID) {
          return participant.identity === ('robot-' + ROBOT_ID);
        }
        return participant.identity.startsWith('robot-');
      }

      function isVideoPublication(pub) {
        return Boolean(pub && (pub.kind === LivekitClient.Track.Kind.Video || pub.kind === 'video'));
      }

      function attachRobotVideoTrack(track) {
        if (!track || typeof track.attach !== 'function') return;
        if (attachedVideoTrack === track && videoEl && videoEl.srcObject) {
          return;
        }
        attachedVideoTrack = track;
        videoEl.muted = true;
        track.attach(videoEl);
        videoEl.play().then(function() { onFirstFrame(); }).catch(function() {});
        setStatus('Đang tải khung hình camera...', false);
        if (videoTimeoutTimer) clearTimeout(videoTimeoutTimer);
        videoTimeoutTimer = setTimeout(function() {
          if (!hasVideoFrame && room) {
            sendToApp('status', {
              status: 'TIMEOUT',
              error: 'Chưa có khung hình từ camera robot. Kiểm tra thiết bị trên robot hoặc thử lại.'
            });
            setStatus('Chưa có hình từ camera robot · Kiểm tra thiết bị trên robot', false);
          }
        }, 15000);
      }

      function enforceViewOnlyPublication(pub, participant) {
        if (!IS_VIEW_ONLY || !pub) return;
        if (!isTargetRobotParticipant(participant)) {
          if (typeof pub.setSubscribed === 'function') {
            try { pub.setSubscribed(false); } catch(e) {}
          }
          return;
        }
        if (isVideoPublication(pub)) {
          if (!pub.isSubscribed && typeof pub.setSubscribed === 'function') {
            try { pub.setSubscribed(true); } catch(e) {}
          }
          const existingTrack = pub.track || pub.videoTrack;
          if (existingTrack && !hasVideoFrame) {
            attachRobotVideoTrack(existingTrack);
          }
        } else if (pub.isSubscribed && typeof pub.setSubscribed === 'function') {
          try { pub.setSubscribed(false); } catch(e) {}
        }
      }

      function syncViewOnlyVideoTracks() {
        if (!IS_VIEW_ONLY || !room || !room.remoteParticipants) return;
        room.remoteParticipants.forEach((participant) => {
          if (!participant || !participant.trackPublications) return;
          participant.trackPublications.forEach((pub) => {
            enforceViewOnlyPublication(pub, participant);
          });
        });
      }

      room.on(LivekitClient.RoomEvent.TrackPublished, (pub, participant) => {
        enforceViewOnlyPublication(pub, participant);
      });

      room.on(LivekitClient.RoomEvent.ParticipantConnected, (participant) => {
        if (!IS_VIEW_ONLY || !participant || !participant.trackPublications) return;
        participant.trackPublications.forEach((pub) => {
          enforceViewOnlyPublication(pub, participant);
        });
      });

      room.on(LivekitClient.RoomEvent.TrackSubscribed, (track, pub, participant) => {
        // Chỉ nhận luồng từ đúng participant robot-<robotId>
        if (!isTargetRobotParticipant(participant)) {
          if (IS_VIEW_ONLY && pub && typeof pub.setSubscribed === 'function') {
            try { pub.setSubscribed(false); } catch(e) {}
          }
          return;
        }

        if (track.kind === LivekitClient.Track.Kind.Video) {
          attachRobotVideoTrack(track);
        } else if (track.kind === LivekitClient.Track.Kind.Audio) {
          // Chế độ MONITOR / chỉ xem camera tuyệt đối không đăng ký nhận hay phát audio từ robot
          if (IS_VIEW_ONLY) {
            if (pub && typeof pub.setSubscribed === 'function') {
              try { pub.setSubscribed(false); } catch(e) {}
            }
            return;
          }
          if (audioEl) {
            try {
              track.attach(audioEl);
            } catch(e) {
              const el = track.attach();
              el.autoplay = true;
              document.body.appendChild(el);
            }
          }
        }
      });

      room.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track) => {
        track.detach();
        if (track.kind === LivekitClient.Track.Kind.Video) {
          hasVideoFrame = false;
          attachedVideoTrack = null;
          sendToApp('status', { status: 'CAMERA_LOST', error: 'Đã mất tín hiệu camera robot' });
          setStatus('Mất tín hiệu camera từ robot...', false);
          liveBadge.classList.remove('show');
        }
      });

      room.on(LivekitClient.RoomEvent.Reconnecting, () => {
        hasVideoFrame = false;
        attachedVideoTrack = null;
        setStatus('Đang kết nối lại camera robot...', false);
        liveBadge.classList.remove('show');
      });

      room.on(LivekitClient.RoomEvent.Reconnected, () => {
        setStatus('Đã kết nối lại · Đang khôi phục camera robot...', false);
        if (IS_VIEW_ONLY) {
          syncViewOnlyVideoTracks();
        }
      });

      room.on(LivekitClient.RoomEvent.Disconnected, (reason) => {
        const isDuplicate = LivekitClient.DisconnectReason && reason === LivekitClient.DisconnectReason.DUPLICATE_IDENTITY;
        sendToApp('status', {
          status: isDuplicate ? 'CAMERA_LOST' : 'DISCONNECTED',
          sessionId: currentSessionId,
          reason: isDuplicate ? 'DUPLICATE_IDENTITY' : reason,
          error: isDuplicate ? 'Camera đang được mở trên cửa sổ Web Admin · Đang chuyển sang luồng ảnh MQTT' : undefined
        });
        setStatus(isDuplicate ? 'Đang chuyển sang luồng ảnh camera MQTT...' : 'Đã ngắt kết nối', false);
        liveBadge.classList.remove('show');
      });

      room.on(LivekitClient.RoomEvent.Connected, () => {
        sendToApp('status', { status: 'ROOM_CONNECTED' });
        setStatus('Đã vào phòng · Chờ camera robot...', false);
        if (IS_VIEW_ONLY) {
          syncViewOnlyVideoTracks();
        }
      });

      await room.connect(joinUrl, joinToken, {
        autoSubscribe: !IS_VIEW_ONLY,
        maxRetries: 1,
        peerConnectionTimeout: 10000,
        websocketTimeout: 10000,
        rtcConfig: { iceTransportPolicy: 'all' }
      });

      if (IS_VIEW_ONLY) {
        syncViewOnlyVideoTracks();
      } else if (MODE === 'ASSIST') {
        // Chỉ chế độ ASSIST mới bật mic và loa 2 chiều
        try {
          await room.localParticipant.setMicrophoneEnabled(true, {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          });
          isMicEnabled = true;
          sendToApp('mic', { enabled: true });
        } catch(e) {
          console.warn('Unable to enable microphone.');
          isMicEnabled = false;
          sendToApp('mic', { enabled: false, error: 'Chưa thể bật micro. Hãy kiểm tra quyền truy cập.' });
        }

        // Khởi động phát âm thanh loa từ robot
        await room.startAudio().catch(() => {});
      }

    } catch (err) {
      sendToApp('status', { status: 'ERROR', error: 'Không thể kết nối camera robot.' });
      setStatus('Không thể kết nối camera robot. Vui lòng thử lại.', false);
    }
  }

  function cleanup() {
    if (room) { room.disconnect(); room = null; }
  }

  // Handle commands from React Native
  function handleIncomingCommand(raw) {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'toggleMic') {
        if (!IS_VIEW_ONLY && MODE === 'ASSIST' && room && room.localParticipant) {
          isMicEnabled = !isMicEnabled;
          room.localParticipant.setMicrophoneEnabled(isMicEnabled);
          sendToApp('mic', { enabled: isMicEnabled });
        }
      } else if (msg.type === 'leaveRoom') {
        cleanup();
      } else if (msg.type === 'endCall') {
        const reason = msg.reason || (IS_VIEW_ONLY ? 'STAFF_ENDED_VIEW' : 'STAFF_ENDED');
        cleanup();
        sendToApp('status', { status: 'ENDED', sessionId: currentSessionId, reason });
      } else if (msg.type === 'toggleAudio') {
        if (!IS_VIEW_ONLY && MODE === 'ASSIST' && audioEl) {
          audioEl.muted = !audioEl.muted;
          sendToApp('audio', { muted: audioEl.muted });
        }
      }
    } catch(e) {}
  }

  window.addEventListener('message', (event) => handleIncomingCommand(event.data));
  document.addEventListener('message', (event) => handleIncomingCommand(event.data));

  // Start with fallback SDK loader
  if (window.LivekitClient) {
    startCall();
  } else {
    var fb = document.createElement('script');
    fb.src = 'https://unpkg.com/livekit-client@2.13.5/dist/livekit-client.umd.js';
    fb.onload = function() { startCall(); };
    fb.onerror = function() {
      sendToApp('status', {
        status: 'ERROR',
        error: 'Không thể tải thư viện LiveKit WebRTC SDK'
      });
    };
    document.head.appendChild(fb);
  }
})();
</script>
</body>
</html>`;
}
