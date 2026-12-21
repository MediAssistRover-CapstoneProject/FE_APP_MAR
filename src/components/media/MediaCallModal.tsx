// Shared SOS call and camera controls. Each platform supplies its own media player.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Alert } from '../common/AppAlert';
import { playStaffTone } from '../../utils/staffAudio';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Mic,
  MicOff,
  Monitor,
  Navigation,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react-native';
import { MediaPlayer } from './MediaPlayer';
import type { CallStatus, MediaCommand, MediaPlayerEvent, MediaPlayerHandle } from './mediaPlayerTypes';
export type { CallStatus } from './mediaPlayerTypes';
import { Colors } from '../../constants/theme';
import { userMessage } from '../../api/userMessage';
import {
  mediaSessionApi,
  MediaSessionMode,
  MediaSessionResponse,
} from '../../api/modules/mediaSession.api';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

// ─── Props ───────────────────────────────────────────────────────────────────

export interface MediaSessionEndPayload {
  source: 'UI_END_BUTTON' | 'WEBVIEW_STATUS' | 'MODAL_CLOSE';
  sessionId?: string;
  incidentId?: string;
  robotId?: string;
  uiStatus?: string;
  endReason?: string;
  error?: string;
  backendSession?: MediaSessionResponse | null;
}

export interface MediaModalCloseMeta {
  sessionId?: string;
  incidentId?: string;
}

interface MediaCallModalProps {
  visible: boolean;
  onClose: (meta?: MediaModalCloseMeta) => void;
  /** Robot UUID để tạo phiên tự động */
  robotId?: string;
  /** Robot name hiển thị */
  robotName?: string;
  /** Chế độ mặc định */
  mode?: MediaSessionMode;
  /** Nếu gọi từ SOS/Fall incident */
  incidentId?: string;
  /** Session ID đã có (từ danh sách phiên chờ) */
  existingSessionId?: string;
  /** LiveKit URL được cấp sẵn từ BE (không cần Staff JWT trong WebView) */
  livekitUrl?: string;
  /** LiveKit join token được cấp sẵn từ BE */
  livekitToken?: string;
  /** Lỗi trước khi vào WebView (ví dụ 409/403/mất kết nối thiết bị) */
  externalError?: string | null;
  /** Thử kết nối lại camera khi có lỗi / chưa có khung hình */
  onRetryCamera?: () => Promise<void> | void;
  /** Đang thực hiện thử lại kết nối camera */
  isRetrying?: boolean;
  /** Nhãn tùy chỉnh cho nút kết thúc ở thanh điều khiển */
  endButtonLabel?: string;
  /** Trạng thái của sự cố gắn với cuộc gọi hoặc phiên xem camera. */
  incidentStatus?: string | null;
  /** Tài khoản hiện tại có quyền xác nhận/báo nhầm hay không */
  canConfirmIncident?: boolean;
  /** Lý do nếu không có quyền xác nhận */
  decisionPermissionReason?: string | null;
  /** Đang gửi yêu cầu xác nhận/báo nhầm */
  isSubmittingDecision?: boolean;
  /** Tóm tắt vị trí đã lưu từ GET /emergency-incidents/{id}/location */
  locationSummary?: string | null;
  /** Xác nhận trong cuộc gọi SOS hoặc khi đang xem camera. */
  onConfirmWhileViewing?: () => Promise<void> | void;
  /** Báo nhầm trong cuộc gọi SOS hoặc khi đang xem camera. */
  onFalseAlarmWhileViewing?: () => void;
  falseAlarmEditor?: React.ReactNode;
  /** Mở bản đồ tuyến đường đến SOS ngay sau khi xác nhận trên camera */
  onOpenMapRouteWhileViewing?: () => void;
  /** Bật thanh Xác nhận / Báo nhầm ngay cả khi cảnh báo không gắn incidentId (ví dụ vùng cấm) */
  showVerificationBar?: boolean;
  /** Nhãn tùy chỉnh cho nút xác nhận trên camera */
  confirmActionLabel?: string;
  /** Nhãn tùy chỉnh khi đã xác nhận trên camera */
  confirmedStatusLabel?: string;
  /** Nhãn tùy chỉnh cho nút mở bản đồ trên camera */
  openMapActionLabel?: string;
  /** Callback khi phiên kết thúc (đính kèm metadata đã khử lặp) */
  onSessionEnd?: (payload?: MediaSessionEndPayload) => void;
}

