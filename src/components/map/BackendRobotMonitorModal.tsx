import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Bot,
  Camera,
  LogOut,
  Video,
  MicOff,
  RefreshCw,
  WifiOff,
  Radio,
} from 'lucide-react-native';
import { MediaPlayer } from '../media/MediaPlayer';
import type { MediaPlayerEvent, MediaPlayerHandle } from '../media/mediaPlayerTypes';
import {
  EndpointResponse,
  JobResponse,
  MapResponse,
  RobotBatteryResponse,
  RobotDto,
  ZoneDto,
} from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { playStaffTone } from '../../utils/staffAudio';
import { formatJobStatusVi } from '../../screens/main/deliveryQueueHelper';
import { robotApi } from '../../api/modules/robot.api';
import { MapPlanPoint, MapRobotPose } from './BackendHospitalMap';
import {
  CallStatus,
  statusLabel,
  statusColor,
} from '../media/MediaCallModal';
import { RobotCameraStreamView } from '../camera/RobotCameraStreamView';
import { BATTERY_REFRESH_INTERVAL_MS, MQTT_PREVIEW_POLL_MS } from '../../api/pollingPolicy';
import {
  isObservableMonitorSession,
  isSharedManualMonitorSession,
  mediaSessionApi,
} from '../../api/modules/mediaSession.api';
import { normalizeRobotPose } from './robotPose';
import { formatRobotBatteryDisplay, pickNewerRobotBattery } from './robotBattery';

interface Props {
  visible: boolean;
  onClose: () => void;
  robot: RobotDto | null;
  battery?: RobotBatteryResponse | null;
  map: MapResponse | null;
  metadata: Record<string, any> | null;
  endpoints: EndpointResponse[];
  zones: ZoneDto[];
  token: string | null;
  activeJob: JobResponse | null;
  activeJobId?: string | null;
  robotPose?: MapRobotPose | null;
  isPoseLive?: boolean;
  plannedPath?: MapPlanPoint[] | null;
}

type CameraSourceTab = 'webrtc' | 'mqtt_preview' | 'pi_lan';

function translateCameraError(error: any): string {
  const rawCode = String(error?.code || error?.message || '').trim();
  const upper = rawCode.toUpperCase();
  const map: Record<string, string> = {
    MEDIA_CAMERA_CONNECTING:
      'Robot đang kết nối luồng camera trực tiếp. Hệ thống sẽ tự thử lại sau vài giây.',
    MEDIA_WAITING_FOR_STAFF:
      'Phiên camera đang chờ nhân viên tiếp nhận trên máy chủ.',
    MEDIA_OBSERVERS_REQUIRE_MONITOR:
      'Robot đang bận phiên đàm thoại SOS khẩn cấp.',
    MEDIA_DISABLED: 'Máy chủ chưa bật dịch vụ camera trực tiếp.',
    MEDIA_DEVICE_NOT_CONNECTED:
      'Chưa nhận được tín hiệu camera từ robot.',
    ROBOT_MEDIA_SESSION_ALREADY_OPEN:
      'Robot đang có phiên camera khác trên hệ thống. Đang đồng bộ lại phiên...',
    MEDIA_SERVER_UNAVAILABLE: 'Chưa kết nối được dịch vụ camera.',
    MEDIA_CONFIGURATION_INVALID: 'Cấu hình dịch vụ camera trên máy chủ chưa đầy đủ.',
    MEDIA_EXTERNAL_WSS_ORIGIN_REQUIRED: 'Kết nối bảo mật tới camera chưa sẵn sàng.',
  };
  for (const [key, msg] of Object.entries(map)) {
    if (upper === key || upper.includes(key)) return msg;
  }
  return userMessage(error, 'Chưa kết nối được camera. Hãy thử lại.');
}

