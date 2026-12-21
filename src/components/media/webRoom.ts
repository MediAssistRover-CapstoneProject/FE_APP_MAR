import {
  DisconnectReason, LogLevel, Room, RoomEvent, Track, setLogLevel,
  type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication,
} from 'livekit-client';
import { secureMediaOrigin } from './secureMediaOrigin';
import type { CallStatus, MediaPlayerEvent, MediaPlayerProps } from './mediaPlayerTypes';

interface WebRoomOptions extends MediaPlayerProps {
  video: HTMLVideoElement;
  audio: HTMLAudioElement | null;
  onPlaybackBlocked?: (blocked: boolean) => void;
}

export function startWebRoom({
  robotId, existingSessionId, mode, livekitUrl, livekitToken, video, audio, onEvent, onPlaybackBlocked,
}: WebRoomOptions) {
  const assist = mode === 'ASSIST';
  const identity = 'robot-' + robotId;
  // The SDK can include signaling URLs in debug logs. Only send generic errors to the UI.
  setLogLevel(LogLevel.silent);
  const room = new Room({ adaptiveStream: true, dynacast: true });
  let closed = false;
  let connected = false;
  let micBusy = false;
  let speakerMuted = false;
  let audioBlocked = false;
  let videoBlocked = false;
  let videoTrack: RemoteTrack | undefined;
  let audioTrack: RemoteTrack | undefined;
  let phase: CallStatus = 'INIT';
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let waitingForMic: ReturnType<typeof setTimeout> | undefined;

  function emit(event: MediaPlayerEvent) {
    if (!closed) onEvent({ ...event, sessionId: existingSessionId });
  }

  function status(next: CallStatus, error?: string) {
    if (closed || next === phase) return;
    phase = next;
    emit({ type: 'status', status: next, error });
  }

  function close() {
    if (closed) return;
    closed = true;
    if (videoBlocked) onPlaybackBlocked?.(false);
    clearTimeout(watchdog);
    clearTimeout(waitingForMic);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resumeMedia);
    video.removeEventListener('playing', firstFrame);
    video.removeEventListener('loadeddata', firstFrame);
    video.removeEventListener('timeupdate', firstFrame);
    videoTrack?.detach(video);
    if (audio) audioTrack?.detach(audio);
    room.removeAllListeners();
    void room.disconnect(true).catch(() => {});
  }

  function fail(message: string) {
    status('ERROR', message);
    close();
  }

  function waitForVideo() {
    if (closed || !connected) return;
    status('ROOM_CONNECTED');
    clearTimeout(watchdog);
    if (videoBlocked) return;
    // Start even when the Pi never publishes a camera track.
    watchdog = setTimeout(() => {
      status('TIMEOUT', 'Đã vào phòng nhưng chưa nhận được hình ảnh từ robot. Hãy thử kết nối lại.');
      if (!assist) close();
    }, 15000);
  }

  function firstFrame() {
    if (closed || !connected || !videoTrack || videoTrack.isMuted || video.paused || !video.srcObject ||
        video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    clearTimeout(watchdog);
    if (videoBlocked) {
      videoBlocked = false;
      onPlaybackBlocked?.(false);
    }
    status('CONNECTED');
  }

  function reportSpeaker(blocked: boolean) {
    if (!assist || !audio || closed) return;
    audioBlocked = blocked;
    const missing = !audioTrack || audioTrack.isMuted;
    emit({
      type: 'audio',
      muted: speakerMuted || blocked,
      error: speakerMuted ? undefined
        : blocked ? 'Trình duyệt đang chặn âm thanh. Nhấn Bật loa để nghe robot.'
        : missing ? 'Chưa nhận được âm thanh từ micro của robot.' : undefined,
    });
  }

  function waitForRobotMic() {
    clearTimeout(waitingForMic);
    if (!assist || !connected || closed || audioTrack) return;
    waitingForMic = setTimeout(() => {
      if (connected && !audioTrack) reportSpeaker(false);
    }, 5000);
  }

  // A muted video can still require a tap in iOS Low Power Mode.
  function playVideo() {
    if (closed || !videoTrack || !video.srcObject) return;
    const track = videoTrack;
    if (videoBlocked) {
      videoBlocked = false;
      onPlaybackBlocked?.(false);
      waitForVideo();
    }
    video.muted = true;
    video.playsInline = true;
    void video.play().then(firstFrame).catch(error => {
      if (closed || videoTrack !== track || error?.name !== 'NotAllowedError') return;
      videoBlocked = true;
      clearTimeout(watchdog);
      onPlaybackBlocked?.(true);
    });
  }

  function resumeMedia() {
    if (document.hidden || !connected || closed) return;
    if (videoTrack && video.paused) playVideo();
    if (audioTrack && audio?.paused && !speakerMuted) attachSpeaker();
  }

  function attachSpeaker() {
    if (!audio || !audioTrack || speakerMuted || closed) return;
    const track = audioTrack;
    audio.muted = false;
    track.attach(audio);
    void audio.play().then(() => {
      if (track === audioTrack && !speakerMuted) reportSpeaker(false);
    }).catch(() => {
      if (track === audioTrack && !speakerMuted) reportSpeaker(true);
    });
  }

  function toggleAudio() {
    if (!assist || !audio || closed || !connected) return;
    if (speakerMuted || audioBlocked) {
      speakerMuted = false;
      attachSpeaker();
      // Safari and Chrome may require startAudio in the original button handler.
      void room.startAudio().then(() => {
        if (!audioTrack || !room.canPlaybackAudio) reportSpeaker(!room.canPlaybackAudio);
      })
        .catch(() => reportSpeaker(true));
    } else {
      speakerMuted = true;
      audio.muted = true;
      audioTrack?.detach(audio);
      reportSpeaker(false);
    }
  }

  async function toggleMic() {
    if (closed || !assist || !connected || micBusy) return;
    micBusy = true;
    const local = room.localParticipant;
    try {
      const publication = await local.setMicrophoneEnabled(!local.isMicrophoneEnabled, {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      }, { stopMicTrackOnMute: true });
      // Permission can resolve after navigating away.
      if (closed) {
        publication?.track?.stop();
        return;
      }
      emit({ type: 'mic', enabled: local.isMicrophoneEnabled });
    } catch (error) {
      const name = (error as { name?: string })?.name;
      emit({
        type: 'mic', enabled: local.isMicrophoneEnabled,
        error: name === 'NotFoundError' ? 'Không tìm thấy micro trên thiết bị.'
          : name === 'NotReadableError' ? 'Micro đang bận. Đóng ứng dụng khác rồi nhấn Bật mic.'
          : 'Kiểm tra quyền micro trong cài đặt trang web, chọn Cho phép rồi nhấn Bật mic.',
      });
    } finally {
      micBusy = false;
    }
  }

  function wanted(pub: RemoteTrackPublication, participant: RemoteParticipant) {
    return participant.identity === identity && (
      (pub.kind === Track.Kind.Video && (pub.source === Track.Source.Camera ||
        (pub.source === Track.Source.Unknown && /^(?:robot[-_ ])?camera$/i.test(pub.trackName || '')))) ||
      (assist && pub.kind === Track.Kind.Audio && pub.source === Track.Source.Microphone)
    );
  }

  function attach(track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) {
    if (closed || !wanted(pub, participant) || track.kind !== pub.kind) return;
    if (track.kind === Track.Kind.Video) {
      if (videoTrack === track && video.srcObject) return;
      videoTrack?.detach(video);
      videoTrack = track;
      video.muted = true;
      video.playsInline = true;
      track.attach(video);
      playVideo();
    } else if (assist && audio && audioTrack !== track) {
      clearTimeout(waitingForMic);
      audioTrack?.detach(audio);
      audioTrack = track;
      attachSpeaker();
    }
  }

  function subscribe(pub: RemoteTrackPublication, participant: RemoteParticipant) {
    if (closed) return;
    if (!wanted(pub, participant)) {
      if (pub.isSubscribed) pub.setSubscribed(false);
      return;
    }
    if (!pub.isSubscribed) pub.setSubscribed(true);
    if (pub.track) attach(pub.track, pub, participant);
  }

  function joined() {
    if (closed) return;
    connected = true;
    waitForVideo();
    room.remoteParticipants.forEach(participant => {
      participant.trackPublications.forEach(pub => subscribe(pub, participant));
    });
    waitForRobotMic();
  }

  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resumeMedia);
  video.addEventListener('playing', firstFrame);
  video.addEventListener('loadeddata', firstFrame);
  video.addEventListener('timeupdate', firstFrame);
  room.on(RoomEvent.TrackPublished, subscribe);
  room.on(RoomEvent.TrackSubscribed, attach);
  room.on(RoomEvent.TrackUnsubscribed, track => {
    if (track === videoTrack) {
      track.detach(video);
      videoTrack = undefined;
      videoBlocked = false;
      onPlaybackBlocked?.(false);
      waitForVideo();
    } else if (track === audioTrack && audio) {
      track.detach(audio);
      audioTrack = undefined;
      waitForRobotMic();
    }
  });
  room.on(RoomEvent.TrackMuted, pub => {
    if (videoTrack && pub.track === videoTrack) waitForVideo();
    if (audioTrack && pub.track === audioTrack) reportSpeaker(false);
  });
  room.on(RoomEvent.TrackUnmuted, pub => {
    if (videoTrack && pub.track === videoTrack) playVideo();
    if (audioTrack && pub.track === audioTrack) attachSpeaker();
  });
  room.on(RoomEvent.AudioPlaybackStatusChanged, () => reportSpeaker(!room.canPlaybackAudio));
  room.on(RoomEvent.Reconnecting, () => {
    connected = false;
    status('CONNECTING');
    clearTimeout(watchdog);
    watchdog = setTimeout(() => fail('Kết nối lại quá lâu. Hãy thử lại.'), 25000);
  });
  room.on(RoomEvent.Reconnected, joined);
  room.on(RoomEvent.Disconnected, reason => {
    if (!connected && phase === 'INIT') return;
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
      fail('Phiên này đã được mở trên thiết bị khác.');
    } else {
      status('DISCONNECTED', 'Đã ngắt kết nối với robot.');
      close();
    }
  });

  async function connect() {
    try {
      const url = secureMediaOrigin(livekitUrl);
      if (!robotId || !livekitToken || !url) {
        fail('Thông tin kết nối camera chưa hợp lệ.');
        return;
      }
      status('CONNECTING');
      watchdog = setTimeout(() => fail('Không kết nối được phòng. Kiểm tra mạng và thử lại.'), 25000);
      await room.connect(url, livekitToken, {
        autoSubscribe: false, maxRetries: 1, peerConnectionTimeout: 10000, websocketTimeout: 10000,
      });
      if (closed) {
        await room.disconnect(true);
        return;
      }
      joined();
      if (assist) void toggleMic();
    } catch {
      fail('Chưa kết nối được với máy chủ camera. Kiểm tra mạng và thử lại.');
    }
  }

  void connect();
  return { close, toggleMic, toggleAudio, playVideo };
}