export function statusLabel(s: CallStatus): string {
  switch (s) {
    case 'INIT':
      return 'Đang khởi tạo...';
    case 'LOGGING_IN':
      return 'Đang xác thực...';
    case 'CREATING_SESSION':
      return 'Đang mở phiên...';
    case 'ACCEPTING':
      return 'Đang nhận phiên...';
    case 'CONNECTING':
      return 'Đang kết nối camera...';
    case 'ROOM_CONNECTED':
      return 'Đã vào phòng · Chờ camera...';
    case 'CONNECTED':
      return '🟢 Trực tiếp';
    case 'CAMERA_LOST':
      return '⚠️ Mất tín hiệu camera';
    case 'DISCONNECTED':
      return '⚠️ Mất kết nối phòng gọi';
    case 'TIMEOUT':
      return '⚠️ Hết thời gian chờ camera';
    case 'EXPIRED':
      return '⚠️ Phiên đã hết hạn';
    case 'FAILED':
      return '❌ Phiên thất bại';
    case 'ENDED':
      return 'Phiên đã kết thúc';
    case 'ERROR':
      return '❌ Lỗi kết nối';
    default:
      return s;
  }
}

export function statusColor(s: CallStatus): string {
  switch (s) {
    case 'CONNECTED':
      return '#059669';
    case 'ROOM_CONNECTED':
      return '#38BDF8';
    case 'CAMERA_LOST':
    case 'DISCONNECTED':
    case 'TIMEOUT':
    case 'EXPIRED':
      return '#F59E0B';
    case 'ERROR':
    case 'FAILED':
      return '#EF4444';
    case 'ENDED':
      return '#64748B';
    default:
      return '#F59E0B';
  }
}

// ─── Component ───────────────────────────────────────────────────────────────