export const BackendRobotMonitorModal: React.FC<Props> = ({
  visible,
  onClose,
  robot,
  battery,
  activeJob,
  activeJobId,
  robotPose,
}) => {
  const playerRef = useRef<MediaPlayerHandle>(null);
  const [cameraTab, setCameraTab] = useState<CameraSourceTab>('webrtc');
  const web = Platform.OS === 'web';
  const wantsLive = visible && (!web || cameraTab === 'webrtc');
  const [callStatus, setCallStatus] = useState<CallStatus>('INIT');
  useEffect(() => {
    if (web && wantsLive && callStatus === 'ERROR') playStaffTone('error');
  }, [web, wantsLive, callStatus]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [keyReload, setKeyReload] = useState(0);
  const [polledBattery, setPolledBattery] = useState<RobotBatteryResponse | null>(null);

  // WebRTC LiveKit credentials (từ POST /api/v1/media-sessions/{id}/observer-token)
  const [sessionCredentials, setSessionCredentials] = useState<{
    url: string;
    token: string;
    sessionId: string;
    robotId: string;
    attempt: number;
  } | null>(null);
  const [isNegotiating, setIsNegotiating] = useState(false);

  // Fallback / MQTT Snapshot state (từ GET /api/v1/jobs/{jobId}/camera-preview.jpg — khớp LiveMapping.jsx)
  const [resolvedJobId, setResolvedJobId] = useState<string | null>(
    activeJobId || activeJob?.jobId || null
  );
  const [mqttPreviewFrame, setMqttPreviewFrame] = useState<{
    dataUri: string;
    capturedAt: string | null;
    revision: string | null;
  } | null>(null);
  const [mqttPreviewMessage, setMqttPreviewMessage] = useState<string>(
    'Đang chờ khung hình camera từ phiên quét / nhiệm vụ của robot...'
  );

  // Live dot animation
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (callStatus === 'CONNECTED' || mqttPreviewFrame?.dataUri) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 0.3, duration: 700, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
  }, [callStatus, mqttPreviewFrame?.dataUri, pulseAnim]);

  // 1. Luồng chính: Kết nối WebRTC LiveKit (MONITOR observer nhiều người xem, rời camera không gọi /end)
  useEffect(() => {
    if (!wantsLive) {
      setCallStatus('INIT');
      setErrorMsg(null);
      setSessionCredentials(null);
      if (!visible) setMqttPreviewFrame(null);
      setIsNegotiating(false);
      return;
    }

    let isMounted = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const initWebRtcCamera = async () => {
      if (!robot?.robotId) {
        setCallStatus('ERROR');
        setErrorMsg('Chưa xác định được robot.');
        return;
      }

      setSessionCredentials(null);
      setIsNegotiating(true);
      setCallStatus('CREATING_SESSION');
      setErrorMsg(null);

      try {
        // Lấy token có quyền mở phiên MONITOR & đọc camera-preview.jpg
        const viewerAuth = await mediaSessionApi.acquireCameraViewerAuth();
        if (!isMounted) return;

        // Bước 1: GET /api/v1/media/configuration
        const config = await mediaSessionApi.getConfiguration(viewerAuth.token);
        if (!isMounted) return;
        if (config?.enabled !== true) {
          setCallStatus('ERROR');
          setErrorMsg('Máy chủ chưa bật dịch vụ camera trực tiếp.');
          setIsNegotiating(false);
          return;
        }

        // Bước 2: GET /api/v1/media-sessions — chia sẻ mọi phiên MONITOR thủ công đang mở (tối đa monitorMaxViewers người xem)
        const existingSessions = await mediaSessionApi
          .getSessions(viewerAuth.token)
          .catch(() => []);
        if (!isMounted) return;

        let activeSession = existingSessions.find((s) =>
          isSharedManualMonitorSession(s, robot.robotId)
        );
        const reusedExistingSession = Boolean(activeSession?.sessionId);

        const requestObserverCredentials = (sessionId: string) =>
          mediaSessionApi.waitForObserverToken(sessionId, {
            timeoutMs: web ? 20_000 : undefined,
            customToken: viewerAuth.token,
            signal: abortCtrl?.signal,
            onConnecting: () => {
              if (isMounted) {
                setCallStatus('CONNECTING');
              }
            },
          });

        const createOrJoinManualMonitorSession = async () => {
          try {
            return await mediaSessionApi.createSession(
              {
                robotId: robot.robotId,
                mode: 'MONITOR',
              },
              viewerAuth.token
            );
          } catch (createErr: any) {
            if (
              createErr?.status === 409 ||
              String(createErr?.message || '').includes('ROBOT_MEDIA_SESSION_ALREADY_OPEN')
            ) {
              const latestSessions = await mediaSessionApi
                .getSessions(viewerAuth.token)
                .catch(() => []);
              if (!isMounted) return null;
              let fallbackSession =
                latestSessions.find((s) => isSharedManualMonitorSession(s, robot.robotId)) ||
                latestSessions.find((s) => isObservableMonitorSession(s, robot.robotId));
              if (
                fallbackSession &&
                (fallbackSession.state === 'RINGING' ||
                  (fallbackSession.state === 'CONNECTING' && !fallbackSession.staffAccountId))
              ) {
                fallbackSession = await mediaSessionApi
                  .acceptSession(fallbackSession.sessionId, viewerAuth.token)
                  .catch(() => undefined);
                if (!isMounted) return null;
              }
              if (fallbackSession && isObservableMonitorSession(fallbackSession, robot.robotId)) {
                return fallbackSession;
              }
              setCallStatus('ERROR');
              setErrorMsg('Camera đang được sử dụng. Vui lòng thử lại sau.');
              setIsNegotiating(false);
              return null;
            }
            throw createErr;
          }
        };

        let creds: Awaited<ReturnType<typeof requestObserverCredentials>> | null = null;

        if (activeSession?.sessionId) {
          try {
            creds = await requestObserverCredentials(activeSession.sessionId);
          } catch (existingErr: any) {
            if (!isMounted || existingErr?.name === 'AbortError' || existingErr?.code === 'ABORTED') {
              return;
            }
            const errUpper = String(existingErr?.code || existingErr?.message || '').toUpperCase();
            if (
              existingErr?.status === 401 ||
              existingErr?.status === 403 ||
              errUpper.includes('MEDIA_CAMERA_CONNECTING') ||
              errUpper.includes('MEDIA_OBSERVERS_REQUIRE_MONITOR')
            ) {
              throw existingErr;
            }
            // Phiên cũ vừa đóng trước khi cấp observer-token -> tạo/lấy lại phiên mới
            activeSession = undefined;
          }
        }

        // Bước 3: POST /api/v1/media-sessions với mode MONITOR nếu chưa có phiên mở
        if (!creds) {
          if (!activeSession || reusedExistingSession) {
            const created = await createOrJoinManualMonitorSession();
            if (!isMounted) return;
            if (!created) return;
            activeSession = created;
          }

          if (!activeSession?.sessionId) {
            throw new Error('Không mở được phiên xem camera cho Robot này.');
          }

          // Bước 4: POST /api/v1/media-sessions/{sessionId}/observer-token (retry MEDIA_CAMERA_CONNECTING)
          creds = await requestObserverCredentials(activeSession.sessionId);
        }

        if (!isMounted) return;
        if (!creds?.url || !creds?.token || !activeSession?.sessionId) {
          throw new Error('Máy chủ chưa cho phép kết nối camera.');
        }

        if (web && (!isObservableMonitorSession(activeSession, robot.robotId) ||
            (creds.session && (creds.session.sessionId !== activeSession.sessionId ||
              creds.session.robotId !== robot.robotId || creds.session.mode !== 'MONITOR')))) {
          throw new Error('Thông tin phiên không khớp với camera đã chọn.');
        }
        setSessionCredentials({
          url: creds.url,
          token: creds.token,
          sessionId: activeSession.sessionId,
          robotId: robot.robotId,
          attempt: keyReload,
        });
        setCallStatus('CONNECTING');
        setIsNegotiating(false);
      } catch (err: any) {
        if (!isMounted || err?.name === 'AbortError' || err?.code === 'ABORTED') return;
        const friendlyMsg = translateCameraError(err);
        setCallStatus('ERROR');
        setErrorMsg(friendlyMsg);
        setIsNegotiating(false);

        // Tự động thử kết nối lại sau 8 giây nếu robot chưa kịp kết nối
        if (err?.status !== 401 && err?.status !== 403) {
          retryTimer = setTimeout(() => {
            if (isMounted) {
              setKeyReload((k) => k + 1);
            }
          }, 8000);
        }
      }
    };

    void initWebRtcCamera();

    return () => {
      isMounted = false;
      abortCtrl?.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [visible, wantsLive, web, robot?.robotId, keyReload]);

  // 2. Luồng dự phòng & song song: chỉ polling GET /api/v1/jobs/{jobId}/camera-preview.jpg
  // khi Staff thật sự chọn tab Ảnh MQTT (tránh kéo JPEG ngầm mỗi 1.8s lúc đang xem WebRTC)
  useEffect(() => {
    if (!visible || !robot?.robotId || cameraTab !== 'mqtt_preview') return;

    let alive = true;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let cachedAuth: { token: string } | null = null;
    let lastJobLookupAt = 0;

    const pollJobCameraPreview = async () => {
      try {
        if (!cachedAuth) {
          cachedAuth = await mediaSessionApi.acquireCameraViewerAuth();
        }
        if (!alive) return;

        let targetJobId = activeJobId || activeJob?.jobId || resolvedJobId;
        const now = Date.now();
        if (!targetJobId && now - lastJobLookupAt >= 10_000) {
          lastJobLookupAt = now;
          targetJobId = await mediaSessionApi.findRobotActiveOrLatestJobId(
            robot.robotId,
            cachedAuth.token
          );
          if (alive && targetJobId) {
            setResolvedJobId(targetJobId);
          }
        }

        if (targetJobId) {
          const preview = await mediaSessionApi.fetchJobCameraPreview(
            targetJobId,
            cachedAuth.token
          );
          if (!alive) return;

          if (preview.status === 200 && preview.dataUri) {
            setMqttPreviewFrame({
              dataUri: preview.dataUri,
              capturedAt: preview.capturedAt,
              revision: preview.revision,
            });
            setMqttPreviewMessage(
              preview.capturedAt
                ? `Ảnh camera từ phiên quét lúc ${new Date(preview.capturedAt).toLocaleTimeString('vi-VN')}`
                : 'Đang nhận ảnh từ camera robot'
            );
          } else if (web) {
            setMqttPreviewFrame(null);
            setMqttPreviewMessage(preview.status === 204
              ? 'Chưa nhận được ảnh mới từ robot.'
              : preview.status === 404
              ? 'Nhiệm vụ này chưa có phiên quét bản đồ.'
              : 'Không tải được ảnh quét. Kiểm tra kết nối và quyền truy cập.');
          } else if (preview.status === 204) {
            setMqttPreviewMessage('Chưa nhận được ảnh mới từ robot.');
          }
        } else {
          setMqttPreviewMessage('Chưa có phiên quét bản đồ đang chạy trên Robot.');
        }
      } catch {
        cachedAuth = null;
        if (alive) {
          setMqttPreviewMessage('Đang kiểm tra luồng ảnh camera từ phiên quét...');
        }
      }

      if (alive) {
        pollTimer = setTimeout(pollJobCameraPreview, MQTT_PREVIEW_POLL_MS);
      }
    };

    void pollJobCameraPreview();

    return () => {
      alive = false;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [visible, robot?.robotId, cameraTab, activeJobId, activeJob?.jobId, resolvedJobId]);

  const handleMessage = useCallback((msg: MediaPlayerEvent) => {
    if (msg.type !== 'status') return;
    const failed = ['DISCONNECTED', 'FAILED', 'EXPIRED', 'CAMERA_LOST', 'TIMEOUT', 'ERROR'].includes(msg.status);
    setCallStatus(failed ? 'ERROR' : msg.status);
    if (msg.error || failed) setErrorMsg(translateCameraError({ message: msg.error }));
  }, []);

  const handleReloadCall = useCallback(() => {
    if (web) setCameraTab('webrtc');
    setCallStatus('INIT');
    setErrorMsg(null);
    setKeyReload((k) => k + 1);
  }, [web]);

  const handleModalClose = useCallback(() => {
    playerRef.current?.send({ type: 'leaveRoom' });
    onClose();
  }, [onClose]);

  const isWebRtcLive = callStatus === 'CONNECTED';
  const hasMqttFallbackFrame = Boolean(mqttPreviewFrame?.dataUri) && (!web || cameraTab === 'mqtt_preview');

  const hasParentBatterySync = battery !== undefined;

  useEffect(() => {
    const targetRobotId = robot?.robotId;
    if (!visible || !targetRobotId) {
      setPolledBattery(null);
      return;
    }

    // Nếu MapScreen đã đồng bộ pin xuống modal qua prop thì tránh poll song song trừ khi bấm tải lại
    if (hasParentBatterySync && keyReload === 0) {
      return;
    }

    let cancelled = false;
    setPolledBattery((prev) => (prev?.robotId === targetRobotId ? prev : null));

    const fetchBattery = async () => {
      try {
        const res = await robotApi.getRobotBattery(targetRobotId);
        if (!cancelled && res && (!res.robotId || res.robotId === targetRobotId)) {
          setPolledBattery(res);
        }
      } catch {
        // Giữ dữ liệu pin gần nhất hoặc prop cha khi polling gặp lỗi mạng
      }
    };

    void fetchBattery();
    if (hasParentBatterySync) {
      return () => {
        cancelled = true;
      };
    }

    const timer = setInterval(() => {
      void fetchBattery();
    }, BATTERY_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [visible, robot?.robotId, keyReload, hasParentBatterySync]);

  const effectiveBattery = pickNewerRobotBattery(battery, polledBattery, robot?.robotId);
  const batteryDisplay = formatRobotBatteryDisplay(effectiveBattery, robot);
  const validPose = normalizeRobotPose(robotPose);

  const effectiveStatusLabel =
    web && cameraTab === 'mqtt_preview' && !hasMqttFallbackFrame
      ? 'Chưa có ảnh'
      : isWebRtcLive
      ? 'Trực tiếp'
      : hasMqttFallbackFrame
        ? 'Ảnh mới nhất'
        : statusLabel(callStatus);

  const effectiveStatusColor =
    isWebRtcLive || hasMqttFallbackFrame ? '#059669' : statusColor(callStatus);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleModalClose}>
      <SafeAreaView style={styles.container}>
        {/* HEADER */}
        <View style={styles.header}>
          <View style={styles.identity}>
            <Bot size={22} color="#88C8D1" />
            <View style={styles.identityText}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {(isWebRtcLive || hasMqttFallbackFrame) && (
                  <Animated.View style={[styles.liveIndicator, { opacity: pulseAnim }]} />
                )}
                <Text style={styles.title} numberOfLines={1}>
                  Camera robot
                </Text>
              </View>
              <Text style={styles.subtitle} numberOfLines={2}>
                {userMessage(robot?.robotName && robot.robotName !== 'string' ? robot.robotName : robot?.robotCode, 'Robot AMR')} · Chế độ chỉ xem
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.headerExitButton}
            onPress={handleModalClose}
            activeOpacity={0.8}
            accessibilityLabel="Thoát màn hình Robot"
          >
            <LogOut size={14} color="#FFFFFF" strokeWidth={2.5} />
            <Text style={styles.headerExitButtonText}>Đóng</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {/* STATS BAR */}
          <View style={styles.statsRow}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>PIN</Text>
              <Text style={[styles.statValue, { color: batteryDisplay.tintColor }]} numberOfLines={1}>
                {batteryDisplay.detailText}
              </Text>
              {!!batteryDisplay.subText && (
                <Text style={styles.statSubText} numberOfLines={1}>
                  {batteryDisplay.subText}
                </Text>
              )}
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TỌA ĐỘ (m)</Text>
              <Text style={styles.statValue} numberOfLines={1}>
                {validPose
                  ? `${validPose.xM.toFixed(2)}, ${validPose.yM.toFixed(2)}`
                  : 'Chưa định vị'}
              </Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TRẠNG THÁI CAMERA</Text>
              <Text
                style={[styles.statValue, { color: effectiveStatusColor, fontSize: 12 }]}
                numberOfLines={1}
              >
                {effectiveStatusLabel}
              </Text>
            </View>
          </View>

          {/* ================= 1. CAMERA & 2-WAY AUDIO TALK ================= */}
          <View style={styles.cameraBox}>
            <View style={styles.cameraHeaderRow}>
              <View style={styles.cameraHeaderLeft}>
                <Video size={16} color="#88C8D1" />
                <Text style={styles.cameraHeaderTitle}>Nguồn camera</Text>
              </View>
              <View style={[styles.liveStatusTag, { backgroundColor: effectiveStatusColor }]}>
                <Text style={styles.liveStatusText}>{effectiveStatusLabel}</Text>
              </View>
            </View>

            {/* Thanh chọn nguồn Camera đồng bộ với Web Admin (LiveMapping.jsx) */}
            <View style={styles.sourceTabsRow}>
              <TouchableOpacity
                style={[
                  styles.sourceTabBtn,
                  cameraTab === 'webrtc' && styles.sourceTabBtnActive,
                ]}
                onPress={() => setCameraTab('webrtc')}
                activeOpacity={0.8}
              >
                <Video size={12} color={cameraTab === 'webrtc' ? '#FFFFFF' : '#B4C8D3'} />
                <Text
                  style={[
                    styles.sourceTabText,
                    cameraTab === 'webrtc' && styles.sourceTabTextActive,
                  ]}
                >
                  Trực tiếp
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.sourceTabBtn,
                  cameraTab === 'mqtt_preview' && styles.sourceTabBtnActive,
                ]}
                onPress={() => setCameraTab('mqtt_preview')}
                activeOpacity={0.8}
              >
                <Camera size={12} color={cameraTab === 'mqtt_preview' ? '#FFFFFF' : '#B4C8D3'} />
                <Text
                  style={[
                    styles.sourceTabText,
                    cameraTab === 'mqtt_preview' && styles.sourceTabTextActive,
                  ]}
                >
                  Ảnh bản đồ
                </Text>
              </TouchableOpacity>

              {!web && (
                <TouchableOpacity
                  style={[
                    styles.sourceTabBtn,
                    cameraTab === 'pi_lan' && styles.sourceTabBtnActive,
                  ]}
                  onPress={() => setCameraTab('pi_lan')}
                  activeOpacity={0.8}
                >
                  <Radio size={12} color={cameraTab === 'pi_lan' ? '#FFFFFF' : '#B4C8D3'} />
                  <Text
                    style={[
                      styles.sourceTabText,
                      cameraTab === 'pi_lan' && styles.sourceTabTextActive,
                    ]}
                  >
                    Mạng nội bộ
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Video Player Container */}
            {cameraTab === 'pi_lan' ? (
              <View style={{ padding: 8, backgroundColor: '#020617' }}>
                <RobotCameraStreamView
                  height={230}
                  showControls
                  robot={robot}
                  battery={effectiveBattery}
                />
              </View>
            ) : cameraTab === 'mqtt_preview' ? (
              <View style={styles.videoPlayerContainer}>
                {mqttPreviewFrame?.dataUri ? (
                  <View style={{ flex: 1 }}>
                    <Image
                      source={{ uri: mqttPreviewFrame.dataUri }}
                      style={styles.mqttPreviewImage}
                      resizeMode="contain"
                    />
                    <View style={styles.mqttTimestampBadge}>
                      <Text style={styles.mqttTimestampText}>{mqttPreviewMessage}</Text>
                    </View>
                  </View>
                ) : (
                  <View style={styles.connectingOverlay}>
                    <Camera size={32} color="#88C8D1" />
                    <Text style={styles.connectingText}>Ảnh quét bản đồ</Text>
                    <Text style={styles.connectingSubText}>{mqttPreviewMessage}</Text>
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.videoPlayerContainer}>
                {wantsLive && sessionCredentials && sessionCredentials.robotId === robot?.robotId &&
                  sessionCredentials.attempt === keyReload && (
                    <MediaPlayer
                      key={`${sessionCredentials.sessionId}-${keyReload}`}
                      ref={playerRef}
                      mode="MONITOR"
                      existingSessionId={sessionCredentials.sessionId}
                      robotId={robot.robotId}
                      livekitUrl={sessionCredentials.url}
                      livekitToken={sessionCredentials.token}
                      onEvent={handleMessage}
                    />
                  )}

                {/* Tự động hiển thị ảnh camera-preview.jpg (Fallback giống LiveMapping.jsx) khi WebRTC đang chờ hoặc bận */}
                {!isWebRtcLive && hasMqttFallbackFrame && mqttPreviewFrame && (
                  <View style={styles.fallbackPreviewOverlay}>
                    <Image
                      source={{ uri: mqttPreviewFrame.dataUri }}
                      style={styles.mqttPreviewImage}
                      resizeMode="contain"
                    />
                    <View style={styles.mqttTimestampBadge}>
                      <Text style={styles.mqttTimestampText}>
                        {mqttPreviewMessage}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Loading overlay when connecting and no fallback frame */}
                {!isWebRtcLive &&
                  !hasMqttFallbackFrame &&
                  callStatus !== 'ENDED' &&
                  callStatus !== 'ERROR' && (
                    <View style={styles.connectingOverlay}>
                      <ActivityIndicator size="large" color="#88C8D1" />
                      <Text style={styles.connectingText}>
                        {isNegotiating
                          ? 'Đang mở phiên xem camera robot...'
                          : statusLabel(callStatus)}
                      </Text>
                      <Text style={styles.connectingSubText}>
                        {isNegotiating
                          ? 'Đang chờ robot truyền hình ảnh…'
                          : 'Đang kết nối luồng video trực tiếp từ Robot...'}
                      </Text>
                    </View>
                  )}

                {/* Error overlay when both WebRTC and MQTT preview are unavailable */}
                {callStatus === 'ERROR' && !hasMqttFallbackFrame && (
                  <View style={styles.errorOverlay}>
                    <WifiOff size={36} color="#EF4444" />
                    <Text style={styles.errorTitle}>Chưa nhận được tín hiệu Camera</Text>
                    <Text style={styles.errorMsg} numberOfLines={3}>
                      {errorMsg || 'Không thể kết nối với camera robot.'}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                      <TouchableOpacity style={styles.retryBtn} onPress={handleReloadCall}>
                        <RefreshCw size={14} color="#FFFFFF" />
                        <Text style={styles.retryBtnText}>Kết nối lại</Text>
                      </TouchableOpacity>
                      {!web && (
                        <TouchableOpacity
                          style={[styles.retryBtn, { backgroundColor: '#385665' }]}
                          onPress={() => setCameraTab('pi_lan')}
                        >
                          <Radio size={14} color="#FFFFFF" />
                          <Text style={styles.retryBtnText}>Mạng nội bộ</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* View-Only Status & Reload Row (MONITOR never enables mic or speaker audio) */}
            <View style={styles.audioControlsRow}>
              <View style={[styles.audioBtn, styles.audioBtnNormal]}>
                <MicOff size={18} color="#B4C8D3" />
                <Text style={styles.audioBtnText}>
                  Chỉ xem camera · Không thu/phát âm thanh
                </Text>
              </View>

              <TouchableOpacity
                style={styles.refreshCallBtn}
                onPress={handleReloadCall}
                accessibilityLabel="Kết nối lại camera"
              >
                <RefreshCw size={16} color="#88C8D1" />
              </TouchableOpacity>
            </View>
          </View>

          {/* ACTIVE JOB INFO */}
          {activeJob && (
            <View style={styles.jobCard}>
              <Text style={styles.jobTitle}>NHIỆM VỤ ĐANG THỰC HIỆN</Text>
              <Text style={styles.jobText}>
                {formatJobStatusVi(activeJob.status).label}
              </Text>
              <Text style={styles.jobSubText}>
                Mức ưu tiên {activeJob.priority}
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#132635' },
  header: {
    backgroundColor: '#142837',
    paddingTop: 12,
    paddingHorizontal: 18,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1E394B',
  },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  identityText: { flex: 1, marginLeft: 10 },
  title: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  subtitle: { color: '#B4C8D3', fontSize: 11, marginTop: 2 },
  liveIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  headerExitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#385665',
  },
  headerExitButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  content: { padding: 14, paddingBottom: 40 },
  statsRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  statCard: {
    flex: 1,
    minHeight: 64,
    backgroundColor: '#1E394B',
    borderRadius: 10,
    padding: 9,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#385665',
  },
  statLabel: { color: '#B4C8D3', fontWeight: '700', fontSize: 9 },
  statValue: { color: '#FFFFFF', fontWeight: '800', fontSize: 13, marginTop: 3 },
  statSubText: { color: '#B4C8D3', fontWeight: '600', fontSize: 10, marginTop: 2 },

  // Camera & Talk Card
  cameraBox: {
    backgroundColor: '#1E394B',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#385665',
    marginBottom: 14,
  },
  cameraHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#142837',
    borderBottomWidth: 1,
    borderBottomColor: '#385665',
  },
  cameraHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cameraHeaderTitle: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
  liveStatusTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  liveStatusText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  sourceTabsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#142837',
    borderBottomWidth: 1,
    borderBottomColor: '#1E394B',
  },
  sourceTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 42,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: '#1E394B',
    borderWidth: 1,
    borderColor: '#385665',
  },
  sourceTabBtnActive: {
    backgroundColor: '#286477',
    borderColor: '#88C8D1',
  },
  sourceTabText: {
    color: '#B4C8D3',
    fontSize: 10,
    fontWeight: '700',
  },
  sourceTabTextActive: {
    color: '#FFFFFF',
  },
  videoPlayerContainer: {
    width: '100%',
    height: 250,
    backgroundColor: '#000000',
    position: 'relative',
  },
  fallbackPreviewOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000000',
  },
  mqttPreviewImage: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
  },
  mqttTimestampBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    right: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  mqttTimestampText: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'center',
  },
  connectingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  connectingText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  connectingSubText: {
    color: '#B4C8D3',
    fontSize: 11,
    textAlign: 'center',
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: 16,
  },
  errorTitle: {
    color: '#EF4444',
    fontWeight: '700',
    fontSize: 14,
  },
  errorMsg: {
    color: '#B4C8D3',
    fontSize: 11,
    textAlign: 'center',
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#286477',
    paddingHorizontal: 14,
    minHeight: 44,
    paddingVertical: 7,
    borderRadius: 8,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },

  // Audio Talk Controls
  audioControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    backgroundColor: '#142837',
  },
  audioBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: 8,
  },
  audioBtnNormal: {
    backgroundColor: '#1E394B',
    borderWidth: 1,
    borderColor: '#385665',
  },
  micBtnActive: {
    backgroundColor: '#059669',
  },
  audioMutedBtn: {
    backgroundColor: '#451A1A',
    borderWidth: 1,
    borderColor: '#7F1D1D',
  },
  audioBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  refreshCallBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: '#1E394B',
    borderWidth: 1,
    borderColor: '#385665',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Job Card
  jobCard: {
    backgroundColor: '#1E394B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#385665',
  },
  jobTitle: { color: '#88C8D1', fontSize: 10, fontWeight: '800' },
  jobText: { color: '#F8FAFC', fontSize: 14, fontWeight: '800', marginTop: 4 },
  jobSubText: { color: '#B4C8D3', fontSize: 11, marginTop: 2 },
});
