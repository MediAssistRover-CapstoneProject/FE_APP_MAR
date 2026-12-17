import type { MediaSessionMode, MediaSessionResponse } from '../../api/modules/mediaSession.api';

export type CallStatus =
  | 'INIT'
  | 'LOGGING_IN'
  | 'CREATING_SESSION'
  | 'ACCEPTING'
  | 'CONNECTING'
  | 'ROOM_CONNECTED'
  | 'CONNECTED'
  | 'CAMERA_LOST'
  | 'DISCONNECTED'
  | 'TIMEOUT'
  | 'EXPIRED'
  | 'FAILED'
  | 'ENDED'
  | 'ERROR';

export type MediaPlayerEvent = (
  | { type: 'status'; status: CallStatus; error?: string; reason?: string; backendSession?: MediaSessionResponse }
  | { type: 'mic'; enabled: boolean; error?: string }
  | { type: 'audio'; muted: boolean; error?: string }
  | { type: 'session' }
) & { sessionId?: string };

export interface MediaPlayerProps {
  livekitUrl: string;
  livekitToken: string;
  mode: MediaSessionMode;
  robotId?: string;
  existingSessionId?: string;
  incidentId?: string;
  onEvent: (event: MediaPlayerEvent) => void;
}

export type MediaCommand =
  | { type: 'toggleMic' | 'toggleAudio' | 'leaveRoom' }
  | { type: 'endCall'; reason: string };

export interface MediaPlayerHandle {
  send(command: MediaCommand): void;
}