export const MediaCallModal: React.FC<MediaCallModalProps> = ({
  visible,
  onClose,
  robotId,
  robotName,
  mode = 'MONITOR',
  incidentId,
  existingSessionId,
  livekitUrl,
  livekitToken,
  externalError,
  onRetryCamera,
  isRetrying = false,
  endButtonLabel,
  incidentStatus,
  canConfirmIncident = false,
  decisionPermissionReason,
  isSubmittingDecision = false,
  onConfirmWhileViewing,
  onFalseAlarmWhileViewing,
  falseAlarmEditor,
  onOpenMapRouteWhileViewing,
  showVerificationBar = false,
  confirmActionLabel = 'Xác nhận sự cố',
  confirmedStatusLabel = 'Đã xác nhận sự cố',
  openMapActionLabel = 'Xem đường đến SOS',
  onSessionEnd,
}) => {
  const playerRef = useRef<MediaPlayerHandle>(null);
  const [callStatus, setCallStatus] = useState<CallStatus>('INIT');
  const [micEnabled, setMicEnabled] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(existingSessionId || null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const isEndingRef = useRef(false);
  const emittedEndKeysRef = useRef<Set<string>>(new Set());
  const sessionGenerationRef = useRef(0);

  // Pulse animation for live indicator
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (callStatus === 'CONNECTED') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 0.4, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
  }, [callStatus, pulseAnim]);

  // Reset before the player emits its first connection event.
  React.useLayoutEffect(() => {
    if (visible) {
      sessionGenerationRef.current += 1;
      emittedEndKeysRef.current.clear();
      setCallStatus('INIT');
      setMicEnabled(false);
      setAudioMuted(false);
      setErrorMsg(null);
      setMicError(null);
      setAudioError(null);
      setSessionId(existingSessionId || null);
      isEndingRef.current = false;
    } else {
      sessionGenerationRef.current += 1;
    }
  }, [visible, existingSessionId, livekitToken]);

  const emitSessionEndOnce = useCallback(
    (payload: MediaSessionEndPayload) => {
      const dedupeKey = payload.sessionId || sessionId || existingSessionId || 'unknown-session';
      if (emittedEndKeysRef.current.has(dedupeKey)) {
        return;
      }
      emittedEndKeysRef.current.add(dedupeKey);
      onSessionEnd?.(payload);
    },
    [onSessionEnd, sessionId, existingSessionId]
  );

  const handleMessage = useCallback((msg: MediaPlayerEvent) => {
    const currentKey = sessionId || existingSessionId;
    if (msg.sessionId && currentKey && msg.sessionId !== currentKey) {
      return;
    }
    switch (msg.type) {
      case 'status': {
        const nextStatus = msg.status as CallStatus;
        const resolvedSessionId = (msg.sessionId || sessionId || existingSessionId) || undefined;
        setCallStatus(nextStatus);
        if (msg.error) {
          setErrorMsg(userMessage(msg.error, 'Không thể kết nối camera robot.'));
        }

        if (nextStatus === 'ENDED' && !isEndingRef.current) {
          emitSessionEndOnce({
            source: 'WEBVIEW_STATUS',
            sessionId: resolvedSessionId,
            incidentId,
            robotId,
            uiStatus: 'ENDED',
            endReason: msg.reason,
            error: msg.error,
            backendSession: msg.backendSession || null,
          });
        } else if (nextStatus === 'DISCONNECTED' && !isEndingRef.current) {
          // Đối soát với BE xem LiveKit Disconnected là kết thúc thật (ENDED) hay mất mạng/hết hạn
          if (resolvedSessionId) {
            const genAtStart = sessionGenerationRef.current;
            mediaSessionApi
              .getSession(resolvedSessionId)
              .then((srv) => {
                if (genAtStart !== sessionGenerationRef.current) return;
                if (srv.state === 'ENDED') {
                  setCallStatus('ENDED');
                  emitSessionEndOnce({
                    source: 'WEBVIEW_STATUS',
                    sessionId: resolvedSessionId,
                    incidentId,
                    robotId,
                    uiStatus: 'ENDED',
                    endReason: srv.endReason || msg.reason,
                    backendSession: srv,
                  });
                } else if (srv.state === 'EXPIRED' || srv.state === 'FAILED') {
                  const sessionLabel = mode === 'ASSIST' ? 'Phiên đàm thoại' : 'Phiên xem camera';
                  setCallStatus(srv.state);
                  setErrorMsg(
                    srv.state === 'EXPIRED'
                      ? `${sessionLabel} đã hết hạn.`
                      : `${sessionLabel} gặp lỗi kết nối.`
                  );
                } else {
                  setCallStatus('ERROR');
                  setErrorMsg('Mất kết nối WebRTC tạm thời, phiên vẫn chưa kết thúc.');
                }
              })
              .catch(() => {
                if (genAtStart !== sessionGenerationRef.current) return;
                setCallStatus('ERROR');
                setErrorMsg(
                  mode === 'ASSIST'
                    ? 'Mất kết nối cuộc gọi, chưa xác nhận được kết thúc từ máy chủ.'
                    : 'Mất kết nối xem camera, chưa xác nhận được kết thúc từ máy chủ.'
                );
              });
          } else {
            setCallStatus('ERROR');
            setErrorMsg(
              mode === 'ASSIST' ? 'Mất kết nối cuộc gọi.' : 'Mất kết nối xem camera robot.'
            );
          }
        }
        break;
      }
      case 'mic':
        setMicEnabled(!!msg.enabled);
        if (msg.error) {
          setMicError(userMessage(msg.error, 'Chưa thể bật micro. Hãy kiểm tra quyền truy cập.'));
        } else {
          setMicError(null);
        }
        break;
      case 'audio':
        setAudioMuted(!!msg.muted);
        setAudioError(msg.error || null);
        break;
      case 'session':
        if (msg.sessionId) setSessionId(msg.sessionId);
        break;
    }
  }, [sessionId, existingSessionId, incidentId, robotId, mode, emitSessionEndOnce]);

  const sendCommand = useCallback((cmd: MediaCommand) => {
    playerRef.current?.send(cmd);
  }, []);

  const handleToggleMic = useCallback(() => {
    sendCommand({ type: 'toggleMic' });
  }, [sendCommand]);

  const handleToggleAudio = useCallback(() => {
    sendCommand({ type: 'toggleAudio' });
  }, [sendCommand]);

  const isConnected = callStatus === 'CONNECTED';
  const isAssist = mode === 'ASSIST';
  const voiceOnly = Platform.OS === 'web' && isAssist && callStatus === 'TIMEOUT';
  const canControlAudio = isConnected || voiceOnly || (Platform.OS === 'web' && callStatus === 'ROOM_CONNECTED');
  // SOS is an audio call too. A delayed video frame must not block a responder.
  const decisionReady = isConnected || (isAssist && (voiceOnly || callStatus === 'ROOM_CONNECTED'));
  const isErrorState =
    Boolean(externalError) ||
    callStatus === 'ERROR' ||
    (callStatus === 'TIMEOUT' && !voiceOnly) ||
    callStatus === 'CAMERA_LOST' ||
    callStatus === 'EXPIRED' ||
    callStatus === 'FAILED';

  useEffect(() => {
    if (Platform.OS === 'web' && visible && isErrorState) playStaffTone('error');
  }, [visible, isErrorState]);

  const handleDismissOnly = useCallback(() => {
    const resolvedSid = (sessionId || existingSessionId) || undefined;
    if (!isEndingRef.current && callStatus !== 'ENDED') {
      onSessionEnd?.({
        source: 'MODAL_CLOSE',
        sessionId: resolvedSid,
        incidentId,
        robotId,
        uiStatus: callStatus,
        error: externalError || errorMsg || undefined,
      });
    }
    onClose({ sessionId: resolvedSid, incidentId });
  }, [callStatus, sessionId, existingSessionId, incidentId, robotId, externalError, errorMsg, onSessionEnd, onClose]);

  const performEndCall = useCallback(async () => {
    if (isEndingRef.current) return;
    isEndingRef.current = true;

    // MONITOR thủ công (không gắn incidentId): chỉ rời phòng LiveKit, không kết thúc phiên chung của người xem khác.
    if (mode === 'MONITOR' && !incidentId) {
      sendCommand({ type: 'leaveRoom' });
      handleDismissOnly();
      return;
    }

    const targetSessionId = sessionId || existingSessionId;
    const endReason = mode === 'ASSIST' ? 'STAFF_ENDED' : 'STAFF_ENDED_VIEW';

    let backendSession: MediaSessionResponse | null = null;
    let endErrorMessage: string | null = null;
    let endErrorStatus: number | undefined;
    if (targetSessionId) {
      try {
        backendSession = await mediaSessionApi.endSession(targetSessionId, endReason);
      } catch (err: any) {
        endErrorMessage = err?.message || null;
        endErrorStatus = typeof err?.status === 'number' ? err.status : undefined;
        console.warn('Unable to end media session on server.', endErrorStatus || 'request failed');
        backendSession = await mediaSessionApi.getSession(targetSessionId).catch(() => null);
      }

      const srvState = backendSession?.state;
      const isConfirmedTerminal =
        srvState === 'ENDED' || srvState === 'EXPIRED' || srvState === 'FAILED';
      if (!isConfirmedTerminal) {
        // Khi phiên chưa được /accept (403) hoặc màn hình đã vào trạng thái lỗi, cho phép đóng modal thoát ra ngay thay vì kẹt nút Kết thúc xem
        if (isErrorState || endErrorStatus === 403 || endErrorStatus === 404) {
          sendCommand({ type: 'endCall', reason: endReason });
          handleDismissOnly();
          return;
        }
        isEndingRef.current = false;
        const label = mode === 'ASSIST' ? 'Kết thúc cuộc gọi' : 'Kết thúc xem';
        Alert.alert(
          'Chưa kết thúc được phiên trên máy chủ',
          userMessage(
            endErrorMessage,
            srvState
              ? `Phiên chưa kết thúc trên máy chủ (${srvState}). Vui lòng bấm "${label}" để thử lại.`
              : `Không thể xác nhận đã kết thúc phiên. Vui lòng bấm "${label}" lại.`
          )
        );
        return;
      }

      sendCommand({ type: 'endCall', reason: endReason });

      emitSessionEndOnce({
        source: 'UI_END_BUTTON',
        sessionId: targetSessionId,
        incidentId,
        robotId,
        uiStatus: srvState || 'ENDED',
        endReason: backendSession?.endReason || endReason,
        error: endErrorMessage
          ? userMessage(endErrorMessage, 'Không thể kết thúc phiên media.')
          : undefined,
        backendSession,
      });
      onClose({ sessionId: targetSessionId, incidentId });
      return;
    }

    sendCommand({ type: 'endCall', reason: endReason });
    emitSessionEndOnce({
      source: 'UI_END_BUTTON',
      incidentId,
      robotId,
      uiStatus: 'ENDED',
      endReason,
      backendSession: null,
    });
    onClose({ incidentId });
  }, [
    mode,
    sessionId,
    existingSessionId,
    incidentId,
    robotId,
    isErrorState,
    sendCommand,
    emitSessionEndOnce,
    handleDismissOnly,
    onClose,
  ]);

  const handleRetryCamera = useCallback(async () => {
    if (isRetrying) return;
    setCallStatus('INIT');
    setErrorMsg(null);
    if (Platform.OS !== 'web' || !onRetryCamera) setReloadNonce((prev) => prev + 1);
    if (onRetryCamera) {
      await onRetryCamera();
    }
  }, [isRetrying, onRetryCamera]);

  const handleEndCall = useCallback(() => {
    if (isErrorState) {
      void performEndCall();
      return;
    }
    const isAssistMode = mode === 'ASSIST';
    Alert.alert(
      isAssistMode ? 'Kết thúc cuộc gọi' : 'Kết thúc xem camera',
      isAssistMode
        ? 'Bạn có chắc muốn kết thúc cuộc gọi đàm thoại với robot?'
        : 'Bạn đã kiểm tra xong camera robot và muốn kết thúc xem?',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: isAssistMode ? 'Kết thúc cuộc gọi' : 'Kết thúc xem',
          style: 'destructive',
          onPress: () => {
            void performEndCall();
          },
        },
      ]
    );
  }, [mode, isErrorState, performEndCall]);

  const handleClose = useCallback(() => {
    if (voiceOnly || callStatus === 'CONNECTED' || callStatus === 'ROOM_CONNECTED' || callStatus === 'CONNECTING') {
      const isAssistMode = mode === 'ASSIST';
      Alert.alert(
        isAssistMode ? 'Đóng cửa sổ cuộc gọi' : 'Đóng cửa sổ xem camera',
        isAssistMode
          ? 'Nếu chỉ đóng cửa sổ mà chưa kết thúc phiên, cuộc gọi vẫn giữ trên máy chủ.'
          : 'Đóng cửa sổ sẽ chưa kết thúc phiên xem camera trên máy chủ.',
        [
          { text: 'Ở lại', style: 'cancel' },
          {
            text: 'Đóng cửa sổ',
            onPress: handleDismissOnly,
          },
          {
            text: isAssistMode ? 'Kết thúc cuộc gọi' : 'Kết thúc xem',
            style: 'destructive',
            onPress: () => {
              void performEndCall();
            },
          },
        ]
      );
    } else {
      // Đóng cửa sổ khi lỗi / timeout / chưa kết thúc không phát sự kiện ENDED
      handleDismissOnly();
    }
  }, [callStatus, mode, voiceOnly, handleDismissOnly, performEndCall]);

  const displayErrorText = userMessage(
    externalError || errorMsg,
    callStatus === 'TIMEOUT'
      ? 'Hết thời gian chờ khung hình camera robot. Vui lòng thử lại.'
      : callStatus === 'CAMERA_LOST'
      ? 'Mất tín hiệu hình ảnh từ camera robot.'
      : callStatus === 'EXPIRED'
      ? 'Phiên xem camera đã hết hạn.'
      : 'Không thể kết nối camera robot.'
  );
  const resolvedEndLabel = endButtonLabel || (isAssist ? 'Kết thúc cuộc gọi' : 'Kết thúc xem');

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleClose}>
      <View style={styles.container}>
        {/* Header */}
        <View style={[styles.header, Platform.OS === 'web' && { paddingTop: 14 }]}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={handleClose}
            accessibilityRole="button"
            accessibilityLabel={isAssist ? 'Đóng cuộc gọi' : 'Đóng camera'}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ArrowLeft size={20} color="#fff" />
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <View style={styles.headerTitleRow}>
              {isConnected && !externalError && (
                <Animated.View style={[styles.liveDot, { opacity: pulseAnim }]} />
              )}
              <Text style={styles.headerTitle} numberOfLines={1}>
                {robotName || 'Camera Robot'}
              </Text>
            </View>
            <Text style={[styles.headerStatus, { color: externalError ? '#EF4444' : statusColor(callStatus) }]}>
              {externalError ? '❌ Camera chưa khả dụng' : voiceOnly ? 'Chưa có hình' : statusLabel(callStatus)}
            </Text>
          </View>

          <View style={[styles.modeBadge, !isAssist && { backgroundColor: '#0284C7' }]}>
            {isAssist ? (
              <Phone size={12} color="#fff" />
            ) : (
              <Monitor size={12} color="#fff" />
            )}
            <Text style={styles.modeBadgeText}>{isAssist ? 'ĐÀM THOẠI' : 'CHỈ XEM'}</Text>
          </View>
        </View>

        <View style={styles.webviewContainer}>
          {visible && !externalError && !!livekitUrl && !!livekitToken && (
            <MediaPlayer
              ref={playerRef}
              key={`${existingSessionId || robotId || 'cam'}-${mode}-${reloadNonce}`}
              mode={mode}
              robotId={robotId}
              existingSessionId={existingSessionId}
              incidentId={incidentId}
              livekitUrl={livekitUrl}
              livekitToken={livekitToken}
              onEvent={handleMessage}
            />
          )}

          {/* Loading overlay when connecting */}
          {!isConnected && !isErrorState && callStatus !== 'ENDED' && (
            <View style={styles.loadingOverlay}>
              {!voiceOnly && <ActivityIndicator size="large" color="#fff" />}
              <Text style={styles.loadingText}>
                {voiceOnly ? 'Chưa có hình từ robot. Cuộc gọi vẫn đang mở.' : statusLabel(callStatus)}
              </Text>
            </View>
          )}

          {/* Error overlay with Retry button */}
          {isErrorState && (
            <View style={styles.errorOverlay}>
              <WifiOff size={48} color="#EF4444" />
              <Text style={styles.errorTitle}>
                {isAssist ? 'Kết nối cuộc gọi thất bại' : 'Camera robot chưa khả dụng'}
              </Text>
              <Text style={styles.errorMsg}>{displayErrorText}</Text>
              <View style={styles.errorBtnRow}>
                <TouchableOpacity
                  style={styles.retryPrimaryBtn}
                  onPress={() => void handleRetryCamera()}
                  disabled={isRetrying}
                >
                  {isRetrying ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <RefreshCw size={16} color="#fff" />
                      <Text style={styles.retryBtnText}>Thử lại</Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity style={styles.retryBtn} onPress={handleDismissOnly}>
                  <Text style={styles.retryBtnText}>Đóng</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {(Boolean(incidentId) || showVerificationBar) && (
          <View style={styles.verifyBar}>
            {incidentStatus === 'IN_PROGRESS' || (showVerificationBar && incidentStatus === 'ACKNOWLEDGED') ? (
              <View style={styles.verifyConfirmedRow}>
                <View style={styles.verifyConfirmedTextWrap}>
                  <CheckCircle2 size={16} color="#10B981" />
                  <Text style={styles.verifyConfirmedText}>{confirmedStatusLabel}</Text>
                </View>
                {onOpenMapRouteWhileViewing ? (
                  <TouchableOpacity
                    style={styles.verifyRouteBtn}
                    accessibilityRole="button"
                    disabled={isSubmittingDecision}
                    onPress={onOpenMapRouteWhileViewing}
                    activeOpacity={0.85}
                  >
                    <Navigation size={14} color="#fff" />
                    <Text style={styles.verifyBtnText}>{openMapActionLabel}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : incidentStatus === 'RESOLVED' ||
              incidentStatus === 'CLOSED' ||
              incidentStatus === 'FALSE_ALARM' ? (
              <Text style={styles.verifyHintText}>
                {showVerificationBar && !incidentId
                  ? (incidentStatus === 'FALSE_ALARM' ? 'Đã báo nhầm' : 'Cảnh báo đã xử lý')
                  : 'Sự cố đã kết thúc. Bạn không thể tiếp tục cuộc gọi này.'}
              </Text>
            ) : canConfirmIncident && falseAlarmEditor ? falseAlarmEditor : canConfirmIncident ? (
              <View style={styles.verifyActionContainer}>
                {!decisionReady && !isErrorState ? (
                  <Text style={styles.verifyHintText}>
                    {isAssist ? 'Đang kết nối cuộc gọi SOS…' : 'Đang chờ hình ảnh trực tiếp…'}
                  </Text>
                ) : null}
                <View style={styles.verifyBtnRow}>
                  <TouchableOpacity
                    style={[
                      styles.verifyConfirmBtn,
                      (!decisionReady || isSubmittingDecision || isErrorState) &&
                        styles.verifyBtnDisabled,
                    ]}
                    disabled={!decisionReady || isSubmittingDecision || isErrorState}
                    onPress={() => {
                      void onConfirmWhileViewing?.();
                    }}
                    activeOpacity={0.85}
                  >
                    {isSubmittingDecision ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <CheckCircle2 size={16} color="#fff" />
                        <Text style={styles.verifyBtnText}>{confirmActionLabel}</Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.verifyFalseAlarmBtn,
                      (isSubmittingDecision || !decisionReady || isErrorState) && styles.verifyBtnDisabled,
                    ]}
                    disabled={isSubmittingDecision || !decisionReady || isErrorState}
                    onPress={() => onFalseAlarmWhileViewing?.()}
                    activeOpacity={0.85}
                  >
                    <XCircle size={16} color="#FCA5A5" />
                    <Text style={styles.verifyFalseAlarmText}>Báo nhầm</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : decisionPermissionReason ? (
              <Text style={styles.verifyHintText}>{decisionPermissionReason}</Text>
            ) : null}
          </View>
        )}

        {Platform.OS === 'web' && isAssist && (micError || audioError) && (
          <View style={styles.audioNotice} accessibilityRole="alert">
            {!!micError && <Text style={styles.noticeText}>{micError}</Text>}
            {!!audioError && <Text style={styles.noticeText}>{audioError}</Text>}
          </View>
        )}

        {/* Control bar */}
        <View style={[styles.controlBar, Platform.OS === 'web' && { paddingHorizontal: 12, paddingBottom: 18, gap: 16 }]}>
          {/* Audio toggle (only in ASSIST mode) */}
          {isAssist && (
            <TouchableOpacity
              style={[styles.controlBtn, audioMuted && styles.controlBtnActive]}
              onPress={handleToggleAudio}
              disabled={!canControlAudio}
            >
              {audioMuted ? (
                <VolumeX size={22} color="#fff" />
              ) : (
                <Volume2 size={22} color="#fff" />
              )}
              <Text style={styles.controlLabel}>
                {audioMuted ? 'Bật loa' : 'Loa'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Mic toggle (only in ASSIST mode) */}
          {isAssist && (
            <TouchableOpacity
              style={[
                styles.controlBtn,
                micEnabled ? styles.micBtnActive : styles.micBtnInactive,
              ]}
              onPress={handleToggleMic}
              disabled={!canControlAudio}
            >
              {micEnabled ? (
                <Mic size={22} color="#fff" />
              ) : (
                <MicOff size={22} color="#fff" />
              )}
              <Text style={styles.controlLabel}>
                {micEnabled ? 'Đang nói' : 'Bật mic'}
              </Text>
            </TouchableOpacity>
          )}

          {/* End call / End view */}
          <TouchableOpacity
            style={[styles.endCallBtn, !isAssist && styles.endViewWideBtn]}
            onPress={handleEndCall}
          >
            <PhoneOff size={20} color="#fff" />
            <Text style={isAssist ? styles.controlLabel : styles.endViewWideLabel}>
              {resolvedEndLabel}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 50,
    paddingBottom: 12,
    paddingHorizontal: 16,
    backgroundColor: '#111',
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  headerStatus: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  modeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.actionSurface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
  },
  modeBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },

  // WebView
  webviewContainer: {
    flex: 1,
    position: 'relative',
  },
  audioNotice: { backgroundColor: '#302618', paddingVertical: 8, paddingHorizontal: 16, gap: 4 },
  noticeText: { color: '#FDE68A', fontSize: 13, textAlign: 'center' },
  loadingOverlay: {
    position: 'absolute' as const,
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  loadingText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  errorOverlay: {
    position: 'absolute' as const,
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 32,
  },
  errorTitle: {
    color: '#EF4444',
    fontSize: 18,
    fontWeight: '700',
  },
  errorMsg: {
    color: '#94A3B8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0284C7',
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 8,
  },
  errorBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 8,
  },
  retryBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },

  // Control bar
  controlBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    paddingVertical: 16,
    paddingBottom: 36,
    paddingHorizontal: 24,
    backgroundColor: '#111',
  },
  controlBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(255,255,255,0.15)',
    gap: 2,
  },
  controlBtnActive: {
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  controlLabel: {
    color: '#fff',
    fontSize: Platform.OS === 'web' ? 11 : 9,
    fontWeight: '600',
    marginTop: 2,
  },
  micBtnInactive: {
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  micBtnActive: {
    backgroundColor: '#059669',
  },
  endCallBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 96,
    height: 60,
    paddingHorizontal: 14,
    borderRadius: 30,
    backgroundColor: '#EF4444',
    gap: 2,
  },
  endViewWideBtn: {
    width: 'auto',
    minWidth: 180,
    height: 48,
    borderRadius: 24,
    flexDirection: 'row',
    paddingHorizontal: 24,
    gap: 8,
  },
  endViewWideLabel: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  verifyBar: {
    backgroundColor: '#172554',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(56, 189, 248, 0.25)',
  },
  verifyActionContainer: {
    gap: 8,
  },
  verifyBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  verifyConfirmBtn: {
    flex: 1.35,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#059669',
    paddingHorizontal: 12,
  },
  verifyFalseAlarmBtn: {
    flex: 0.9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderWidth: 1,
    borderColor: '#EF4444',
    paddingHorizontal: 10,
  },
  verifyRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#0369A1',
    paddingHorizontal: 12,
  },
  verifyBtnDisabled: {
    opacity: 0.45,
  },
  verifyBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  verifyFalseAlarmText: {
    color: '#FECACA',
    fontSize: 13,
    fontWeight: '700',
  },
  verifyConfirmedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  verifyConfirmedTextWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  verifyConfirmedText: {
    flexShrink: 1,
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  verifyHintText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
