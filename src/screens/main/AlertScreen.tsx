import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import {
  Phone,
  PhoneCall,
  ShieldAlert,
  Check,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Eye,
  AlertTriangle,
  Video,
  Navigation,
  Clock,
  MapPin,
  Package,
  PackageCheck,
  Truck,
  Bell,
  ArrowRight,
} from 'lucide-react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Colors, Spacing, BorderRadius, Shadows } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { incidentApi } from '../../api/modules/incident.api';
import { alertApi } from '../../api/modules/alert.api';
import { deliveryApi, type DeliveryResponse } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { mediaSessionApi, MediaSessionMode } from '../../api/modules/mediaSession.api';
import { getAlertPollingPlan } from '../../api/pollingPolicy';
import { apiClient } from '../../api/client';
import { IncidentResponse, AlertResponse, JobResponse } from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useDeliveryNotificationStore } from '../../store/useDeliveryNotificationStore';
import { useSosContextStore } from '../../store/useSosContextStore';
import {
  alertRecipientsIncludesAccount,
  buildDeliveryNotificationScopeKey,
  enrichDeliveryNotificationsWithCatalog,
  extractJobIdFromAlert,
  isNotFoundApiError,
} from './deliveryNotifications';
import {
  loadCompletedDeliveryNotificationKeys,
  saveCompletedDeliveryNotificationKeys,
} from './deliveryNotificationStorage';
import {
  deliveryPhase,
  expectedDeliveryAccount,
  handoffResponse,
  handoffResponseKey,
  selectedRunningStep,
} from './deliveryHandoff';
import {
  buildNormalStaffDeliveryFeed,
  DeliveryAlertTone,
  evaluateStaffSosDutyAccess,
  extractServiceRequestIdFromAlert,
  isDeliveryNotificationAlert,
  NormalDeliveryFeedItem,
  resolveDeliveryAlertServerAction,
} from './staffSosDuty';
import { MainTabParamList } from '../../types/navigation';
import { SOSCallModal } from '../../components/sos/SOSCallModal';
import { SOSStreamModal } from '../../components/sos/SOSStreamModal';
import { FallDetectionModal } from '../../components/sos/FallDetectionModal';
import { MediaCallModal, MediaSessionEndPayload } from '../../components/media/MediaCallModal';
import { formatFallLocationSummary } from '../../components/map/sosResponseRoute';
import {
  buildSosScopeKey,
  canActOnSosCompletion,
  canActOnSosDecision,
  classifyCameraMonitorOpenError,
  classifyEmergencyAlertKind,
  EmergencyAlertKind,
  extractSosConfirmationMeta,
  getFallConfirmationActionState,
  getMediaViewerPolicyForMode,
  isCameraViewOnlyEmergency,
  isNonVoluntaryEndReason,
  isSosButtonIncident,
  isTerminalIncidentStatus,
  needsIncidentLookupForSosClassification,
  reconcileMediaSessionEnd,
  SosCallSessionContext,
  submitSosCloseRetry,
  submitSosCompleteDecision,
  submitSosConfirmDecision,
  submitSosFalseAlarmDecision,
  validateFalseAlarmReason,
  validateResolutionNote,
} from './sosDecision';
import {
  findMatchingRingingAssistAlert,
  mergeBackgroundOpenAlerts,
  pickNextUrgentAlertToPrompt,
} from './sosAlertWatchdog';

interface ActiveCallTarget {
  robotId: string;
  robotName: string;
  mode: MediaSessionMode;
  incidentId?: string;
  alertId?: string;
  sessionId?: string;
  livekitUrl?: string;
  livekitToken?: string;
  startedAt?: string;
  externalError?: string | null;
  alertItem: AlertResponse;
}

function formatShortTime(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function getSosRoutingStatusLabel(status?: string): string | null {
  switch ((status || '').toUpperCase()) {
    case 'ASSIGNED':
      return 'Đã phân công trực SOS';
    case 'NO_MONITORING_ROOM':
      return 'Chưa cấu hình phòng trực SOS';
    case 'ROOM_UNAVAILABLE':
      return 'Phòng trực SOS chưa sẵn sàng';
    case 'NO_ACTIVE_SHIFT':
      return 'Chưa có ca trực hoạt động';
    case 'AMBIGUOUS_SHIFT':
      return 'Trùng nhiều ca trực hoạt động';
    default:
      return status || null;
  }
}

export const AlertScreen: React.FC = () => {
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList>>();
  const [showSOSCall, setShowSOSCall] = useState(false);
  const [showSOSStream, setShowSOSStream] = useState(false);
  const [showFallDetail, setShowFallDetail] = useState(false);

  // Trạng thái cuộc gọi mục tiêu duy nhất — tránh ghép nhầm robot, incident, session
  const [activeCall, setActiveCall] = useState<ActiveCallTarget | null>(null);
  const activeCallRef = useRef<ActiveCallTarget | null>(null);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  const [inFlightAlertId, setInFlightAlertIdState] = useState<string | null>(null);
  const inFlightAlertIdRef = useRef<string | null>(null);
  const setInFlightAlertId = useCallback((val: string | null) => {
    inFlightAlertIdRef.current = val;
    setInFlightAlertIdState(val);
  }, []);
  const [isRetryingCamera, setIsRetryingCamera] = useState(false);
  const [decisionInFlightIncidentId, setDecisionInFlightIncidentId] = useState<string | null>(null);
  const [recentFocusedIncidentId, setRecentFocusedIncidentId] = useState<string | null>(null);
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView> | null>(null);
  const cardYByIncidentRef = useRef<Record<string, number>>({});
  const inFlightDecisionSetRef = useRef<Set<string>>(new Set());
  const handledSessionIdsRef = useRef<Set<string>>(new Set());
  const resolvingPopupAlertIdsRef = useRef<Set<string>>(new Set());
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [callFeedbackByIncident, setCallFeedbackByIncident] = useState<Record<string, string>>({});
  const [locationSummaryByIncident, setLocationSummaryByIncident] = useState<Record<string, string>>({});

  // Modal nhập lý do báo nhầm SOS
  const [falseAlarmTarget, setFalseAlarmTarget] = useState<{
    incident: IncidentResponse;
    alertItem: AlertResponse;
  } | null>(null);
  const falseAlarmTargetRef = useRef(falseAlarmTarget);
  useEffect(() => {
    falseAlarmTargetRef.current = falseAlarmTarget;
  }, [falseAlarmTarget]);
  const [falseAlarmNote, setFalseAlarmNote] = useState('');
  const [falseAlarmNoteError, setFalseAlarmNoteError] = useState<string | null>(null);

  // Modal nhập resolutionNote khi Xác nhận kết thúc SOS (/resolve -> /close)
  const [completeTarget, setCompleteTarget] = useState<{
    incident: IncidentResponse;
    alertItem: AlertResponse;
  } | null>(null);
  const completeTargetRef = useRef(completeTarget);
  useEffect(() => {
    completeTargetRef.current = completeTarget;
  }, [completeTarget]);
  const [completeNote, setCompleteNote] = useState('');
  const [completeNoteError, setCompleteNoteError] = useState<string | null>(null);

  const showFallDetailRef = useRef(showFallDetail);
  useEffect(() => {
    showFallDetailRef.current = showFallDetail;
  }, [showFallDetail]);

  const showSOSCallRef = useRef(showSOSCall);
  useEffect(() => {
    showSOSCallRef.current = showSOSCall;
  }, [showSOSCall]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
    };
  }, []);

  const [liveIncidents, setLiveIncidents] = useState<IncidentResponse[]>([]);
  const liveIncidentsRef = useRef<IncidentResponse[]>([]);
  useEffect(() => {
    liveIncidentsRef.current = liveIncidents;
  }, [liveIncidents]);
  const [isLoadingIncidents, setIsLoadingIncidents] = useState(false);
  const [liveAlerts, setLiveAlerts] = useState<AlertResponse[]>([]);
  const liveAlertsRef = useRef<AlertResponse[]>([]);
  useEffect(() => {
    liveAlertsRef.current = liveAlerts;
  }, [liveAlerts]);
  const [isLoadingAlerts, setIsLoadingAlerts] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState<AlertResponse | null>(null);
  const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null);

  const isFocused = useIsFocused();
  const isPollingRef = useRef(false);
  const incidentLookupCooldownRef = useRef<Record<string, number>>({});
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );
  const appStateRef = useRef<AppStateStatus>(appState);

  const currentUser = useAuthStore((s) => s.user);
  const currentServerUrl = apiClient.getBaseUrl();
  const currentAccountKey = currentUser?.accountId || currentUser?.username;
  const userAccountIdRef = useRef<string | undefined>(currentAccountKey);
  useEffect(() => {
    userAccountIdRef.current = currentUser?.accountId || currentUser?.username;
  }, [currentUser]);

  const completedCallsByScope = useSosContextStore((s) => s.completedCallsByScope);
  const recordCompletedCall = useSosContextStore((s) => s.recordCompletedCall);
  const clearCompletedCall = useSosContextStore((s) => s.clearCompletedCall);
  const setActiveSosIncident = useSosContextStore((s) => s.setActiveSosIncident);
  const clearActiveSosIncident = useSosContextStore((s) => s.clearActiveSosIncident);
  const invalidateRouteForIncident = useSosContextStore((s) => s.invalidateRouteForIncident);

  const staffMe = useStaffProfileStore((s) => s.staffMe);
  const shifts = useStaffProfileStore((s) => s.shifts);
  const rooms = useSosDutyStore((s) => s.rooms);
  const rawDeliveryNotifications = useDeliveryNotificationStore((s) => s.notifications);
  const notificationJobsById = useDeliveryNotificationStore((s) => s.jobsById);
  const notificationDeliveriesByRequestId = useDeliveryNotificationStore(
    (s) => s.deliveriesByRequestId
  );
  const syncDeliveryNotifications = useDeliveryNotificationStore((s) => s.syncNow);
  const [alertJobsById, setAlertJobsById] = useState<Record<string, JobResponse>>({});
  const alertJobsByIdRef = useRef<Record<string, JobResponse>>({});
  const [alertDeliveriesByRequestId, setAlertDeliveriesByRequestId] = useState<
    Record<string, DeliveryResponse>
  >({});
  const alertDeliveriesByRequestIdRef = useRef<Record<string, DeliveryResponse>>({});
  const missingAlertJobIdsRef = useRef<Set<string>>(new Set());
  const missingAlertDeliveryIdsRef = useRef<Set<string>>(new Set());
  const [busyDeliveryAlertId, setBusyDeliveryAlertId] = useState<string | null>(null);
  const deliveryScopeKey = buildDeliveryNotificationScopeKey(
    currentServerUrl,
    currentUser?.accountId
  );
  const [completedDeliveryKeys, setCompletedDeliveryKeys] = useState<string[]>([]);
  const completedDeliveryKeysRef = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    completedDeliveryKeysRef.current = [];
    setCompletedDeliveryKeys([]);
    if (!deliveryScopeKey) return;
    void loadCompletedDeliveryNotificationKeys(deliveryScopeKey).then((keys) => {
      if (cancelled) return;
      completedDeliveryKeysRef.current = keys;
      setCompletedDeliveryKeys(keys);
    });
    return () => {
      cancelled = true;
    };
  }, [deliveryScopeKey]);

  const markDeliveryNotificationsCompleted = useCallback(
    async (keysToAdd: string[]) => {
      const normalizedAdds = (keysToAdd || [])
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean);
      if (normalizedAdds.length === 0) return;
      const merged = Array.from(
        new Set([...(completedDeliveryKeysRef.current || []), ...normalizedAdds])
      ).slice(-300);
      completedDeliveryKeysRef.current = merged;
      setCompletedDeliveryKeys(merged);
      if (deliveryScopeKey) {
        await saveCompletedDeliveryNotificationKeys(deliveryScopeKey, merged);
      }
    },
    [deliveryScopeKey]
  );

  const sosDutyAccess = React.useMemo(
    () =>
      evaluateStaffSosDutyAccess({
        user: currentUser,
        staffMe,
        shifts,
        rooms,
        incidents: liveIncidents,
      }),
    [currentUser, staffMe, shifts, rooms, liveIncidents]
  );
  const isSosDuty = sosDutyAccess.isSosDuty;

  useEffect(() => {
    if (!currentAccountKey) return;
    void useStaffProfileStore.getState().ensureLoaded(false);
    void useSosDutyStore.getState().ensureRoomsLoaded(false);
  }, [currentAccountKey, isFocused]);

  // Khi rời khỏi tab Cảnh báo (bấm trực tiếp sang Bản đồ hoặc tab khác), đóng các modal chi tiết còn mở
  // để tuyệt đối không còn native backdrop/overlay kẹt cảm ứng khi quay lại.
  useEffect(() => {
    const unsubscribe = navigation.addListener('blur', () => {
      setShowFallDetail(false);
      setShowSOSCall(false);
      setShowSOSStream(false);
      setFalseAlarmTarget(null);
      setCompleteTarget(null);
    });
    return unsubscribe;
  }, [navigation]);

  const scheduleAfterModalDismiss = useCallback((fn: () => void, hadModalOpen: boolean) => {
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    if (!hadModalOpen) {
      fn();
      return;
    }
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      fn();
    }, 90);
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      appStateRef.current = nextAppState;
      setAppState(nextAppState);
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // Helper: lấy robotId từ alert/incident một cách an toàn (KHÔNG fallback sang robot khác)
  const getRobotIdFromAlert = useCallback((alertItem?: AlertResponse | null): string | undefined => {
    if (!alertItem) return undefined;
    if (alertItem.incidentId) {
      const inc =
        liveIncidentsRef.current.find((i) => i.incidentId === alertItem.incidentId) ||
        liveIncidents.find((i) => i.incidentId === alertItem.incidentId);
      if (inc?.robotId) return inc.robotId;
    }
    const data = alertItem.dataJson || {};
    if (data.robotId) return String(data.robotId);
    if (data.robot_id) return String(data.robot_id);
    return undefined;
  }, [liveIncidents]);

  const getLinkedIncidentForAlert = useCallback(
    (alertItem?: AlertResponse | null, explicitIncident?: IncidentResponse | null): IncidentResponse | undefined => {
      if (explicitIncident) return explicitIncident;
      if (!alertItem?.incidentId) return undefined;
      return (
        liveIncidents.find((i) => i.incidentId === alertItem.incidentId) ||
        liveIncidentsRef.current.find((i) => i.incidentId === alertItem.incidentId)
      );
    },
    [liveIncidents]
  );

  const getAlertKind = useCallback(
    (alertItem?: AlertResponse | null, explicitIncident?: IncidentResponse | null): EmergencyAlertKind => {
      if (!alertItem) return 'OTHER';
      const linkedInc = getLinkedIncidentForAlert(alertItem, explicitIncident);
      return classifyEmergencyAlertKind(alertItem, linkedInc);
    },
    [getLinkedIncidentForAlert]
  );

  // Helper: nhận diện riêng cảnh báo té ngã (AUTO_FALL)
  const isFallDetectionAlert = useCallback(
    (alertItem?: AlertResponse | null, incident?: IncidentResponse | null): boolean => {
      return getAlertKind(alertItem, incident) === 'AUTO_FALL';
    },
    [getAlertKind]
  );

  // Badge nhấp nháy animation cho cảnh báo khẩn cấp (chỉ chạy ở chế độ trực SOS)
  const flashAnim = useRef(new Animated.Value(1)).current;
  const hasUrgent =
    isSosDuty &&
    liveAlerts.some((a) => {
      if (a.status !== 'OPEN') return false;
      const kind = getAlertKind(a);
      return (
        a.severity === 'CRITICAL' ||
        kind === 'AUTO_FALL' ||
        kind === 'AUTO_GESTURE_SOS' ||
        kind === 'BUTTON_SOS'
      );
    });

  const fetchIncidentLocationSummary = useCallback(async (incidentId: string) => {
    if (!incidentId) return;
    try {
      const loc = await incidentApi.getIncidentLocation(incidentId);
      const summary = formatFallLocationSummary(loc);
      if (summary) {
        setLocationSummaryByIncident((prev) => ({
          ...prev,
          [incidentId]: summary,
        }));
      }
    } catch {
      // Giữ nguyên nếu chưa có quyền hoặc BE chưa trả /location
    }
  }, []);

  // Luồng CAMERA CHỈ XEM (MONITOR, không audio) cho Phát hiện té ngã & Phát hiện SOS tự động (GESTURE_SOS / AI_GESTURE_SOS)
  const openViewOnlyCameraForAlert = async (
    alertItem: AlertResponse,
    opts?: { isRetry?: boolean }
  ) => {
    const isRetry = Boolean(opts?.isRetry);
    if (!isRetry && inFlightAlertIdRef.current) return;
    if (isRetry) {
      setIsRetryingCamera(true);
    } else {
      setInFlightAlertId(alertItem.alertId);
    }
    setShowFallDetail(false);
    setShowSOSCall(false);
    setShowSOSStream(false);
    setFalseAlarmTarget(null);
    setCompleteTarget(null);
    setSelectedAlert(alertItem);

    try {
      const incidentId = alertItem.incidentId || undefined;
      let currentIncident: IncidentResponse | undefined = incidentId
        ? getLinkedIncidentForAlert(alertItem)
        : undefined;

      if (incidentId) {
        void fetchIncidentLocationSummary(incidentId);
        try {
          const fresh = await incidentApi.getIncidentDetail(incidentId);
          if (fresh) {
            currentIncident = fresh;
            upsertIncident(fresh);
          }
        } catch (detailErr) {
          console.log('Error fetching incident detail for camera view:', detailErr);
        }
      }

      if (currentIncident && isTerminalIncidentStatus(currentIncident.status)) {
        if (isRetry) setActiveCall(null);
        Alert.alert(
          'Sự cố đã kết thúc',
          `Sự cố này đã ở trạng thái ${currentIncident.status}. Không cần mở camera xem lại.`
        );
        return;
      }

      // Kiểm tra phân loại lần cuối sau khi có incident mới nhất: nếu thực sự là nút bấm SOS -> giữ luồng ASSIST 2 chiều
      const verifiedKind = classifyEmergencyAlertKind(alertItem, currentIncident);
      if (verifiedKind === 'BUTTON_SOS') {
        if (!isRetry) setInFlightAlertId(null);
        await handleAcceptSosCall(alertItem);
        return;
      }

      const targetRobotId = currentIncident?.robotId || getRobotIdFromAlert(alertItem);
      if (!targetRobotId) {
        const noRobotErr = 'Không tìm thấy Robot gắn với cảnh báo này. Vui lòng kiểm tra lại sự cố.';
        if (isRetry) {
          setActiveCall((prev) => (prev ? { ...prev, externalError: noRobotErr } : prev));
        } else {
          Alert.alert('Không thể xác định Robot', noRobotErr);
        }
        return;
      }

      const robotDisplayName =
        alertItem.dataJson?.robot_code ||
        alertItem.dataJson?.robot ||
        `Robot ${targetRobotId.slice(0, 8)}`;

      const isAdminActor = (currentUser?.role || '').toUpperCase().replace(/^ROLE_/, '') === 'ADMIN';
      const isAuthorizedForAlertAck =
        !currentIncident?.sosResponderAccountId ||
        isAdminActor ||
        currentIncident.sosResponderAccountId === currentUser?.accountId;

      // Chỉ acknowledge alert nếu đúng người được phân công; KHÔNG gọi incidentApi.acknowledgeIncident sớm
      // để tránh làm kẹt quyền khi POST /confirm trên BE (BE sẽ tự acknowledge cho đúng sosResponder)
      if (alertItem.status === 'OPEN' && isAuthorizedForAlertAck) {
        await alertApi.acknowledgeAlert(alertItem.alertId).catch((err) => {
          console.log('Error acknowledging alert on view camera:', err);
        });
      }

      // Tìm phiên MONITOR hiện có của sự cố (ưu tiên đúng media_session_id hoặc phiên đang RINGING/ACTIVE)
      const sessions = await mediaSessionApi.getSessions().catch(() => []);
      const actorAccountId = currentUser?.accountId;
      const hintedSessionId =
        typeof alertItem.dataJson?.media_session_id === 'string'
          ? alertItem.dataJson.media_session_id.trim()
          : '';
      const openMonitorSessions = (sessions || []).filter(
        (s) =>
          s.robotId === targetRobotId &&
          s.mode === 'MONITOR' &&
          (!incidentId || !s.incidentId || s.incidentId === incidentId) &&
          (s.state === 'RINGING' ||
            s.state === 'CONNECTING' ||
            s.state === 'ACTIVE' ||
            s.state === 'RECONNECTING')
      );
      let targetSession =
        (hintedSessionId
          ? openMonitorSessions.find((s) => s.sessionId === hintedSessionId)
          : undefined) ||
        openMonitorSessions.find(
          (s) =>
            !actorAccountId ||
            !s.staffAccountId ||
            s.staffAccountId === actorAccountId
        );

      if (!targetSession) {
        try {
          targetSession = await mediaSessionApi.createSession({
            robotId: targetRobotId,
            incidentId,
            mode: 'MONITOR',
          });
        } catch (createErr: any) {
          const friendlyError = classifyCameraMonitorOpenError(
            createErr,
            sessions,
            targetRobotId,
            currentIncident
          );
          if (incidentId) {
            setCallFeedbackByIncident((prev) => ({
              ...prev,
              [incidentId]: friendlyError,
            }));
          }
          setActiveCall({
            robotId: targetRobotId,
            robotName: robotDisplayName,
            mode: 'MONITOR',
            incidentId,
            alertId: alertItem.alertId,
            startedAt: new Date().toISOString(),
            externalError: friendlyError,
            alertItem,
          });
          return;
        }
      }

      if (!targetSession?.sessionId) {
        const missingSessErr = 'Không thể khởi tạo phiên xem camera MONITOR hợp lệ.';
        setActiveCall({
          robotId: targetRobotId,
          robotName: robotDisplayName,
          mode: 'MONITOR',
          incidentId,
          alertId: alertItem.alertId,
          startedAt: new Date().toISOString(),
          externalError: missingSessErr,
          alertItem,
        });
        return;
      }

      // BẮT BUỘC gọi /accept khi phiên MONITOR chưa có nhân viên tiếp nhận (RINGING) trước khi xin observer-token
      if (targetSession.state === 'RINGING' || !targetSession.staffAccountId) {
        try {
          targetSession = await mediaSessionApi.acceptSession(targetSession.sessionId);
        } catch (acceptErr: any) {
          const acceptErrMsg = classifyCameraMonitorOpenError(
            acceptErr,
            sessions,
            targetRobotId,
            currentIncident
          );
          if (incidentId) {
            setCallFeedbackByIncident((prev) => ({
              ...prev,
              [incidentId]: acceptErrMsg,
            }));
          }
          setActiveCall({
            robotId: targetRobotId,
            robotName: robotDisplayName,
            mode: 'MONITOR',
            incidentId,
            alertId: alertItem.alertId,
            sessionId: targetSession.sessionId,
            startedAt: new Date().toISOString(),
            externalError: acceptErrMsg,
            alertItem,
          });
          return;
        }
      }

      let livekitUrl: string | undefined;
      let livekitToken: string | undefined;
      try {
        const joinRes = await mediaSessionApi.waitForObserverToken(targetSession.sessionId);
        livekitUrl = joinRes?.url;
        livekitToken = joinRes?.token;
      } catch (tokenErr: any) {
        const tokenErrMsg =
          classifyCameraMonitorOpenError(tokenErr, sessions, targetRobotId, currentIncident) ||
          'Máy chủ chưa cấp được vé LiveKit để xem camera robot.';
        if (incidentId) {
          setCallFeedbackByIncident((prev) => ({
            ...prev,
            [incidentId]: tokenErrMsg,
          }));
        }
        setActiveCall({
          robotId: targetRobotId,
          robotName: robotDisplayName,
          mode: 'MONITOR',
          incidentId,
          alertId: alertItem.alertId,
          sessionId: targetSession.sessionId,
          startedAt: new Date().toISOString(),
          externalError: tokenErrMsg,
          alertItem,
        });
        return;
      }

      if (!livekitUrl || !livekitToken) {
        setActiveCall({
          robotId: targetRobotId,
          robotName: robotDisplayName,
          mode: 'MONITOR',
          incidentId,
          alertId: alertItem.alertId,
          sessionId: targetSession.sessionId,
          startedAt: new Date().toISOString(),
          externalError: 'Camera robot chưa sẵn sàng (thiếu URL hoặc vé kết nối LiveKit). Bấm Thử lại để kết nối lại.',
          alertItem,
        });
        return;
      }

      setActiveCall({
        robotId: targetRobotId,
        robotName: robotDisplayName,
        mode: 'MONITOR',
        incidentId,
        alertId: alertItem.alertId,
        sessionId: targetSession.sessionId,
        livekitUrl,
        livekitToken,
        startedAt: new Date().toISOString(),
        externalError: null,
        alertItem,
      });

      if (incidentId) {
        setCallFeedbackByIncident((prev) => {
          if (!(incidentId in prev)) return prev;
          const next = { ...prev };
          delete next[incidentId];
          return next;
        });
      }
    } catch (err: any) {
      console.log('Error in openViewOnlyCameraForAlert:', err);
      const fallbackMsg = err?.message || 'Không thể mở camera robot.';
      const targetRobotId = getRobotIdFromAlert(alertItem) || '';
      if (targetRobotId) {
        setActiveCall({
          robotId: targetRobotId,
          robotName: `Robot ${targetRobotId.slice(0, 8)}`,
          mode: 'MONITOR',
          incidentId: alertItem.incidentId || undefined,
          alertId: alertItem.alertId,
          startedAt: new Date().toISOString(),
          externalError: fallbackMsg,
          alertItem,
        });
      } else {
        Alert.alert('Lỗi', fallbackMsg);
      }
    } finally {
      if (isRetry) {
        setIsRetryingCamera(false);
      } else {
        setInFlightAlertId(null);
      }
      void fetchAlerts();
      void fetchIncidents();
    }
  };

  // Tiếp nhận SOS bấm nút: Mở phiên ASSIST, lấy LiveKit join token và hiển thị đàm thoại 2 chiều
  const handleAcceptSosCall = async (alertItem: AlertResponse) => {
    if (inFlightAlertIdRef.current) return; // Chặn bấm kép
    setInFlightAlertId(alertItem.alertId);
    setShowFallDetail(false);
    setShowSOSCall(false);
    setShowSOSStream(false);
    setFalseAlarmTarget(null);
    setCompleteTarget(null);
    setSelectedAlert(alertItem);

    try {
      const incidentId = alertItem.incidentId || undefined;
      let targetRobotId: string | undefined = getRobotIdFromAlert(alertItem);
      let currentIncident: IncidentResponse | undefined = incidentId
        ? liveIncidents.find((i) => i.incidentId === incidentId)
        : undefined;

      // Nếu chưa có targetRobotId hoặc cần kiểm tra trạng thái incident mới nhất, gọi API incident detail
      if (incidentId && (!targetRobotId || !currentIncident)) {
        try {
          currentIncident = await incidentApi.getIncidentDetail(incidentId);
          if (currentIncident?.robotId) {
            targetRobotId = currentIncident.robotId;
          }
        } catch (detailErr) {
          console.log('Error fetching incident detail for SOS call:', detailErr);
        }
      }

      // Bảo vệ: Nếu phát hiện thực tế là cảnh báo AI té ngã hoặc SOS tự động (GESTURE_SOS), chuyển sang luồng MONITOR chỉ xem
      if (isCameraViewOnlyEmergency(alertItem, currentIncident)) {
        setInFlightAlertId(null);
        await openViewOnlyCameraForAlert(alertItem);
        return;
      }

      // Kiểm tra trạng thái sự cố có hợp lệ để mở cuộc gọi không
      if (currentIncident) {
        const isTerminal =
          currentIncident.status === 'RESOLVED' ||
          currentIncident.status === 'CLOSED' ||
          currentIncident.status === 'FALSE_ALARM';
        if (isTerminal) {
          Alert.alert(
            'Sự cố đã kết thúc',
            `Sự cố này đã ở trạng thái ${currentIncident.status}. Không thể mở cuộc gọi hỗ trợ.`
          );
          return;
        }
      }

      if (!targetRobotId) {
        Alert.alert(
          'Không thể xác định Robot',
          'Không tìm thấy Robot gắn với cảnh báo SOS này. Vui lòng kiểm tra lại sự cố hoặc danh sách thiết bị.'
        );
        return;
      }

      // Acknowledge alert & incident trên BE nếu đang OPEN (tuyệt đối KHÔNG tự gọi startIncident).
      if (alertItem.status === 'OPEN') {
        await alertApi.acknowledgeAlert(alertItem.alertId).catch((err) => {
          console.log('Error acknowledging alert on accept:', err);
        });
      }
      if (incidentId && (!currentIncident || currentIncident.status === 'OPEN')) {
        await incidentApi.acknowledgeIncident(incidentId).catch(() => null);
      }

      // Tìm phiên ASSIST khớp cả robotId và incidentId
      const sessions = await mediaSessionApi.getSessions().catch(() => []);
      let targetSession = (sessions || []).find(
        (s) =>
          s.robotId === targetRobotId &&
          s.mode === 'ASSIST' &&
          (!incidentId || s.incidentId === incidentId) &&
          (s.state === 'RINGING' ||
            s.state === 'CONNECTING' ||
            s.state === 'ACTIVE' ||
            s.state === 'RECONNECTING')
      );

      // Nếu đã có phiên RINGING -> accept
      if (targetSession) {
        if (targetSession.state === 'RINGING') {
          try {
            targetSession = await mediaSessionApi.acceptSession(targetSession.sessionId);
          } catch (accErr) {
            console.log('Error accepting existing session:', accErr);
          }
        }
      } else {
        // Chưa có phiên -> Tạo phiên mới với mode 'ASSIST'
        try {
          targetSession = await mediaSessionApi.createSession({
            robotId: targetRobotId,
            incidentId,
            mode: 'ASSIST',
          });
          if (targetSession && targetSession.state === 'RINGING') {
            targetSession = await mediaSessionApi.acceptSession(targetSession.sessionId);
          }
        } catch (createErr: any) {
          console.log('Error creating media session:', createErr);
          Alert.alert(
            'Không thể mở phiên đàm thoại',
            createErr?.message || 'Robot chưa sẵn sàng nhận cuộc gọi hoặc thiếu quyền.'
          );
          return;
        }
      }

      if (!targetSession?.sessionId) {
        Alert.alert('Lỗi phiên', 'Không thể khởi tạo hoặc tìm thấy phiên đàm thoại hợp lệ.');
        return;
      }

      // Lấy LiveKit join token trực tiếp từ BE (giữ Staff JWT ngoài WebView)
      let livekitUrl: string | undefined = undefined;
      let livekitToken: string | undefined = undefined;
      try {
        const joinRes = await mediaSessionApi.getJoinToken(targetSession.sessionId);
        if (joinRes && joinRes.token) {
          livekitUrl = joinRes.url;
          livekitToken = joinRes.token;
        }
      } catch (tokenErr) {
        console.log('Error fetching LiveKit join token:', tokenErr);
      }

      if (!livekitToken || !livekitUrl) {
        Alert.alert(
          'Đã tiếp nhận sự cố',
          'Sự cố đã được ghi nhận tiếp nhận thành công trên hệ thống. Tuy nhiên kênh đàm thoại LiveKit chưa thể kết nối (máy chủ chưa cấp vé). Bạn có thể bấm "Vào lại đàm thoại" để thử lại.'
        );
        return;
      }

      const robotDisplayName =
        alertItem.dataJson?.robot_code ||
        alertItem.dataJson?.robot ||
        `Robot ${targetRobotId.slice(0, 8)}`;

      setActiveCall({
        robotId: targetRobotId,
        robotName: robotDisplayName,
        mode: 'ASSIST',
        incidentId,
        alertId: alertItem.alertId,
        sessionId: targetSession.sessionId,
        livekitUrl,
        livekitToken,
        startedAt: new Date().toISOString(),
        externalError: null,
        alertItem,
      });
      if (incidentId) {
        setCallFeedbackByIncident((prev) => {
          if (!(incidentId in prev)) return prev;
          const next = { ...prev };
          delete next[incidentId];
          return next;
        });
      }
    } catch (err: any) {
      console.log('Error in handleAcceptSosCall:', err);
      Alert.alert('Lỗi', err?.message || 'Không thể mở cuộc gọi và camera tới robot.');
    } finally {
      setInFlightAlertId(null);
      fetchAlerts();
      fetchIncidents();
    }
  };

  const upsertIncident = useCallback((updated: IncidentResponse) => {
    setLiveIncidents((prev) => {
      const idx = prev.findIndex((i) => i.incidentId === updated.incidentId);
      const next =
        idx === -1
          ? [updated, ...prev]
          : prev.map((item, i) => (i === idx ? updated : item));
      liveIncidentsRef.current = next;
      return next;
    });
  }, []);

  const refreshSingleIncident = useCallback(async (incidentId: string): Promise<IncidentResponse | null> => {
    try {
      const prevStatus = liveIncidentsRef.current.find((i) => i.incidentId === incidentId)?.status;
      const detail = await incidentApi.getIncidentDetail(incidentId);
      if (detail) {
        upsertIncident(detail);
        const srv = apiClient.getBaseUrl();
        const acct = userAccountIdRef.current;
        if (detail.status === 'FALSE_ALARM' || detail.status === 'RESOLVED' || detail.status === 'CLOSED') {
          clearCompletedCall(detail.incidentId, srv, acct);
          if (prevStatus !== detail.status || detail.status === 'FALSE_ALARM') {
            invalidateRouteForIncident(detail.incidentId, srv, acct);
          }
        }
        return detail;
      }
      return null;
    } catch {
      return null;
    }
  }, [upsertIncident, clearCompletedCall, invalidateRouteForIncident]);

  const fetchIncidents = useCallback(
    async (forAccountId?: string, size = 30) => {
      setIsLoadingIncidents(true);
      try {
        const page = await incidentApi.getIncidents({ page: 0, size });
        const result = page?.content || [];
        if (forAccountId && userAccountIdRef.current !== forAccountId) return;
        const prevById = new Map(liveIncidentsRef.current.map((i) => [i.incidentId, i]));
        liveIncidentsRef.current = result;
        setLiveIncidents(result);
        const acct = forAccountId ?? userAccountIdRef.current;
        const srv = apiClient.getBaseUrl();
        for (const inc of result) {
          const prevStatus = prevById.get(inc.incidentId)?.status;
          if (inc.status === 'FALSE_ALARM') {
            if (prevStatus && prevStatus !== 'FALSE_ALARM') {
              invalidateRouteForIncident(inc.incidentId, srv, acct);
            }
            clearActiveSosIncident(inc.incidentId, srv, acct);
            clearCompletedCall(inc.incidentId, srv, acct);
          } else if (inc.status === 'RESOLVED' || inc.status === 'CLOSED') {
            if (prevStatus && prevStatus !== inc.status) {
              invalidateRouteForIncident(inc.incidentId, srv, acct);
            }
            clearActiveSosIncident(inc.incidentId, srv, acct);
            clearCompletedCall(inc.incidentId, srv, acct);
          }
        }

        const currentActive = useSosContextStore.getState().getActiveSosIncident(srv, acct);
        if (currentActive) {
          const matchedActive = result.find((i) => i.incidentId === currentActive.incidentId);
          if (matchedActive) {
            if (isTerminalIncidentStatus(matchedActive.status)) {
              clearActiveSosIncident(matchedActive.incidentId, srv, acct);
              invalidateRouteForIncident(matchedActive.incidentId, srv, acct);
            } else {
              setActiveSosIncident(
                {
                  incidentId: matchedActive.incidentId,
                  incidentType: matchedActive.incidentType,
                  status: matchedActive.status,
                  mapId: matchedActive.mapId,
                },
                srv,
                acct
              );
            }
          }
        } else {
          const actorAccountId = currentUser?.accountId;
          const myInProgress = actorAccountId
            ? result.filter(
                (inc) =>
                  inc.status === 'IN_PROGRESS' &&
                  (inc.confirmedByAccountId === actorAccountId ||
                    inc.sosResponderAccountId === actorAccountId ||
                    inc.acknowledgedByAccountId === actorAccountId)
              )
            : [];
          if (myInProgress.length === 1) {
            const onlyInc = myInProgress[0];
            setActiveSosIncident(
              {
                incidentId: onlyInc.incidentId,
                incidentType: onlyInc.incidentType,
                status: onlyInc.status,
                mapId: onlyInc.mapId,
                confirmedAt: onlyInc.confirmedAt ? Date.parse(onlyInc.confirmedAt) || Date.now() : Date.now(),
              },
              srv,
              acct
            );
          }
        }
      } catch (err) {
        console.log('Error fetching live incidents:', err);
      } finally {
        setIsLoadingIncidents(false);
      }
    },
    [
      clearCompletedCall,
      invalidateRouteForIncident,
      setActiveSosIncident,
      clearActiveSosIncident,
      currentUser?.accountId,
    ]
  );

  const fetchAlerts = useCallback(async (forAccountId?: string, size = 30): Promise<AlertResponse[]> => {
    setIsLoadingAlerts(true);
    try {
      const page = await alertApi.getAlerts({ page: 0, size });
      const result = page?.content || [];
      if (forAccountId && userAccountIdRef.current !== forAccountId) return [];
      liveAlertsRef.current = result;
      setLiveAlerts(result);
      return result;
    } catch (err) {
      console.log('Error fetching live alerts:', err);
      return [];
    } finally {
      setIsLoadingAlerts(false);
    }
  }, []);

  const syncDeliveryProgressDetails = useCallback(
    async (alertsInput?: AlertResponse[], forAccountId?: string) => {
      const sourceAlerts = alertsInput || liveAlertsRef.current || [];
      const targetAccountId = currentUser?.accountId || forAccountId;
      const hasUuidTarget =
        typeof targetAccountId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          targetAccountId.trim()
        );
      const deliveryAlerts = sourceAlerts.filter((a) => {
        if (!isDeliveryNotificationAlert(a)) return false;
        if (
          hasUuidTarget &&
          Array.isArray(a.recipients) &&
          a.recipients.length > 0 &&
          !alertRecipientsIncludesAccount(a, targetAccountId)
        ) {
          return false;
        }
        return true;
      });
      if (deliveryAlerts.length === 0) return;

      const storeState = useDeliveryNotificationStore.getState();
      const isMissingJob = (id: string) => {
        const lower = id.toLowerCase();
        return (
          Boolean(storeState.missingJobIds?.[lower]) ||
          missingAlertJobIdsRef.current.has(lower)
        );
      };
      const isMissingDelivery = (id: string) => {
        const lower = id.toLowerCase();
        return (
          Boolean(storeState.missingDeliveryRequestIds?.[lower]) ||
          missingAlertDeliveryIdsRef.current.has(lower)
        );
      };

      const currentJobs: Record<string, JobResponse> = {};
      for (const [k, v] of Object.entries(storeState.jobsById || {})) {
        if (v) currentJobs[k.toLowerCase()] = v;
      }
      for (const [k, v] of Object.entries(alertJobsByIdRef.current || {})) {
        if (v) currentJobs[k.toLowerCase()] = v;
      }

      const currentDeliveries: Record<string, DeliveryResponse> = {};
      for (const [k, v] of Object.entries(storeState.deliveriesByRequestId || {})) {
        if (v) currentDeliveries[k.toLowerCase()] = v;
      }
      for (const [k, v] of Object.entries(alertDeliveriesByRequestIdRef.current || {})) {
        if (v) currentDeliveries[k.toLowerCase()] = v;
      }

      const jobIdsToFetch = Array.from(
        new Set(
          deliveryAlerts
            .map((a) => extractJobIdFromAlert(a))
            .filter(
              (id): id is string =>
                typeof id === 'string' && id.length > 0 && !isMissingJob(id)
            )
        )
      ).filter((id) => {
        const existing = currentJobs[id.toLowerCase()];
        if (!existing) return true;
        const st = String(existing.status || '').trim().toUpperCase();
        return st !== 'SUCCEEDED' && st !== 'CANCELLED' && st !== 'FAILED';
      });

      if (jobIdsToFetch.length > 0) {
        const jobResults = await Promise.allSettled(
          jobIdsToFetch.map((id) => dispatchApi.getJobDetail(id))
        );
        if (forAccountId && userAccountIdRef.current !== forAccountId) return;
        const nextJobs = { ...alertJobsByIdRef.current };
        let jobsChanged = false;
        jobResults.forEach((res, idx) => {
          const key = jobIdsToFetch[idx].toLowerCase();
          if (res.status === 'fulfilled' && res.value) {
            nextJobs[key] = res.value;
            currentJobs[key] = res.value;
            jobsChanged = true;
          } else if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
            missingAlertJobIdsRef.current.add(key);
          }
        });
        if (jobsChanged) {
          alertJobsByIdRef.current = nextJobs;
          setAlertJobsById(nextJobs);
        }
      }

      const reqIdsSet = new Set<string>();
      for (const alert of deliveryAlerts) {
        const jId = extractJobIdFromAlert(alert);
        if (jId && isMissingJob(jId)) continue;
        const linkedJob = jId ? currentJobs[jId.toLowerCase()] : undefined;
        const reqId = (
          linkedJob?.serviceRequestId ||
          extractServiceRequestIdFromAlert(alert) ||
          ''
        ).trim();
        if (reqId && !isMissingDelivery(reqId)) {
          reqIdsSet.add(reqId);
        }
      }

      const reqIdsToFetch = Array.from(reqIdsSet).filter((reqId) => {
        const existingDeliv = currentDeliveries[reqId.toLowerCase()];
        if (!existingDeliv) return true;
        const delivStatus = String(existingDeliv.request?.status || '').trim().toUpperCase();
        if (delivStatus === 'CANCELLED' || delivStatus === 'FAILED') {
          return false;
        }
        if (
          delivStatus === 'COMPLETED' &&
          (existingDeliv.deliveredAt || existingDeliv.deliveryPayloadConfirmedAt)
        ) {
          return false;
        }
        return true;
      });

      if (reqIdsToFetch.length > 0) {
        const delivResults = await Promise.allSettled(
          reqIdsToFetch.map((id) => deliveryApi.getDeliveryById(id))
        );
        if (forAccountId && userAccountIdRef.current !== forAccountId) return;
        const nextDeliveries = { ...alertDeliveriesByRequestIdRef.current };
        let deliveriesChanged = false;
        delivResults.forEach((res, idx) => {
          const key = reqIdsToFetch[idx].toLowerCase();
          if (res.status === 'fulfilled' && res.value) {
            nextDeliveries[key] = res.value;
            deliveriesChanged = true;
          } else if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
            missingAlertDeliveryIdsRef.current.add(key);
          }
        });
        if (deliveriesChanged) {
          alertDeliveriesByRequestIdRef.current = nextDeliveries;
          setAlertDeliveriesByRequestId(nextDeliveries);
        }
      }
    },
    [currentUser?.accountId]
  );

  const promptedAlertIdsRef = useRef<Set<string>>(new Set());
  const promptedSessionIdsRef = useRef<Set<string>>(new Set());
  const prevAccountScopeRef = useRef<string | undefined>(currentAccountKey);

  useEffect(() => {
    if (prevAccountScopeRef.current === currentAccountKey) return;
    prevAccountScopeRef.current = currentAccountKey;
    promptedAlertIdsRef.current.clear();
    promptedSessionIdsRef.current.clear();
    resolvingPopupAlertIdsRef.current.clear();
    missingAlertJobIdsRef.current.clear();
    missingAlertDeliveryIdsRef.current.clear();
    incidentLookupCooldownRef.current = {};
    liveAlertsRef.current = [];
    liveIncidentsRef.current = [];
    alertJobsByIdRef.current = {};
    alertDeliveriesByRequestIdRef.current = {};
    setLiveAlerts([]);
    setLiveIncidents([]);
    setAlertJobsById({});
    setAlertDeliveriesByRequestId({});
    setSelectedAlert(null);
    setShowSOSCall(false);
    setShowFallDetail(false);
    setActiveCall(null);
  }, [currentAccountKey]);

  const fetchMediaSessions = useCallback(async (forAccountId?: string) => {
    try {
      const sessions = await mediaSessionApi.getSessions();
      if (forAccountId && userAccountIdRef.current !== forAccountId) return;
      const srv = apiClient.getBaseUrl();
      const acct = forAccountId ?? userAccountIdRef.current;

      // Phục hồi ngữ cảnh phiên đã kết thúc thực sự trên BE cho SOS bấm nút (ASSIST) hoặc cảnh báo AI (MONITOR)
      for (const s of sessions || []) {
        if (s.state === 'ENDED' && s.incidentId && !isNonVoluntaryEndReason(s.endReason)) {
          const inc = liveIncidentsRef.current.find((i) => i.incidentId === s.incidentId);
          const matchedAlert = liveAlertsRef.current.find((a) => a.incidentId === s.incidentId);
          const kind = classifyEmergencyAlertKind(matchedAlert, inc);
          const expectedMode = kind === 'BUTTON_SOS' ? 'ASSIST' : 'MONITOR';
          if (
            inc &&
            s.mode === expectedMode &&
            (expectedMode === 'ASSIST' || !acct || !s.staffAccountId || s.staffAccountId === acct) &&
            !isTerminalIncidentStatus(inc.status) &&
            inc.status !== 'IN_PROGRESS' &&
            (!inc.robotId || !s.robotId || inc.robotId === s.robotId)
          ) {
            const key = buildSosScopeKey({ serverUrl: srv, accountId: acct, incidentId: inc.incidentId });
            const existingCompleted = useSosContextStore.getState().completedCallsByScope[key];
            if (!existingCompleted) {
              recordCompletedCall(
                {
                  incidentId: inc.incidentId,
                  robotId: s.robotId || inc.robotId || '',
                  sessionId: s.sessionId,
                  mode: s.mode,
                  accountId: acct,
                  serverUrl: srv,
                  endReason: s.endReason ?? undefined,
                  backendState: s.state,
                  endedAt: s.endedAt || new Date().toISOString(),
                },
                srv,
                acct
              );
            }
          }
        }
      }

      const match = findMatchingRingingAssistAlert({
        sessions: sessions || [],
        alerts: liveAlertsRef.current,
        incidents: liveIncidentsRef.current,
        promptedSessionIds: promptedSessionIdsRef.current,
        resolveRobotId: getRobotIdFromAlert,
      });
      if (match) {
        if (match.needsIncidentLookup && match.alert.incidentId) {
          void refreshSingleIncident(match.alert.incidentId);
        } else if (
          !activeCallRef.current &&
          !falseAlarmTargetRef.current &&
          !completeTargetRef.current &&
          !showFallDetailRef.current &&
          !showSOSCallRef.current
        ) {
          promptedSessionIdsRef.current.add(match.session.sessionId);
          promptedAlertIdsRef.current.add(match.alert.alertId);
          setSelectedAlert(match.alert);
          if (match.kind === 'AUTO_FALL' || match.kind === 'AUTO_GESTURE_SOS') {
            // Cảnh báo AI té ngã / GESTURE_SOS không bao giờ tự mở đàm thoại 2 chiều ASSIST
            setShowFallDetail(true);
          } else if (match.kind === 'BUTTON_SOS') {
            setShowSOSCall(true);
          }
        }
      }
    } catch {
      // ignore
    }
  }, [getRobotIdFromAlert, recordCompletedCall, refreshSingleIncident]);

  const alertPollingPlan = getAlertPollingPlan({ isFocused, appState });

  const pollAll = useCallback(async () => {
    if (alertPollingPlan.mode === 'PAUSED' || appStateRef.current !== 'active') return;
    if (isPollingRef.current) return;
    const accountAtStart = userAccountIdRef.current;

    if (!isSosDuty) {
      if (!isFocused) return;
      isPollingRef.current = true;
      try {
        const [freshAlerts] = await Promise.all([
          fetchAlerts(accountAtStart, 30),
          syncDeliveryNotifications().catch(() => []),
        ]);
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        await syncDeliveryProgressDetails(freshAlerts, accountAtStart);
      } catch (err) {
        console.log('Delivery notification poll tick error:', err);
      } finally {
        isPollingRef.current = false;
      }
      return;
    }

    isPollingRef.current = true;
    try {
      if (alertPollingPlan.mode === 'FOCUSED_LIST') {
        await Promise.all([
          fetchIncidents(accountAtStart, alertPollingPlan.pageSize),
          fetchAlerts(accountAtStart, alertPollingPlan.pageSize),
        ]);
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        await fetchMediaSessions(accountAtStart);
      } else {
        // Watchdog nhẹ khi đang ở tab khác (ví dụ tab Bản đồ): cập nhật alert OPEN + incident còn thiếu trước khi khớp media-sessions
        const openPage = await alertApi.getAlerts({
          status: 'OPEN',
          page: 0,
          size: alertPollingPlan.pageSize,
        });
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        const openAlerts = openPage?.content || [];
        const mergedAlerts = mergeBackgroundOpenAlerts(liveAlertsRef.current, openAlerts, 50);
        liveAlertsRef.current = mergedAlerts;
        setLiveAlerts(mergedAlerts);

        // Chỉ lấy thêm incidents khi thực sự có alert OPEN chưa có incident trong cache
        const hasMissingIncident = openAlerts.some(
          (a) =>
            a.incidentId &&
            !liveIncidentsRef.current.some((inc) => inc.incidentId === a.incidentId)
        );
        if (hasMissingIncident) {
          await fetchIncidents(accountAtStart, 20);
        }
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        await fetchMediaSessions(accountAtStart);
      }
    } catch (err) {
      console.log('Poll tick error:', err);
    } finally {
      isPollingRef.current = false;
    }
  }, [
    isSosDuty,
    isFocused,
    alertPollingPlan.mode,
    alertPollingPlan.pageSize,
    fetchIncidents,
    fetchAlerts,
    fetchMediaSessions,
    syncDeliveryNotifications,
    syncDeliveryProgressDetails,
  ]);

  useEffect(() => {
    if (alertPollingPlan.mode === 'PAUSED') return;
    if (!isSosDuty && !isFocused) return;
    void pollAll();
    const timer = setInterval(() => {
      void pollAll();
    }, alertPollingPlan.intervalMs);
    return () => clearInterval(timer);
  }, [isSosDuty, isFocused, alertPollingPlan.mode, alertPollingPlan.intervalMs, pollAll]);

  // Nếu tài khoản đang là nhân viên bình thường (không trực SOS), dọn sạch mọi modal SOS nếu có
  useEffect(() => {
    if (isSosDuty) return;
    setShowSOSCall(false);
    setShowSOSStream(false);
    setShowFallDetail(false);
    setFalseAlarmTarget(null);
    setCompleteTarget(null);
    setActiveCall(null);
  }, [isSosDuty]);

  // Tự động mở màn hình cảnh báo nếu có sự cố SOS, Té ngã hoặc SOS tự động mới phát sinh (CHỈ khi trực SOS)
  useEffect(() => {
    if (!isSosDuty) return;
    const candidate = pickNextUrgentAlertToPrompt({
      alerts: liveAlerts,
      incidents: liveIncidents,
      promptedAlertIds: promptedAlertIdsRef.current,
    });
    if (!candidate) return;

    const { alert: openUrgent, kind, needsIncidentLookup } = candidate;
    if (needsIncidentLookup) {
      const targetIncidentId = openUrgent.incidentId;
      const now = Date.now();
      const lastLookupAt = targetIncidentId
        ? incidentLookupCooldownRef.current[targetIncidentId] || 0
        : 0;
      if (
        targetIncidentId &&
        now - lastLookupAt >= 5000 &&
        !resolvingPopupAlertIdsRef.current.has(openUrgent.alertId)
      ) {
        incidentLookupCooldownRef.current[targetIncidentId] = now;
        resolvingPopupAlertIdsRef.current.add(openUrgent.alertId);
        void refreshSingleIncident(targetIncidentId).finally(() => {
          resolvingPopupAlertIdsRef.current.delete(openUrgent.alertId);
        });
      }
      return;
    }

    // Không tự bật modal mới chồng lên modal/cuộc gọi đang mở
    if (
      activeCallRef.current ||
      falseAlarmTargetRef.current ||
      completeTargetRef.current ||
      showFallDetailRef.current ||
      showSOSCallRef.current
    ) {
      return;
    }

    promptedAlertIdsRef.current.add(openUrgent.alertId);
    setSelectedAlert(openUrgent);
    if (kind === 'AUTO_FALL' || kind === 'AUTO_GESTURE_SOS') {
      setShowFallDetail(true);
    } else if (kind === 'BUTTON_SOS') {
      setShowSOSCall(true);
    }
  }, [
    isSosDuty,
    liveAlerts,
    liveIncidents,
    refreshSingleIncident,
    activeCall,
    falseAlarmTarget,
    completeTarget,
    showFallDetail,
    showSOSCall,
  ]);

  const handleResolveAlert = async (alertItem: AlertResponse) => {
    const alertId = alertItem.alertId;
    setResolvingAlertId(alertId);
    try {
      if (alertItem.incidentId) {
        await incidentApi
          .resolveIncident(
            alertItem.incidentId,
            'Đã kiểm tra và xử lý hoàn tất sự cố tại hiện trường'
          )
          .catch(() => null);
      }
      await alertApi.resolveAlert(alertId);
      Alert.alert('Thành công', 'Đã đánh dấu giải quyết cảnh báo.');
      await fetchAlerts();
      await fetchIncidents();
    } catch (err: any) {
      console.log('Error resolving alert:', err);
      Alert.alert('Lỗi', err?.message || 'Không thể cập nhật trạng thái cảnh báo');
    } finally {
      setResolvingAlertId(null);
    }
  };

  const handleAcknowledgeAlert = async (alertItem: AlertResponse) => {
    setSelectedAlert(alertItem);
    try {
      let linkedInc = getLinkedIncidentForAlert(alertItem);
      if (alertItem.incidentId && !linkedInc) {
        linkedInc = (await refreshSingleIncident(alertItem.incidentId)) || undefined;
      }
      const kind = classifyEmergencyAlertKind(alertItem, linkedInc);
      if (kind === 'AUTO_FALL' || kind === 'AUTO_GESTURE_SOS') {
        await openViewOnlyCameraForAlert(alertItem);
        return;
      }
      await alertApi.acknowledgeAlert(alertItem.alertId);
      if (alertItem.incidentId) {
        await incidentApi.acknowledgeIncident(alertItem.incidentId).catch(() => null);
      }
      await fetchAlerts();
      await fetchIncidents();
      await handleAcceptSosCall(alertItem);
    } catch (err: any) {
      console.log('Error acknowledging alert:', err);
      Alert.alert('Lỗi', err?.message || 'Không thể tiếp nhận cảnh báo');
    }
  };

  const handleMediaCallSessionEnd = useCallback(
    async (payload?: MediaSessionEndPayload) => {
      const targetCall = activeCallRef.current;
      const srv = apiClient.getBaseUrl();
      const acct = userAccountIdRef.current;

      // Bảo vệ tuyệt đối: callback kết thúc muộn của phiên A KHÔNG được đóng phiên B đang mở
      if (targetCall) {
        if (
          payload?.sessionId &&
          targetCall.sessionId &&
          payload.sessionId !== targetCall.sessionId
        ) {
          return;
        }
        if (
          payload?.incidentId &&
          targetCall.incidentId &&
          payload.incidentId !== targetCall.incidentId
        ) {
          return;
        }
      }

      const activeContext: SosCallSessionContext | null = targetCall?.incidentId
        ? {
            incidentId: targetCall.incidentId,
            robotId: targetCall.robotId,
            sessionId: targetCall.sessionId || payload?.sessionId || '',
            alertId: targetCall.alertId,
            mode: targetCall.mode,
            accountId: acct,
            serverUrl: srv,
            startedAt: targetCall.startedAt,
          }
        : null;

      setActiveCall((cur) => {
        if (!cur) return null;
        if (payload?.sessionId && cur.sessionId && payload.sessionId !== cur.sessionId) {
          return cur;
        }
        if (payload?.incidentId && cur.incidentId && payload.incidentId !== cur.incidentId) {
          return cur;
        }
        return null;
      });

      if (activeContext) {
        const outcome = await reconcileMediaSessionEnd({
          event: {
            source: payload?.source || 'WEBVIEW_STATUS',
            sessionId: payload?.sessionId || activeContext.sessionId,
            incidentId: payload?.incidentId || activeContext.incidentId,
            robotId: payload?.robotId || activeContext.robotId,
            uiStatus: payload?.uiStatus || 'ENDED',
            endReason: payload?.endReason,
            error: payload?.error,
            backendSession: payload?.backendSession,
          },
          activeContext,
          handledSessionIds: handledSessionIdsRef.current,
          fetchSession: (id) => mediaSessionApi.getSession(id),
        });

        if (outcome.kind === 'SESSION_ENDED') {
          if (!outcome.duplicate) {
            recordCompletedCall(outcome.record, srv, acct);
            setCallFeedbackByIncident((prev) => {
              if (!(outcome.record.incidentId in prev)) return prev;
              const next = { ...prev };
              delete next[outcome.record.incidentId];
              return next;
            });
          }
          setRecentFocusedIncidentId(outcome.record.incidentId);
          const targetY = cardYByIncidentRef.current[outcome.record.incidentId];
          if (typeof targetY === 'number') {
            setTimeout(() => {
              scrollViewRef.current?.scrollTo({ y: Math.max(0, targetY - 12), animated: true });
            }, 120);
          }
          await refreshSingleIncident(outcome.record.incidentId);
        } else if (
          outcome.kind === 'DISMISS_ONLY' ||
          outcome.kind === 'CONNECTION_ERROR' ||
          outcome.kind === 'EXPIRED' ||
          outcome.kind === 'FAILED'
        ) {
          setRecentFocusedIncidentId(activeContext.incidentId);
          setCallFeedbackByIncident((prev) => ({
            ...prev,
            [activeContext.incidentId]: outcome.message,
          }));
        }
      }

      fetchAlerts();
      fetchIncidents();
    },
    [recordCompletedCall, refreshSingleIncident, fetchAlerts, fetchIncidents]
  );

  const handleConfirmRealSos = useCallback(
    async (
      incident: IncidentResponse,
      opts?: { alertItem?: AlertResponse | null; alertKind?: EmergencyAlertKind }
    ) => {
      const incidentId = incident.incidentId;
      const perm = canActOnSosDecision(incident, currentUser);
      if (!perm.allowed) {
        Alert.alert('Không có quyền thao tác', perm.reason || 'Bạn không được phân công xử lý SOS này.');
        await refreshSingleIncident(incidentId);
        return;
      }

      setDecisionInFlightIncidentId(incidentId);
      const res = await submitSosConfirmDecision({
        incidentId,
        inFlightIncidentIds: inFlightDecisionSetRef.current,
        confirmIncident: (id) => incidentApi.confirmIncident(id),
        refreshIncident: refreshSingleIncident,
      });
      setDecisionInFlightIncidentId((cur) => (cur === incidentId ? null : cur));

      if (res.ok && res.incident) {
        upsertIncident(res.incident);
        const srv = apiClient.getBaseUrl();
        const acct = userAccountIdRef.current;
        const confirmedKind =
          opts?.alertKind || classifyEmergencyAlertKind(opts?.alertItem, res.incident);
        setActiveSosIncident(
          {
            incidentId: res.incident.incidentId,
            incidentType: res.incident.incidentType,
            alertKind: confirmedKind,
            status: res.incident.status,
            mapId: res.incident.mapId,
            confirmedAt: Date.now(),
          },
          srv,
          acct
        );
        await Promise.all([fetchIncidents(), fetchAlerts()]);
        Alert.alert(
          'Đã xác nhận sự cố',
          'Sự cố đã chuyển sang Đang xử lý (IN_PROGRESS). Bạn có thể bấm "Xem đường đến SOS" hoặc mở tab Bản đồ để xem tuyến đi bộ.'
        );
      } else if (
        res.error?.code === 'MEDIA_FALL_REVIEW_NOT_ACTIVE' &&
        activeCallRef.current?.incidentId !== incidentId
      ) {
        const hadDetailOpen = showFallDetailRef.current;
        setShowFallDetail(false);
        await Promise.all([fetchIncidents(), fetchAlerts()]);
        const matchedAlert =
          opts?.alertItem || liveAlertsRef.current.find((a) => a.incidentId === incidentId);
        if (matchedAlert) {
          Alert.alert(
            'Cần mở lại camera để xác nhận',
            'Phiên xem camera trước đó đã kết thúc nên máy chủ trả về MEDIA_FALL_REVIEW_NOT_ACTIVE. Bấm "Mở lại camera" để mở phiên camera trực tiếp rồi xác nhận sự cố.',
            [
              { text: 'Để sau', style: 'cancel' },
              {
                text: 'Mở lại camera',
                onPress: () => {
                  scheduleAfterModalDismiss(
                    () => void openViewOnlyCameraForAlert(matchedAlert),
                    hadDetailOpen
                  );
                },
              },
            ]
          );
        } else {
          Alert.alert(
            'Chưa có phiên xem camera trực tiếp',
            res.error?.message ||
              'Cần mở "Xem camera robot" và bấm "Xác nhận sự cố" ngay khi camera đang hiển thị hình ảnh.'
          );
        }
      } else {
        await Promise.all([fetchIncidents(), fetchAlerts()]);
        Alert.alert(
          'Không thể xác nhận sự cố',
          res.error?.message || 'Đã làm mới trạng thái sự cố từ máy chủ. Vui lòng thử lại.'
        );
      }
    },
    [
      currentUser,
      refreshSingleIncident,
      upsertIncident,
      setActiveSosIncident,
      scheduleAfterModalDismiss,
      fetchIncidents,
      fetchAlerts,
    ]
  );

  const handleOpenFalseAlarmModal = useCallback(
    (incident: IncidentResponse, alertItem: AlertResponse) => {
      const perm = canActOnSosDecision(incident, currentUser);
      if (!perm.allowed) {
        Alert.alert('Không có quyền thao tác', perm.reason || 'Bạn không được phân công xử lý SOS này.');
        refreshSingleIncident(incident.incidentId);
        return;
      }
      const hadOtherModal = Boolean(
        showFallDetailRef.current || activeCallRef.current || showSOSCallRef.current
      );
      setShowFallDetail(false);
      setShowSOSCall(false);
      setActiveCall(null);
      setFalseAlarmNote('');
      setFalseAlarmNoteError(null);
      scheduleAfterModalDismiss(() => {
        setFalseAlarmTarget({ incident, alertItem });
      }, hadOtherModal);
    },
    [currentUser, refreshSingleIncident, scheduleAfterModalDismiss]
  );

  const handleSubmitFalseAlarm = useCallback(async () => {
    if (!falseAlarmTarget) return;
    const { incident } = falseAlarmTarget;
    const incidentId = incident.incidentId;

    const noteCheck = validateFalseAlarmReason(falseAlarmNote);
    if (!noteCheck.valid) {
      setFalseAlarmNoteError(noteCheck.error || 'Vui lòng nhập lý do báo nhầm.');
      return;
    }

    setFalseAlarmNoteError(null);
    setDecisionInFlightIncidentId(incidentId);

    const res = await submitSosFalseAlarmDecision({
      incidentId,
      resolutionNote: noteCheck.cleaned,
      inFlightIncidentIds: inFlightDecisionSetRef.current,
      markFalseAlarm: (id, note) => incidentApi.markFalseAlarm(id, note),
      refreshIncident: refreshSingleIncident,
      clearRouteForIncident: (id) =>
        invalidateRouteForIncident(id, apiClient.getBaseUrl(), userAccountIdRef.current),
    });

    setDecisionInFlightIncidentId((cur) => (cur === incidentId ? null : cur));

    if (res.ok && res.incident) {
      const srv = apiClient.getBaseUrl();
      const acct = userAccountIdRef.current;
      upsertIncident(res.incident);
      clearCompletedCall(incidentId, srv, acct);
      clearActiveSosIncident(incidentId, srv, acct);
      setFalseAlarmTarget(null);
      setFalseAlarmNote('');
      await Promise.all([fetchIncidents(), fetchAlerts()]);
      Alert.alert('Đã báo nhầm SOS', 'Sự cố đã chuyển sang Báo nhầm (FALSE_ALARM) và xóa tuyến đường (nếu có).');
    } else {
      await Promise.all([fetchIncidents(), fetchAlerts()]);
      setFalseAlarmNoteError(
        res.error?.message || 'Không thể gửi báo nhầm. Đã làm mới trạng thái sự cố từ máy chủ.'
      );
    }
  }, [
    falseAlarmTarget,
    falseAlarmNote,
    refreshSingleIncident,
    invalidateRouteForIncident,
    upsertIncident,
    clearCompletedCall,
    clearActiveSosIncident,
    fetchIncidents,
    fetchAlerts,
  ]);

  const handleOpenSosRouteOnMap = useCallback(
    (incidentId: string) => {
      const srv = apiClient.getBaseUrl();
      const acct = userAccountIdRef.current;
      const linked = liveIncidentsRef.current.find((i) => i.incidentId === incidentId);
      const matchedAlert = liveAlertsRef.current.find((a) => a.incidentId === incidentId);
      const alertKind = classifyEmergencyAlertKind(matchedAlert, linked);
      setActiveSosIncident(
        {
          incidentId,
          incidentType: linked?.incidentType ?? (alertKind === 'AUTO_FALL' ? 'AI_SUSPECTED_FALL' : null),
          alertKind,
          status: linked?.status ?? null,
          mapId: linked?.mapId ?? null,
        },
        srv,
        acct
      );

      const hadModalOpen = Boolean(
        showFallDetailRef.current ||
          activeCallRef.current ||
          showSOSCallRef.current ||
          falseAlarmTargetRef.current ||
          completeTargetRef.current
      );
      setShowFallDetail(false);
      setShowSOSCall(false);
      setShowSOSStream(false);
      setFalseAlarmTarget(null);
      setCompleteTarget(null);
      setActiveCall(null);

      // Chỉ mở tab Bản đồ đúng sự cố sau khi modal đã tháo, tuyệt đối không điều phối robot
      scheduleAfterModalDismiss(() => {
        navigation.navigate('Home', {
          focusSosIncidentId: incidentId,
          sosRequestNonce: Date.now(),
        });
      }, hadModalOpen);
    },
    [navigation, setActiveSosIncident, scheduleAfterModalDismiss]
  );

  const handleRetryCloseSos = useCallback(
    async (incident: IncidentResponse) => {
      const incidentId = incident.incidentId;
      const perm = canActOnSosCompletion(incident, currentUser);
      if (!perm.allowed && !perm.isAlreadyClosed) {
        Alert.alert('Không có quyền thao tác', perm.reason || 'Bạn không có quyền đóng sự cố này.');
        await refreshSingleIncident(incidentId);
        return;
      }

      setDecisionInFlightIncidentId(incidentId);
      const res = await submitSosCloseRetry({
        incidentId,
        currentIncident: incident,
        inFlightIncidentIds: inFlightDecisionSetRef.current,
        closeIncident: (id) => incidentApi.closeIncident(id),
        refreshIncident: refreshSingleIncident,
        clearRouteForIncident: (id) =>
          invalidateRouteForIncident(id, apiClient.getBaseUrl(), userAccountIdRef.current),
        clearCompletedCall: (id) =>
          clearCompletedCall(id, apiClient.getBaseUrl(), userAccountIdRef.current),
      });
      setDecisionInFlightIncidentId((cur) => (cur === incidentId ? null : cur));

      if (res.incident) {
        upsertIncident(res.incident);
      }
      await Promise.all([fetchIncidents(), fetchAlerts()]);

      if (res.ok && res.closed) {
        const srv = apiClient.getBaseUrl();
        const acct = userAccountIdRef.current;
        clearActiveSosIncident(incidentId, srv, acct);
        setCallFeedbackByIncident((prev) => {
          if (!(incidentId in prev)) return prev;
          const next = { ...prev };
          delete next[incidentId];
          return next;
        });
        Alert.alert(
          res.outcomeKind === 'ALREADY_CLOSED' ? 'Sự cố đã đóng trước đó' : 'Đã hoàn tất kết thúc SOS',
          'Sự cố đã chuyển sang trạng thái Đã đóng (CLOSED) và cập nhật tuyến SOS.'
        );
      } else {
        const msg =
          res.error?.message ||
          'Chưa thể đóng sự cố trên máy chủ. Dữ liệu đã được làm mới, vui lòng thử lại.';
        setCallFeedbackByIncident((prev) => ({
          ...prev,
          [incidentId]: msg,
        }));
        Alert.alert('Chưa đóng được sự cố', msg);
      }
    },
    [
      currentUser,
      refreshSingleIncident,
      invalidateRouteForIncident,
      clearCompletedCall,
      upsertIncident,
      fetchIncidents,
      fetchAlerts,
    ]
  );

  const handleOpenCompleteSosModal = useCallback(
    (incident: IncidentResponse, alertItem: AlertResponse) => {
      const perm = canActOnSosCompletion(incident, currentUser);
      if (perm.isAlreadyClosed) {
        Alert.alert('Sự cố đã đóng', 'Sự cố này đã ở trạng thái Đã đóng (CLOSED).');
        void refreshSingleIncident(incident.incidentId);
        return;
      }
      if (perm.stage === 'RETRY_CLOSE_ONLY' && perm.allowed) {
        void handleRetryCloseSos(incident);
        return;
      }
      if (!perm.allowed) {
        Alert.alert(
          'Không thể kết thúc SOS',
          perm.reason || 'Tài khoản hoặc trạng thái hiện tại không hợp lệ để kết thúc SOS.'
        );
        void refreshSingleIncident(incident.incidentId);
        return;
      }
      const hadOtherModal = Boolean(
        showFallDetailRef.current || activeCallRef.current || showSOSCallRef.current
      );
      setShowFallDetail(false);
      setShowSOSCall(false);
      setActiveCall(null);
      const cameraOnly = isCameraViewOnlyEmergency(alertItem, incident);
      setCompleteNote(
        cameraOnly
          ? 'Đã kiểm tra hiện trường và hoàn tất hỗ trợ sự cố cảnh báo từ robot'
          : 'Đã hỗ trợ bệnh nhân qua SOS và hoàn tất xử lý tại hiện trường'
      );
      setCompleteNoteError(null);
      scheduleAfterModalDismiss(() => {
        setCompleteTarget({ incident, alertItem });
      }, hadOtherModal);
    },
    [currentUser, refreshSingleIncident, handleRetryCloseSos, scheduleAfterModalDismiss]
  );

  const handleSubmitCompleteSos = useCallback(async () => {
    if (!completeTarget) return;
    const { incident } = completeTarget;
    const incidentId = incident.incidentId;

    const noteCheck = validateResolutionNote(completeNote);
    if (!noteCheck.valid) {
      setCompleteNoteError(noteCheck.error || 'Vui lòng nhập ghi chú xử lý.');
      return;
    }

    setCompleteNoteError(null);
    setDecisionInFlightIncidentId(incidentId);

    const res = await submitSosCompleteDecision({
      incidentId,
      currentIncident: incident,
      resolutionNote: noteCheck.cleaned,
      inFlightIncidentIds: inFlightDecisionSetRef.current,
      resolveIncident: (id, note) => incidentApi.resolveIncident(id, note),
      closeIncident: (id) => incidentApi.closeIncident(id),
      refreshIncident: refreshSingleIncident,
      clearRouteForIncident: (id) =>
        invalidateRouteForIncident(id, apiClient.getBaseUrl(), userAccountIdRef.current),
      clearCompletedCall: (id) =>
        clearCompletedCall(id, apiClient.getBaseUrl(), userAccountIdRef.current),
    });

    setDecisionInFlightIncidentId((cur) => (cur === incidentId ? null : cur));

    if (res.incident) {
      upsertIncident(res.incident);
    }
    await Promise.all([fetchIncidents(), fetchAlerts()]);

    if (res.ok && res.closed) {
      const srv = apiClient.getBaseUrl();
      const acct = userAccountIdRef.current;
      clearActiveSosIncident(incidentId, srv, acct);
      setCompleteTarget(null);
      setCompleteNote('');
      setCallFeedbackByIncident((prev) => {
        if (!(incidentId in prev)) return prev;
        const next = { ...prev };
        delete next[incidentId];
        return next;
      });
      Alert.alert(
        res.outcomeKind === 'ALREADY_CLOSED' ? 'Sự cố đã đóng trước đó' : 'Đã kết thúc SOS hoàn tất',
        'Sự cố đã chuyển sang Đã đóng (CLOSED) và cập nhật danh sách cảnh báo, tuyến SOS.'
      );
      return;
    }

    if (res.outcomeKind === 'ALREADY_CLOSED') {
      setCompleteTarget(null);
      setCompleteNote('');
      Alert.alert(
        'Sự cố đã đóng trước đó',
        res.error?.message || 'Sự cố này đã ở trạng thái CLOSED trên máy chủ.'
      );
      return;
    }

    if (res.outcomeKind === 'RESOLVED_CLOSE_FAILED' || res.outcomeKind === 'RESOLVED_ONLY') {
      setCompleteTarget(null);
      setCompleteNote('');
      const msg =
        res.error?.message ||
        'Đã ghi nhận Đã giải quyết (RESOLVED), nhưng bước đóng hoàn tất (CLOSED) gặp lỗi. Vui lòng bấm lại để chỉ thử bước đóng.';
      setCallFeedbackByIncident((prev) => ({
        ...prev,
        [incidentId]: `Đã resolve (RESOLVED), lỗi khi đóng: ${msg}`,
      }));
      Alert.alert('Đã giải quyết, chờ đóng sự cố', msg);
      return;
    }

    if (res.outcomeKind === 'FALSE_ALARM') {
      setCompleteTarget(null);
      setCompleteNote('');
      Alert.alert('Sự cố đã báo nhầm', res.error?.message || 'Sự cố đã chuyển sang FALSE_ALARM.');
      return;
    }

    setCompleteNoteError(
      res.error?.message || 'Không thể xác nhận kết thúc SOS. Trạng thái sự cố đã được làm mới.'
    );
  }, [
    completeTarget,
    completeNote,
    refreshSingleIncident,
    invalidateRouteForIncident,
    clearCompletedCall,
    upsertIncident,
    fetchIncidents,
    fetchAlerts,
  ]);

  const handleCloseAlert = async (alertItem: AlertResponse) => {
    try {
      if (alertItem.incidentId) {
        await incidentApi.closeIncident(alertItem.incidentId).catch(() => null);
      }
      await alertApi.closeAlert(alertItem.alertId);
      Alert.alert('Thành công', 'Đã đóng hoàn tất cảnh báo.');
      await fetchAlerts();
      await fetchIncidents();
    } catch (err: any) {
      console.log('Error closing alert:', err);
      Alert.alert('Lỗi', err?.message || 'Không thể đóng cảnh báo');
    }
  };

  // Khử trùng alert cùng incidentId (nếu BE cập nhật/gửi lại) để tránh nhân bản thẻ trên danh sách
  const displayAlerts = React.useMemo(() => {
    const seenIncidentIds = new Set<string>();
    const result: AlertResponse[] = [];
    for (const a of liveAlerts) {
      if (a.incidentId) {
        if (seenIncidentIds.has(a.incidentId)) continue;
        seenIncidentIds.add(a.incidentId);
      }
      result.push(a);
    }
    return result;
  }, [liveAlerts]);

  const activeAlertCount = React.useMemo(() => {
    const unacknowledgedAlerts = displayAlerts.filter((a) => a.status === 'OPEN').length;
    const unacknowledgedIncidents = liveIncidents.filter((i) => i.status === 'OPEN').length;
    return Math.max(unacknowledgedAlerts, unacknowledgedIncidents);
  }, [displayAlerts, liveIncidents]);

  const getAlertTitle = (alertItem?: AlertResponse | null, incident?: IncidentResponse | null) => {
    const kind = getAlertKind(alertItem, incident);
    if (kind === 'AUTO_FALL') {
      return 'Cảnh báo AI: Nghi người bị té ngã';
    }
    if (kind === 'AUTO_GESTURE_SOS') {
      return 'Cảnh báo AI: Phát hiện tín hiệu SOS tự động';
    }
    if (kind === 'BUTTON_SOS') {
      return 'Tín hiệu SOS từ Robot';
    }
    const type = (incident?.incidentType || alertItem?.notificationType || '').toUpperCase();
    if (type.includes('SEIZURE')) {
      return 'Cảnh báo AI: Nghi chuyển động co giật';
    }
    return alertItem?.notificationType || 'Cảnh báo khẩn cấp';
  };

  const getAlertLocation = (alertItem?: AlertResponse | null) => {
    if (!alertItem) return 'Khu vực bệnh viện';
    const data = alertItem.dataJson || {};
    if (data.map_name) return data.map_name;
    if (data.location) return data.location;
    if (data.room) return data.room;
    if (alertItem.zoneId) return `Zone ${alertItem.zoneId.substring(0, 8)}`;
    return 'Vị trí Robot';
  };

  const getAlertRobot = (alertItem?: AlertResponse | null) => {
    if (!alertItem) return 'Chưa xác định';
    const data = alertItem.dataJson || {};
    return (
      data.robot_code ||
      data.robot ||
      (data.robotId ? String(data.robotId).slice(0, 8) : null) ||
      (data.robot_id ? String(data.robot_id).slice(0, 8) : null) ||
      (alertItem.incidentId
        ? liveIncidents.find((i) => i.incidentId === alertItem.incidentId)?.robotId?.slice(0, 8)
        : null) ||
      'ROBOT_MAR'
    );
  };

  const roomsByIdMap = React.useMemo(() => {
    const map: Record<string, (typeof rooms)[number]> = {};
    for (const r of rooms || []) {
      if (r?.roomId) map[r.roomId] = r;
    }
    return map;
  }, [rooms]);

  const mergedDeliveryJobsById = React.useMemo(() => {
    const merged: Record<string, JobResponse> = {};
    for (const [k, v] of Object.entries(notificationJobsById || {})) {
      if (v) merged[k.toLowerCase()] = v;
    }
    for (const [k, v] of Object.entries(alertJobsById || {})) {
      if (!v) continue;
      const key = k.toLowerCase();
      const cur = merged[key];
      const curTerminal =
        cur?.status === 'SUCCEEDED' || cur?.status === 'CANCELLED' || cur?.status === 'FAILED';
      const nextTerminal =
        v.status === 'SUCCEEDED' || v.status === 'CANCELLED' || v.status === 'FAILED';
      if (!cur || nextTerminal || !curTerminal) {
        merged[key] = v;
      }
    }
    return merged;
  }, [notificationJobsById, alertJobsById]);

  const mergedDeliveriesByRequestId = React.useMemo(() => {
    const merged: Record<string, DeliveryResponse> = {};
    const assign = (src?: Record<string, DeliveryResponse>) => {
      for (const [k, v] of Object.entries(src || {})) {
        if (!v) continue;
        const key = k.toLowerCase();
        const cur = merged[key];
        if (!cur) {
          merged[key] = v;
          continue;
        }
        const curCompleted =
          Boolean(cur.deliveredAt) ||
          String(cur.request?.status || '').toUpperCase() === 'COMPLETED';
        const nextCompleted =
          Boolean(v.deliveredAt) ||
          Boolean(v.deliveryPayloadConfirmedAt) ||
          String(v.request?.status || '').toUpperCase() === 'COMPLETED';
        if (nextCompleted || !curCompleted) {
          merged[key] = v;
        }
      }
    };
    assign(notificationDeliveriesByRequestId);
    assign(alertDeliveriesByRequestId);
    return merged;
  }, [notificationDeliveriesByRequestId, alertDeliveriesByRequestId]);

  const enrichedDeliveryNotifications = React.useMemo(
    () =>
      enrichDeliveryNotificationsWithCatalog({
        notifications: rawDeliveryNotifications,
        jobsById: mergedDeliveryJobsById,
        deliveriesByRequestId: mergedDeliveriesByRequestId,
        roomsById: roomsByIdMap,
      }),
    [
      rawDeliveryNotifications,
      mergedDeliveryJobsById,
      mergedDeliveriesByRequestId,
      roomsByIdMap,
    ]
  );

  const deliveryFeed = React.useMemo(
    () =>
      buildNormalStaffDeliveryFeed({
        alerts: liveAlerts,
        verifiedNotifications: enrichedDeliveryNotifications,
        currentAccountId: currentUser?.accountId,
        jobsById: mergedDeliveryJobsById,
        deliveriesByRequestId: mergedDeliveriesByRequestId,
        roomsById: roomsByIdMap,
        completedKeys: completedDeliveryKeys,
      }),
    [
      liveAlerts,
      enrichedDeliveryNotifications,
      currentUser?.accountId,
      mergedDeliveryJobsById,
      mergedDeliveriesByRequestId,
      roomsByIdMap,
      completedDeliveryKeys,
    ]
  );

  const unreadDeliveryCount = React.useMemo(
    () => deliveryFeed.filter((item) => item.isUnread).length,
    [deliveryFeed]
  );

  const refreshNormalDeliveryFeed = useCallback(async () => {
    const acct = userAccountIdRef.current;
    const [freshAlerts] = await Promise.all([
      fetchAlerts(acct, 30),
      syncDeliveryNotifications().catch(() => []),
      useStaffProfileStore.getState().ensureLoaded(true),
      useSosDutyStore.getState().ensureRoomsLoaded(true),
    ]);
    if (acct && userAccountIdRef.current !== acct) return;
    await syncDeliveryProgressDetails(freshAlerts, acct);
  }, [fetchAlerts, syncDeliveryNotifications, syncDeliveryProgressDetails]);

  const handleCompleteDeliveryOrderFromNotification = useCallback(
    async (item: NormalDeliveryFeedItem) => {
      if (!item.alertId || busyDeliveryAlertId) return;
      setBusyDeliveryAlertId(item.alertId);
      const acct =
        currentUser?.accountId ||
        useStaffProfileStore.getState().staffMe?.account?.accountId ||
        userAccountIdRef.current;

      try {
        let latestJob: JobResponse | null = null;
        let submittedClosingStep = false;

        if (item.jobId) {
          latestJob = await dispatchApi.getJobDetail(item.jobId).catch(() => null);
          if (latestJob) {
            const jKey = item.jobId.toLowerCase();
            const nextJobs = { ...alertJobsByIdRef.current, [jKey]: latestJob };
            alertJobsByIdRef.current = nextJobs;
            setAlertJobsById(nextJobs);
          }

          const runningStep = selectedRunningStep(latestJob);
          const stepPhase = deliveryPhase(runningStep);
          const stepCode = String(runningStep?.stepCodeSnapshot || '').trim().toUpperCase();
          const isPostReceiveStep =
            stepPhase === 'receiver' &&
            (stepCode === 'CLOSE_RECEIVER' || stepCode === 'VERIFY_RECEIVER');

          if (latestJob && runningStep && isPostReceiveStep && acct) {
            const reqId = latestJob.serviceRequestId || item.serviceRequestId;
            let linkedDelivery: DeliveryResponse | undefined = reqId
              ? mergedDeliveriesByRequestId[reqId.toLowerCase()]
              : undefined;
            if (!linkedDelivery && reqId) {
              linkedDelivery = await deliveryApi.getDeliveryById(reqId).catch(() => undefined);
            }
            const assigned = expectedDeliveryAccount(latestJob, stepPhase, linkedDelivery);
            const respPayload = handoffResponse(runningStep);
            if (
              respPayload &&
              (!assigned || assigned.toLowerCase() === acct.toLowerCase())
            ) {
              await deliveryApi.respondJobStep(
                runningStep.jobStepId,
                respPayload,
                handoffResponseKey(runningStep.jobStepId, acct, respPayload.responseType)
              );
              submittedClosingStep = true;
              const refreshedJob = await dispatchApi.getJobDetail(item.jobId).catch(() => null);
              if (refreshedJob) {
                latestJob = refreshedJob;
                const jKey = item.jobId.toLowerCase();
                const nextJobs = { ...alertJobsByIdRef.current, [jKey]: refreshedJob };
                alertJobsByIdRef.current = nextJobs;
                setAlertJobsById(nextJobs);
              }
            }
          }
        }

        const postStep = selectedRunningStep(latestJob);
        const postStepCode = String(postStep?.stepCodeSnapshot || '').trim().toUpperCase();
        const stillWaitingReceiverClosing = Boolean(
          latestJob?.status === 'RUNNING' &&
            deliveryPhase(postStep) === 'receiver' &&
            (postStepCode === 'CLOSE_RECEIVER' ||
              postStepCode === 'LOCK_RECEIVER' ||
              postStepCode === 'VERIFY_RECEIVER')
        );

        if (stillWaitingReceiverClosing) {
          const freshAlerts = await fetchAlerts(acct, 30);
          await Promise.all([
            syncDeliveryNotifications().catch(() => []),
            syncDeliveryProgressDetails(freshAlerts, acct),
          ]);

          if (
            submittedClosingStep ||
            postStepCode === 'LOCK_RECEIVER' ||
            postStepCode === 'VERIFY_RECEIVER'
          ) {
            Alert.alert(
              submittedClosingStep
                ? 'Đã xác nhận đóng nắp ngăn hàng'
                : 'Đơn hàng đang chờ khóa ngăn hàng',
              'Robot đang khóa lại Servo (B). Vui lòng kiểm tra khóa tủ chắc chắn nếu được yêu cầu ở tab Nhiệm vụ.',
              item.jobId
                ? [
                    { text: 'Để sau', style: 'cancel' },
                    {
                      text: 'Mở tab Nhiệm vụ',
                      onPress: () =>
                        navigation.navigate('Explore', {
                          focusJobId: item.jobId,
                          focusJobNonce: Date.now(),
                        }),
                    },
                  ]
                : [{ text: 'Đóng' }]
            );
          } else if (item.jobId) {
            navigation.navigate('Explore', {
              focusJobId: item.jobId,
              focusJobNonce: Date.now(),
            });
          }
          return;
        }

        const serverAction = resolveDeliveryAlertServerAction(item.alert);
        if (serverAction === 'ACK_THEN_RESOLVE') {
          await alertApi.acknowledgeAlert(item.alertId);
          await alertApi.resolveAlert(item.alertId);
        } else if (serverAction === 'RESOLVE') {
          await alertApi.resolveAlert(item.alertId);
        }

        const keysToComplete = [`alert:${item.alertId.toLowerCase()}`];
        if (item.jobId && (!latestJob || latestJob.status === 'SUCCEEDED')) {
          keysToComplete.push(`job:${item.jobId.toLowerCase()}`);
        }

        if (item.jobId && latestJob?.status === 'SUCCEEDED') {
          const siblingItems = deliveryFeed.filter(
            (other) =>
              other.alertId !== item.alertId &&
              other.jobId?.toLowerCase() === item.jobId?.toLowerCase()
          );
          for (const sibling of siblingItems) {
            keysToComplete.push(`alert:${sibling.alertId.toLowerCase()}`);
          }
          const siblingResolvableIds = siblingItems
            .filter((other) => resolveDeliveryAlertServerAction(other.alert) === 'RESOLVE')
            .map((other) => other.alertId);
          if (siblingResolvableIds.length > 0) {
            await Promise.allSettled(
              siblingResolvableIds.map((id) => alertApi.resolveAlert(id))
            );
          }
        }

        await markDeliveryNotificationsCompleted(keysToComplete);

        const freshAlerts = await fetchAlerts(acct, 30);
        await Promise.all([
          syncDeliveryNotifications().catch(() => []),
          syncDeliveryProgressDetails(freshAlerts, acct),
        ]);
      } catch (err: any) {
        Alert.alert(
          'Không thể hoàn thành đơn nhận hàng',
          err?.message || 'Chưa thể cập nhật hoàn tất đơn nhận hàng. Vui lòng thử lại.'
        );
      } finally {
        setBusyDeliveryAlertId(null);
      }
    },
    [
      busyDeliveryAlertId,
      currentUser?.accountId,
      deliveryFeed,
      fetchAlerts,
      markDeliveryNotificationsCompleted,
      mergedDeliveriesByRequestId,
      navigation,
      syncDeliveryNotifications,
      syncDeliveryProgressDetails,
    ]
  );

  const handleOpenDeliveryOrderFromNotification = useCallback(
    (item: NormalDeliveryFeedItem) => {
      if (item.canAcknowledge && item.alertId) {
        void alertApi
          .acknowledgeAlert(item.alertId)
          .then(() => fetchAlerts(userAccountIdRef.current, 30))
          .catch(() => null);
      }
      navigation.navigate(
        'Explore',
        item.jobId
          ? {
              focusJobId: item.jobId,
              focusJobNonce: Date.now(),
            }
          : undefined
      );
    },
    [fetchAlerts, navigation]
  );

  const getDeliveryTonePalette = (tone: DeliveryAlertTone) => {
    switch (tone) {
      case 'emerald':
        return {
          iconBg: '#ECFDF5',
          iconColor: '#059669',
          badgeBg: '#ECFDF5',
          badgeText: '#047857',
        };
      case 'teal':
        return {
          iconBg: '#CCFBF1',
          iconColor: '#0D9488',
          badgeBg: '#F0FDFA',
          badgeText: '#0F766E',
        };
      case 'sky':
        return {
          iconBg: '#E0F2FE',
          iconColor: '#0284C7',
          badgeBg: '#E0F2FE',
          badgeText: '#0369A1',
        };
      default:
        return {
          iconBg: '#F1F5F9',
          iconColor: '#64748B',
          badgeBg: '#F1F5F9',
          badgeText: '#475569',
        };
    }
  };

  if (!isSosDuty) {
    return (
      <View style={styles.container}>
        <StaffHeader />

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.pageHeader}>
            <Text style={styles.pageHeaderSub}>GIAO NHẬN ROBOT · THÔNG BÁO</Text>
            <View style={[styles.titleRow, { gap: 8 }]}>
              <Text
                style={[styles.pageTitle, { flex: 1, fontSize: 22 }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                Thông báo nhận hàng
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {isLoadingAlerts ? (
                  <ActivityIndicator size="small" color={Colors.actionSurface} />
                ) : (
                  <TouchableOpacity
                    onPress={() => {
                      void refreshNormalDeliveryFeed();
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <RefreshCw size={16} color={Colors.actionSurface} />
                  </TouchableOpacity>
                )}
                <View
                  style={[
                    styles.deliveryCountBadge,
                    unreadDeliveryCount === 0 && styles.deliveryCountBadgeMuted,
                  ]}
                >
                  <View
                    style={[
                      styles.deliveryCountDot,
                      unreadDeliveryCount === 0 && styles.deliveryCountDotMuted,
                    ]}
                  />
                  <Text
                    style={[
                      styles.deliveryCountText,
                      unreadDeliveryCount === 0 && styles.deliveryCountTextMuted,
                    ]}
                  >
                    {unreadDeliveryCount > 0 ? `${unreadDeliveryCount} MỚI` : 'ĐÃ XEM HẾT'}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {deliveryFeed.length > 0 ? (
            deliveryFeed.map((item) => {
              const palette = getDeliveryTonePalette(item.badgeTone);
              const isBusyThis = busyDeliveryAlertId === item.alertId;
              const formattedTime = formatShortTime(item.createdAt) || 'Vừa xong';
              const linkedJob = item.jobId
                ? mergedDeliveryJobsById[item.jobId.toLowerCase()]
                : undefined;
              const runningStep = selectedRunningStep(linkedJob || null);
              const runningStepCode = String(runningStep?.stepCodeSnapshot || '')
                .trim()
                .toUpperCase();
              const hasPendingClosingStep = Boolean(
                linkedJob?.status === 'RUNNING' &&
                  deliveryPhase(runningStep) === 'receiver' &&
                  (runningStepCode === 'CLOSE_RECEIVER' ||
                    runningStepCode === 'LOCK_RECEIVER' ||
                    runningStepCode === 'VERIFY_RECEIVER')
              );
              const isOrderFullyDone =
                item.isReceived && item.isCompleted && !hasPendingClosingStep;

              return (
                <View
                  key={item.id}
                  style={[
                    styles.deliveryCard,
                    item.isUnread && styles.deliveryCardUnread,
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View
                      style={[
                        styles.deliveryIconBox,
                        { backgroundColor: palette.iconBg },
                      ]}
                    >
                      {item.iconKind === 'arrived' ? (
                        <PackageCheck size={19} color={palette.iconColor} />
                      ) : item.iconKind === 'approaching' ? (
                        <Truck size={19} color={palette.iconColor} />
                      ) : item.iconKind === 'created' ? (
                        <Package size={19} color={palette.iconColor} />
                      ) : (
                        <Bell size={19} color={palette.iconColor} />
                      )}
                    </View>
                    <View style={styles.cardTitleBox}>
                      <Text style={styles.cardTitle}>{item.title}</Text>
                      {item.routeSummary ? (
                        <Text style={styles.deliveryRouteSub} numberOfLines={1}>
                          {item.routeSummary}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.deliveryStatusPill,
                        { backgroundColor: palette.badgeBg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.deliveryStatusPillText,
                          { color: palette.badgeText },
                        ]}
                      >
                        {item.badgeLabel}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.metaRow}>
                    <View style={styles.metaCol}>
                      <Text style={styles.metaLabel}>LOẠI THÔNG BÁO</Text>
                      <Text style={styles.metaVal} numberOfLines={1}>
                        {item.typeLabel}
                      </Text>
                    </View>
                    <View style={styles.metaCol}>
                      <Text style={styles.metaLabel}>GIỜ</Text>
                      <Text style={styles.metaVal}>{formattedTime}</Text>
                    </View>
                  </View>

                  <Text style={styles.cardDesc}>{item.message}</Text>

                  <View style={styles.btnRow}>
                    {item.isReceived ? (
                      <TouchableOpacity
                        style={[
                          isOrderFullyDone
                            ? styles.deliveryCompletedBtn
                            : styles.deliveryCompleteBtn,
                          isBusyThis && { opacity: 0.65 },
                        ]}
                        onPress={() => void handleCompleteDeliveryOrderFromNotification(item)}
                        disabled={isBusyThis || isOrderFullyDone}
                        activeOpacity={0.85}
                      >
                        {isBusyThis ? (
                          <ActivityIndicator
                            size="small"
                            color={isOrderFullyDone ? '#047857' : '#FFFFFF'}
                          />
                        ) : (
                          <>
                            <CheckCircle2
                              size={16}
                              color={isOrderFullyDone ? '#047857' : '#FFFFFF'}
                            />
                            <Text
                              style={
                                isOrderFullyDone
                                  ? styles.deliveryCompletedBtnText
                                  : styles.deliveryPrimaryBtnText
                              }
                            >
                              {isOrderFullyDone ? 'Đã hoàn thành đơn nhận hàng' : item.primaryActionLabel}
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        style={[styles.deliveryPrimaryBtn, isBusyThis && { opacity: 0.65 }]}
                        onPress={() => handleOpenDeliveryOrderFromNotification(item)}
                        disabled={isBusyThis}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.deliveryPrimaryBtnText}>
                          {item.primaryActionLabel}
                        </Text>
                        <ArrowRight size={15} color="#FFFFFF" />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.emptyContainer}>
              <View style={styles.deliveryEmptyCircle}>
                <PackageCheck size={36} color="#0D9488" />
              </View>
              <Text style={styles.emptyTitle}>Chưa có thông báo nhận hàng</Text>
              <Text style={styles.emptySubtitle}>
                Khi có đơn vận chuyển mới hoặc robot mang hàng đến phòng của bạn, thông báo sẽ hiển thị tại đây.
              </Text>
              <TouchableOpacity
                style={styles.deliveryEmptyRefreshBtn}
                onPress={() => {
                  void refreshNormalDeliveryFeed();
                }}
                activeOpacity={0.8}
              >
                <RefreshCw size={14} color="#0369A1" />
                <Text style={styles.deliveryEmptyRefreshText}>Cập nhật lại</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StaffHeader />

      <ScrollView
        ref={scrollViewRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.pageHeader}>
          <Text style={styles.pageHeaderSub}>HỆ THỐNG · TRUNG TÂM CẢNH BÁO</Text>
          <View style={styles.titleRow}>
            <Text style={styles.pageTitle}>Cảnh báo khẩn cấp</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {isLoadingAlerts || isLoadingIncidents ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : (
                <TouchableOpacity
                  onPress={() => {
                    fetchIncidents();
                    fetchAlerts();
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <RefreshCw size={16} color={Colors.primary} />
                </TouchableOpacity>
              )}
              <Animated.View style={[styles.activeAlertBadge, { opacity: hasUrgent ? flashAnim : 1 }]}>
                <View style={styles.alertDot} />
                <Text style={styles.activeAlertText}>{activeAlertCount} ĐANG XẢY RA</Text>
              </Animated.View>
            </View>
          </View>
        </View>

        {displayAlerts.length > 0 ? (
          displayAlerts.map((alertItem) => {
            const linkedIncident = alertItem.incidentId
              ? liveIncidents.find((i) => i.incidentId === alertItem.incidentId)
              : undefined;
            const alertKind = classifyEmergencyAlertKind(alertItem, linkedIncident);
            const isFall = alertKind === 'AUTO_FALL';
            const isAutoGestureSos = alertKind === 'AUTO_GESTURE_SOS';
            const isCameraViewOnly = isFall || isAutoGestureSos;
            const isSosCard = alertKind === 'BUTTON_SOS';
            const usesPostViewDecisionFlow = isSosCard || isCameraViewOnly;
            const incidentStatus = linkedIncident?.status;
            const isFalseAlarm = incidentStatus === 'FALSE_ALARM';
            const isClosed = incidentStatus === 'CLOSED' || (!incidentStatus && alertItem.status === 'CLOSED');
            const isResolvedPendingClose =
              !isClosed &&
              !isFalseAlarm &&
              (incidentStatus === 'RESOLVED' || (!incidentStatus && alertItem.status === 'RESOLVED'));
            const isFinalClosedOrFalseAlarm = isClosed || isFalseAlarm;
            const isConfirmedInProgress = incidentStatus === 'IN_PROGRESS';
            const isAcknowledged =
              !isFinalClosedOrFalseAlarm &&
              !isResolvedPendingClose &&
              (alertItem.status === 'ACKNOWLEDGED' || incidentStatus === 'ACKNOWLEDGED');
            const isOpen =
              !isFinalClosedOrFalseAlarm && !isResolvedPendingClose && alertItem.status === 'OPEN';
            const isCritical = alertItem.severity === 'CRITICAL' || isFall || isAutoGestureSos;
            const isResolvingThis = resolvingAlertId === alertItem.alertId;
            const data = alertItem.dataJson || {};
            const metrics = data.metrics || {};

            const sosScopeKey = alertItem.incidentId
              ? buildSosScopeKey({
                  serverUrl: currentServerUrl,
                  accountId: currentAccountKey,
                  incidentId: alertItem.incidentId,
                })
              : null;
            const completedCall = sosScopeKey ? completedCallsByScope[sosScopeKey] : undefined;
            const callFeedback = alertItem.incidentId
              ? callFeedbackByIncident[alertItem.incidentId]
              : undefined;
            const sosPermission = linkedIncident
              ? canActOnSosDecision(linkedIncident, currentUser)
              : null;
            const sosCompletionPerm = linkedIncident
              ? canActOnSosCompletion(linkedIncident, currentUser)
              : null;
            const confirmMeta = extractSosConfirmationMeta(linkedIncident);
            const isSubmittingDecision =
              Boolean(alertItem.incidentId) && decisionInFlightIncidentId === alertItem.incidentId;
            const routingLabel = getSosRoutingStatusLabel(linkedIncident?.sosRoutingStatus);
            const assignedToMe =
              Boolean(linkedIncident?.sosResponderAccountId) &&
              Boolean(currentUser?.accountId) &&
              linkedIncident?.sosResponderAccountId === currentUser?.accountId;

            return (
              <View
                key={alertItem.alertId}
                onLayout={(ev) => {
                  if (alertItem.incidentId) {
                    cardYByIncidentRef.current[alertItem.incidentId] = ev.nativeEvent.layout.y;
                  }
                }}
                style={[
                  isCritical && isOpen ? styles.cardAlertRed : styles.cardNormal,
                  Boolean(alertItem.incidentId) &&
                    recentFocusedIncidentId === alertItem.incidentId && {
                      borderColor: '#0284C7',
                      borderWidth: 2,
                    },
                  (isResolvedPendingClose || isFinalClosedOrFalseAlarm) && { opacity: 0.92 },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={isCritical ? styles.cardIconBoxRed : styles.cardIconBoxOrange}>
                    <Text style={{ fontSize: 16 }}>
                      {isFall ? '🚨' : isAutoGestureSos ? '✋' : isCritical ? '🆘' : '⚠️'}
                    </Text>
                  </View>
                  <View style={styles.cardTitleBox}>
                    <Text style={styles.cardTitle}>{getAlertTitle(alertItem, linkedIncident)}</Text>
                    {isCameraViewOnly && (data.algorithm || data.source || data.detection_kind) ? (
                      <Text style={styles.fallSubBadge}>
                        {data.source === 'PATROL_VISION_AI'
                          ? 'Nguồn: Tuần tra tự động'
                          : data.source === 'CONTINUOUS_VISION_AI'
                          ? 'Nguồn: Camera liên tục'
                          : `AI: ${data.algorithm || 'VISION'}`}
                        {data.detection_kind ? ` · ${data.detection_kind}` : ''}
                        {typeof data.confidence === 'number'
                          ? ` · ${(data.confidence * 100).toFixed(1)}%`
                          : ''}
                        {metrics.detection_mode ? ` · ${metrics.detection_mode}` : ''}
                      </Text>
                    ) : null}
                  </View>
                  <View
                    style={
                      isFalseAlarm
                        ? styles.statusTagGray
                        : isOpen
                        ? styles.statusTagRed
                        : isConfirmedInProgress || isAcknowledged
                        ? styles.statusTagBlue
                        : isResolvedPendingClose
                        ? styles.statusTagGreen
                        : styles.statusTagGray
                    }
                  >
                    <Text style={[styles.statusTagText, isFalseAlarm && { color: Colors.textSecondary }]}>
                      {isFalseAlarm
                        ? 'Báo nhầm'
                        : isOpen
                        ? 'Đang xảy ra'
                        : isConfirmedInProgress
                        ? isCameraViewOnly
                          ? 'Đang xử lý (Sự cố thật)'
                          : 'Đang xử lý (SOS thật)'
                        : isAcknowledged
                        ? 'Đã tiếp nhận'
                        : isResolvedPendingClose
                        ? 'Đã giải quyết'
                        : 'Đã đóng'}
                    </Text>
                  </View>
                </View>

                <View style={styles.metaRow}>
                  <View style={styles.metaCol}>
                    <Text style={styles.metaLabel}>BẢN ĐỒ / KHU VỰC</Text>
                    <Text style={styles.metaVal} numberOfLines={1}>
                      {getAlertLocation(alertItem)}
                    </Text>
                  </View>
                  <View style={styles.metaCol}>
                    <Text style={styles.metaLabel}>ROBOT</Text>
                    <Text style={styles.metaVal}>{getAlertRobot(alertItem)}</Text>
                  </View>
                  <View style={styles.metaCol}>
                    <Text style={styles.metaLabel}>GIỜ</Text>
                    <Text style={styles.metaVal}>
                      {alertItem.createdAt
                        ? new Date(alertItem.createdAt).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Vừa xong'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.cardDesc}>
                  {alertItem.message || 'Cảnh báo từ hệ thống Robot. Cần nhân viên y tế xác minh.'}
                </Text>

                {usesPostViewDecisionFlow && (linkedIncident?.sosResponderAccountId || routingLabel) ? (
                  <View style={styles.sosAssignRow}>
                    <Text style={styles.sosAssignText} numberOfLines={2}>
                      {linkedIncident?.sosResponderAccountId
                        ? `Phân công: ${assignedToMe ? 'Bạn (Staff phụ trách SOS)' : linkedIncident.sosResponderAccountId}`
                        : 'Chưa gắn tài khoản phân công'}
                      {routingLabel ? ` · ${routingLabel}` : ''}
                    </Text>
                  </View>
                ) : null}

                {isCameraViewOnly && metrics.reason ? (
                  <View style={styles.sampleAlertBanner}>
                    <Text style={styles.sampleAlertText}>
                      Lý do AI: {metrics.reason}
                      {data.floor_evidence ? ` · Bằng chứng sàn: ${data.floor_evidence}` : ''}
                    </Text>
                  </View>
                ) : null}

                {isCameraViewOnly &&
                alertItem.incidentId &&
                locationSummaryByIncident[alertItem.incidentId] ? (
                  <View style={styles.sosNoticeBanner}>
                    <MapPin size={14} color="#0369A1" />
                    <Text style={[styles.sosNoticeText, { color: '#0369A1' }]}>
                      {locationSummaryByIncident[alertItem.incidentId]}
                    </Text>
                  </View>
                ) : null}

                {/* CÁC CẢNH BÁO KHÁC NGOÀI SOS BẤM NÚT / TÉ NGÃ / GESTURE_SOS */}
                {!usesPostViewDecisionFlow && isOpen && (
                  <TouchableOpacity
                    style={styles.sosEmergencyCallBtn}
                    onPress={() => handleAcknowledgeAlert(alertItem)}
                    activeOpacity={0.8}
                    disabled={inFlightAlertId === alertItem.alertId}
                  >
                    {inFlightAlertId === alertItem.alertId ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Check size={18} color="#FFFFFF" strokeWidth={2.5} />
                        <Text style={styles.sosEmergencyCallBtnText}>Tiếp nhận cảnh báo</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {!usesPostViewDecisionFlow && isAcknowledged && (
                  <TouchableOpacity
                    style={styles.outlineResolveBtn}
                    onPress={() => handleResolveAlert(alertItem)}
                    activeOpacity={0.8}
                    disabled={isResolvingThis}
                  >
                    {isResolvingThis ? (
                      <ActivityIndicator size="small" color={Colors.primary} />
                    ) : (
                      <>
                        <Check size={14} color={Colors.primary} />
                        <Text style={styles.outlineResolveBtnText}>Đánh dấu đã giải quyết ✓</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {/* LUỒNG THỐNG NHẤT:
                    - BUTTON_SOS: Đàm thoại ASSIST -> Kết thúc cuộc gọi -> Xác nhận SOS thật / Báo nhầm -> Bản đồ -> Xác nhận kết thúc SOS (/resolve -> /close)
                    - AUTO_FALL & AUTO_GESTURE_SOS: Xem camera robot (MONITOR, không audio) -> Kết thúc xem -> Xác nhận sự cố / Báo nhầm -> Bản đồ -> Xác nhận kết thúc SOS (/resolve -> /close) */}
                {usesPostViewDecisionFlow && (
                  <View style={{ gap: 8 }}>
                    {isFinalClosedOrFalseAlarm ? (
                      <View style={styles.sosTerminalBox}>
                        <Text style={styles.sosTerminalTitle}>
                          {isFalseAlarm
                            ? 'Trạng thái: Báo nhầm (FALSE_ALARM)'
                            : 'Trạng thái: Đã đóng hoàn tất (CLOSED)'}
                        </Text>
                        {linkedIncident?.resolutionNote ? (
                          <Text style={styles.sosTerminalNote}>
                            Ghi chú: {linkedIncident.resolutionNote}
                          </Text>
                        ) : null}
                      </View>
                    ) : isResolvedPendingClose && linkedIncident ? (
                      <>
                        <View style={styles.sosConfirmedBox}>
                          <View style={styles.sosConfirmedHeader}>
                            <CheckCircle2 size={16} color="#059669" />
                            <Text style={styles.sosConfirmedTitle}>
                              Đã giải quyết (RESOLVED) · Chờ đóng hoàn tất (CLOSED)
                            </Text>
                          </View>
                          {linkedIncident.resolutionNote ? (
                            <Text style={styles.sosConfirmedMeta}>
                              Ghi chú: {linkedIncident.resolutionNote}
                            </Text>
                          ) : null}
                        </View>

                        {callFeedback ? (
                          <View style={styles.sosNoticeBanner}>
                            <Clock size={14} color="#B45309" />
                            <Text style={styles.sosNoticeText}>{callFeedback}</Text>
                          </View>
                        ) : null}

                        {sosCompletionPerm?.allowed ? (
                          <TouchableOpacity
                            style={[
                              styles.blueBtn,
                              { flex: 0, height: 48, width: '100%' },
                              isSubmittingDecision && { opacity: 0.6 },
                            ]}
                            onPress={() => void handleRetryCloseSos(linkedIncident)}
                            activeOpacity={0.85}
                            disabled={isSubmittingDecision}
                          >
                            {isSubmittingDecision ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <>
                                <CheckCircle2 size={16} color="#FFFFFF" />
                                <Text style={styles.blueBtnText}>
                                  Xác nhận kết thúc SOS (Thử lại đóng)
                                </Text>
                              </>
                            )}
                          </TouchableOpacity>
                        ) : (
                          <Text style={styles.sosPermissionHint}>
                            {sosCompletionPerm?.reason ||
                              'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền đóng sự cố.'}
                          </Text>
                        )}
                      </>
                    ) : isConfirmedInProgress && linkedIncident ? (
                      <>
                        <View style={styles.sosConfirmedBox}>
                          <View style={styles.sosConfirmedHeader}>
                            <CheckCircle2 size={16} color="#059669" />
                            <Text style={styles.sosConfirmedTitle}>
                              {isCameraViewOnly
                                ? 'Đã xác nhận sự cố · IN_PROGRESS'
                                : 'Đã xác nhận SOS thật · IN_PROGRESS'}
                            </Text>
                          </View>
                          {confirmMeta.confirmedByAccountId ? (
                            <Text style={styles.sosConfirmedMeta}>
                              Người xác nhận: {confirmMeta.confirmedByAccountId}
                              {confirmMeta.confirmedAt
                                ? ` · ${formatShortTime(confirmMeta.confirmedAt) || ''}`
                                : ''}
                            </Text>
                          ) : confirmMeta.acknowledgedByAccountId ? (
                            <Text style={styles.sosConfirmedMeta}>
                              Người tiếp nhận: {confirmMeta.acknowledgedByAccountId}
                              {confirmMeta.acknowledgedAt
                                ? ` · ${formatShortTime(confirmMeta.acknowledgedAt) || ''}`
                                : ''}
                            </Text>
                          ) : null}
                        </View>

                        <TouchableOpacity
                          style={styles.viewRouteBtn}
                          onPress={() => handleOpenSosRouteOnMap(linkedIncident.incidentId)}
                          activeOpacity={0.85}
                        >
                          <Navigation size={17} color="#FFFFFF" />
                          <Text style={styles.viewRouteBtnText}>Xem đường đến SOS</Text>
                        </TouchableOpacity>

                        {callFeedback ? (
                          <View style={styles.sosNoticeBanner}>
                            <Clock size={14} color="#B45309" />
                            <Text style={styles.sosNoticeText}>{callFeedback}</Text>
                          </View>
                        ) : null}

                        <View style={styles.btnRow}>
                          {sosCompletionPerm?.allowed ? (
                            <TouchableOpacity
                              style={[
                                styles.blueBtn,
                                { flex: 1.15 },
                                isSubmittingDecision && { opacity: 0.6 },
                              ]}
                              onPress={() => handleOpenCompleteSosModal(linkedIncident, alertItem)}
                              activeOpacity={0.85}
                              disabled={isSubmittingDecision}
                            >
                              {isSubmittingDecision ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <>
                                  <CheckCircle2 size={15} color="#FFFFFF" />
                                  <Text style={styles.blueBtnText}>Xác nhận kết thúc SOS</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          ) : null}

                          <TouchableOpacity
                            style={[styles.tealBtn, { flex: 0.9 }]}
                            onPress={() =>
                              isCameraViewOnly
                                ? void openViewOnlyCameraForAlert(alertItem)
                                : void handleAcceptSosCall(alertItem)
                            }
                            activeOpacity={0.8}
                            disabled={inFlightAlertId === alertItem.alertId}
                          >
                            <Video size={15} color={Colors.textPrimary} />
                            <Text style={styles.tealBtnText}>
                              {isCameraViewOnly ? 'Xem lại camera robot' : 'Vào lại đàm thoại'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {!sosCompletionPerm?.allowed ? (
                          <Text style={styles.sosPermissionHint}>
                            {sosCompletionPerm?.reason ||
                              'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền kết thúc SOS.'}
                          </Text>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {isCameraViewOnly ? (
                          <View style={{ gap: 8 }}>
                            <View style={styles.btnRow}>
                              <TouchableOpacity
                                style={[styles.cameraCheckBtn, { flex: 1.35 }]}
                                onPress={() => void openViewOnlyCameraForAlert(alertItem)}
                                activeOpacity={0.8}
                                disabled={inFlightAlertId === alertItem.alertId}
                              >
                                {inFlightAlertId === alertItem.alertId ? (
                                  <ActivityIndicator size="small" color="#FFFFFF" />
                                ) : (
                                  <>
                                    <Eye size={16} color="#FFFFFF" />
                                    <Text style={styles.cameraCheckBtnText}>
                                      {completedCall ? 'Xem lại camera robot' : 'Xem camera robot'}
                                    </Text>
                                  </>
                                )}
                              </TouchableOpacity>

                              <TouchableOpacity
                                style={[styles.tealBtn, { flex: 0.85 }]}
                                onPress={() => {
                                  setSelectedAlert(alertItem);
                                  if (alertItem.incidentId) {
                                    void fetchIncidentLocationSummary(alertItem.incidentId);
                                  }
                                  setShowFallDetail(true);
                                }}
                                activeOpacity={0.8}
                              >
                                <AlertTriangle size={15} color={Colors.tealDark} />
                                <Text style={styles.tealBtnText}>Chi tiết AI</Text>
                              </TouchableOpacity>
                            </View>

                            {alertItem.incidentId ? (
                              <TouchableOpacity
                                style={styles.tealBtn}
                                onPress={() => handleOpenSosRouteOnMap(alertItem.incidentId!)}
                                activeOpacity={0.8}
                              >
                                <MapPin size={15} color={Colors.tealDark} />
                                <Text style={styles.tealBtnText}>Xem vị trí trên bản đồ</Text>
                              </TouchableOpacity>
                            ) : null}
                          </View>
                        ) : (
                          isOpen &&
                          !completedCall && (
                            <TouchableOpacity
                              style={styles.sosEmergencyCallBtn}
                              onPress={() => handleAcceptSosCall(alertItem)}
                              activeOpacity={0.8}
                              disabled={inFlightAlertId === alertItem.alertId}
                            >
                              {inFlightAlertId === alertItem.alertId ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <>
                                  <PhoneCall size={18} color="#FFFFFF" strokeWidth={2.5} />
                                  <Text style={styles.sosEmergencyCallBtnText}>
                                    Nhận SOS · Camera và đàm thoại
                                  </Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )
                        )}

                        {callFeedback ? (
                          <View style={styles.sosNoticeBanner}>
                            <Clock size={14} color="#B45309" />
                            <Text style={styles.sosNoticeText}>{callFeedback}</Text>
                          </View>
                        ) : null}

                        {((isCameraViewOnly && linkedIncident) || (completedCall && linkedIncident)) ? (() => {
                          const fallActionState = getFallConfirmationActionState({
                            alertKind,
                            incident: linkedIncident,
                            isViewingActiveMonitorForIncident: false,
                            hasCompletedCameraView: Boolean(completedCall),
                            decisionPermission: sosPermission,
                          });
                          return (
                            <View style={styles.sosDecisionBox}>
                              <Text style={styles.sosDecisionHeader}>
                                {completedCall
                                  ? isCameraViewOnly
                                    ? `Đã kết thúc xem camera robot (Phiên ${completedCall.sessionId.slice(0, 8)})`
                                    : `Cuộc gọi ASSIST đã kết thúc (Phiên ${completedCall.sessionId.slice(0, 8)})`
                                  : 'Bấm "Xem camera robot" rồi bấm "Xác nhận sự cố" hoặc "Báo nhầm" ngay khi đang xem camera.'}
                              </Text>
                              {fallActionState.helperMessage ? (
                                <Text style={styles.sosPermissionHint}>
                                  {fallActionState.helperMessage}
                                </Text>
                              ) : null}
                              {sosPermission?.allowed ? (
                                <View style={styles.btnRow}>
                                  <TouchableOpacity
                                    style={[
                                      fallActionState.requiresCameraReopen
                                        ? [styles.cameraCheckBtn, { flex: 1.25, height: 44 }]
                                        : styles.confirmSosBtn,
                                      (isSubmittingDecision || inFlightAlertId === alertItem.alertId) && {
                                        opacity: 0.6,
                                      },
                                    ]}
                                    onPress={() => {
                                      if (fallActionState.requiresCameraReopen) {
                                        void openViewOnlyCameraForAlert(alertItem);
                                      } else {
                                        void handleConfirmRealSos(linkedIncident, {
                                          alertItem,
                                          alertKind,
                                        });
                                      }
                                    }}
                                    disabled={
                                      isSubmittingDecision || inFlightAlertId === alertItem.alertId
                                    }
                                    activeOpacity={0.85}
                                  >
                                    {isSubmittingDecision || inFlightAlertId === alertItem.alertId ? (
                                      <ActivityIndicator size="small" color="#FFFFFF" />
                                    ) : (
                                      <>
                                        {fallActionState.requiresCameraReopen ? (
                                          <Video size={16} color="#FFFFFF" />
                                        ) : (
                                          <CheckCircle2 size={16} color="#FFFFFF" />
                                        )}
                                        <Text style={styles.confirmSosBtnText}>
                                          {fallActionState.primaryActionLabel}
                                        </Text>
                                      </>
                                    )}
                                  </TouchableOpacity>

                                  <TouchableOpacity
                                    style={[
                                      styles.falseAlarmBtn,
                                      isSubmittingDecision && { opacity: 0.6 },
                                    ]}
                                    onPress={() => handleOpenFalseAlarmModal(linkedIncident, alertItem)}
                                    disabled={isSubmittingDecision}
                                    activeOpacity={0.85}
                                  >
                                    <XCircle size={16} color="#B91C1C" />
                                    <Text style={styles.falseAlarmBtnText}>Báo nhầm</Text>
                                  </TouchableOpacity>
                                </View>
                              ) : (
                                <Text style={styles.sosPermissionHint}>
                                  {sosPermission?.reason ||
                                    'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có thể xác nhận.'}
                                </Text>
                              )}
                            </View>
                          );
                        })() : (
                          !isOpen &&
                          !isCameraViewOnly && (
                            <View style={styles.sosNoticeBanner}>
                              <Clock size={14} color="#0369A1" />
                              <Text style={[styles.sosNoticeText, { color: '#0369A1' }]}>
                                Kết thúc phiên đàm thoại ASSIST để hiển thị lựa chọn Xác nhận SOS thật / Báo nhầm.
                              </Text>
                            </View>
                          )
                        )}

                        {!isCameraViewOnly && (completedCall || !isOpen) && (
                          <TouchableOpacity
                            style={styles.tealBtn}
                            onPress={() => void handleAcceptSosCall(alertItem)}
                            activeOpacity={0.8}
                            disabled={inFlightAlertId === alertItem.alertId}
                          >
                            {inFlightAlertId === alertItem.alertId ? (
                              <ActivityIndicator size="small" color={Colors.primary} />
                            ) : (
                              <>
                                <Video size={15} color={Colors.textPrimary} />
                                <Text style={styles.tealBtnText}>Vào lại đàm thoại</Text>
                              </>
                            )}
                          </TouchableOpacity>
                        )}
                      </>
                    )}
                  </View>
                )}

                {!usesPostViewDecisionFlow && !alertItem.incidentId && alertItem.status === 'RESOLVED' && (
                  <TouchableOpacity
                    style={[styles.outlineResolveBtn, styles.outlineResolveBtnDone, { marginTop: 8 }]}
                    onPress={() => handleCloseAlert(alertItem)}
                    activeOpacity={0.8}
                  >
                    <Check size={14} color="#059669" />
                    <Text style={[styles.outlineResolveBtnText, { color: '#059669' }]}>
                      Đóng cảnh báo hoàn tất ✓
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        ) : (
          <View style={styles.emptyContainer}>
            <View style={styles.emptyIconCircle}>
              <ShieldAlert size={36} color="#10B981" />
            </View>
            <Text style={styles.emptyTitle}>Khu vực an toàn</Text>
            <Text style={styles.emptySubtitle}>
              Hiện không có cảnh báo khẩn cấp hoặc sự cố té ngã nào. Hệ thống sẵn sàng tiếp nhận khi có tín hiệu từ robot.
            </Text>
            <TouchableOpacity
              style={styles.emptyRefreshBtn}
              onPress={() => {
                fetchIncidents();
                fetchAlerts();
              }}
              activeOpacity={0.8}
            >
              <RefreshCw size={14} color={Colors.primary} />
              <Text style={styles.emptyRefreshText}>Cập nhật lại</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <SOSCallModal
        visible={
          activeCall === null &&
          falseAlarmTarget === null &&
          completeTarget === null &&
          !showFallDetail &&
          showSOSCall
        }
        alertId={selectedAlert?.alertId}
        robotName={selectedAlert ? `Robot ${getAlertRobot(selectedAlert)}` : 'Robot'}
        location={getAlertLocation(selectedAlert)}
        timestamp={
          selectedAlert?.createdAt
            ? new Date(selectedAlert.createdAt).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : undefined
        }
        onAccept={() => {
          const hadSosCallModal = showSOSCallRef.current;
          setShowSOSCall(false);
          if (selectedAlert) {
            const targetAlert = selectedAlert;
            scheduleAfterModalDismiss(() => {
              if (isCameraViewOnlyEmergency(targetAlert, getLinkedIncidentForAlert(targetAlert))) {
                void openViewOnlyCameraForAlert(targetAlert);
              } else {
                void handleAcceptSosCall(targetAlert);
              }
            }, hadSosCallModal);
          }
        }}
        onDecline={() => {
          setShowSOSCall(false);
        }}
      />

      <SOSStreamModal
        visible={
          activeCall === null &&
          falseAlarmTarget === null &&
          completeTarget === null &&
          !showFallDetail &&
          !showSOSCall &&
          showSOSStream
        }
        alertId={selectedAlert?.alertId}
        incidentId={selectedAlert?.incidentId || undefined}
        robotId={
          selectedAlert
            ? getLinkedIncidentForAlert(selectedAlert)?.robotId ||
              getRobotIdFromAlert(selectedAlert) ||
              undefined
            : undefined
        }
        robotName={selectedAlert ? `Robot ${getAlertRobot(selectedAlert)}` : 'Robot'}
        location={getAlertLocation(selectedAlert)}
        onClose={() => {
          setShowSOSStream(false);
          fetchAlerts();
        }}
        onResolve={() => {
          fetchAlerts();
          fetchIncidents();
        }}
        onDispatch={() => {
          setShowSOSStream(false);
          scheduleAfterModalDismiss(() => {
            setShowFallDetail(true);
          }, true);
        }}
      />

      {(() => {
        const selectedIncident = selectedAlert ? getLinkedIncidentForAlert(selectedAlert) : undefined;
        const selectedScopeKey = selectedAlert?.incidentId
          ? buildSosScopeKey({
              serverUrl: currentServerUrl,
              accountId: currentAccountKey,
              incidentId: selectedAlert.incidentId,
            })
          : null;
        const selectedCompletedView = selectedScopeKey ? completedCallsByScope[selectedScopeKey] : undefined;
        const selectedPerm = selectedIncident
          ? canActOnSosDecision(selectedIncident, currentUser)
          : null;
        const selectedCompletionPerm = selectedIncident
          ? canActOnSosCompletion(selectedIncident, currentUser)
          : null;
        return (
          <FallDetectionModal
            visible={
              activeCall === null &&
              falseAlarmTarget === null &&
              completeTarget === null &&
              showFallDetail &&
              selectedAlert !== null
            }
            onClose={() => setShowFallDetail(false)}
            onStartCameraView={() => {
              const hadDetail = showFallDetailRef.current;
              setShowFallDetail(false);
              if (selectedAlert) {
                const targetAlert = selectedAlert;
                scheduleAfterModalDismiss(() => {
                  void openViewOnlyCameraForAlert(targetAlert);
                }, hadDetail);
              }
            }}
            alertItem={selectedAlert}
            incident={selectedIncident}
            incidentId={selectedAlert?.incidentId || undefined}
            alertKind={selectedAlert ? getAlertKind(selectedAlert, selectedIncident) : undefined}
            completedCameraView={selectedCompletedView}
            decisionPermission={selectedPerm}
            completionPermission={selectedCompletionPerm}
            isSubmittingDecision={
              Boolean(selectedIncident) && decisionInFlightIncidentId === selectedIncident?.incidentId
            }
            onConfirmIncident={() => {
              if (selectedIncident) {
                void handleConfirmRealSos(selectedIncident, {
                  alertItem: selectedAlert,
                  alertKind: selectedAlert ? getAlertKind(selectedAlert, selectedIncident) : undefined,
                });
              }
            }}
            onRequestFalseAlarm={() => {
              if (selectedIncident && selectedAlert) {
                handleOpenFalseAlarmModal(selectedIncident, selectedAlert);
              }
            }}
            onRequestCompleteSos={() => {
              if (selectedIncident && selectedAlert) {
                handleOpenCompleteSosModal(selectedIncident, selectedAlert);
              }
            }}
            onRetryCloseSos={() => {
              if (selectedIncident) {
                void handleRetryCloseSos(selectedIncident);
              }
            }}
            onOpenMapRoute={() => {
              if (selectedIncident) {
                handleOpenSosRouteOnMap(selectedIncident.incidentId);
              }
            }}
            locationSummary={
              selectedAlert?.incidentId
                ? locationSummaryByIncident[selectedAlert.incidentId] || null
                : null
            }
            location={getAlertLocation(selectedAlert)}
            robotName={selectedAlert ? `Robot ${getAlertRobot(selectedAlert)}` : 'Robot'}
            onAcknowledge={() => {
              fetchAlerts();
              fetchIncidents();
            }}
          />
        );
      })()}

      {(() => {
        const activeCallIncident = activeCall?.incidentId
          ? getLinkedIncidentForAlert(activeCall.alertItem)
          : undefined;
        const activeCallPerm = activeCallIncident
          ? canActOnSosDecision(activeCallIncident, currentUser)
          : null;
        const activeLocationSummary = activeCall?.incidentId
          ? locationSummaryByIncident[activeCall.incidentId] || null
          : null;
        return (
          <MediaCallModal
            visible={activeCall !== null}
            onClose={(meta) => {
              setActiveCall((cur) => {
                if (!cur) return null;
                if (meta?.sessionId && cur.sessionId && meta.sessionId !== cur.sessionId) {
                  return cur;
                }
                if (meta?.incidentId && cur.incidentId && meta.incidentId !== cur.incidentId) {
                  return cur;
                }
                return null;
              });
              fetchAlerts();
              fetchIncidents();
            }}
            robotId={activeCall?.robotId}
            robotName={activeCall?.robotName}
            mode={activeCall?.mode || 'MONITOR'}
            incidentId={activeCall?.incidentId}
            existingSessionId={activeCall?.sessionId}
            livekitUrl={activeCall?.livekitUrl}
            livekitToken={activeCall?.livekitToken}
            externalError={activeCall?.externalError}
            isRetrying={isRetryingCamera}
            endButtonLabel={getMediaViewerPolicyForMode(activeCall?.mode).endActionLabel}
            incidentStatus={activeCallIncident?.status || null}
            canConfirmIncident={Boolean(activeCallIncident && activeCallPerm?.allowed)}
            decisionPermissionReason={activeCallPerm?.reason || null}
            isSubmittingDecision={Boolean(
              activeCallIncident && decisionInFlightIncidentId === activeCallIncident.incidentId
            )}
            locationSummary={activeLocationSummary}
            onConfirmWhileViewing={
              activeCallIncident
                ? async () => {
                    await handleConfirmRealSos(activeCallIncident, {
                      alertItem: activeCall?.alertItem,
                    });
                  }
                : undefined
            }
            onFalseAlarmWhileViewing={
              activeCallIncident && activeCall?.alertItem
                ? () => {
                    const current = activeCallRef.current;
                    if (current?.sessionId) {
                      void mediaSessionApi
                        .endSession(current.sessionId, 'STAFF_ENDED_VIEW')
                        .catch(() => null);
                    }
                    handleOpenFalseAlarmModal(activeCallIncident, activeCall.alertItem);
                  }
                : undefined
            }
            onOpenMapRouteWhileViewing={
              activeCallIncident
                ? () => {
                    const current = activeCallRef.current;
                    if (current?.sessionId) {
                      void mediaSessionApi
                        .endSession(current.sessionId, 'STAFF_ENDED_VIEW')
                        .catch(() => null);
                    }
                    handleOpenSosRouteOnMap(activeCallIncident.incidentId);
                  }
                : undefined
            }
            onRetryCamera={() => {
              const current = activeCallRef.current;
              if (!current?.alertItem) return;
              if (current.mode === 'ASSIST') {
                setActiveCall(null);
                void handleAcceptSosCall(current.alertItem);
              } else {
                return openViewOnlyCameraForAlert(current.alertItem, { isRetry: true });
              }
            }}
            onSessionEnd={handleMediaCallSessionEnd}
          />
        );
      })()}

      <Modal
        visible={activeCall === null && falseAlarmTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!decisionInFlightIncidentId) setFalseAlarmTarget(null);
        }}
      >
        <KeyboardAvoidingView
          style={styles.falseAlarmBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.falseAlarmSheet}>
            {(() => {
              const targetIsCameraOnly = falseAlarmTarget
                ? isCameraViewOnlyEmergency(falseAlarmTarget.alertItem, falseAlarmTarget.incident)
                : false;
              return (
                <>
                  <Text style={styles.falseAlarmModalTitle}>
                    {targetIsCameraOnly ? 'Báo nhầm cảnh báo sự cố' : 'Báo nhầm tín hiệu SOS'}
                  </Text>
                  <Text style={styles.falseAlarmModalSub}>
                    {targetIsCameraOnly
                      ? 'Nhập lý do xác minh sau khi xem camera robot để chuyển sự cố sang FALSE_ALARM và xóa tuyến đường (nếu có).'
                      : 'Nhập lý do xác minh sau cuộc gọi để chuyển sự cố sang FALSE_ALARM và xóa tuyến đường (nếu có).'}
                  </Text>
                </>
              );
            })()}

            <TextInput
              style={styles.falseAlarmInput}
              placeholder={
                falseAlarmTarget &&
                isCameraViewOnlyEmergency(falseAlarmTarget.alertItem, falseAlarmTarget.incident)
                  ? 'Ví dụ: Đã xem camera robot, không có người té ngã hoặc tín hiệu cầu cứu thật'
                  : 'Ví dụ: Bệnh nhân vô tình chạm nhầm nút SOS, đã nói chuyện xác nhận bình thường'
              }
              placeholderTextColor="#94A3B8"
              value={falseAlarmNote}
              onChangeText={(txt) => {
                setFalseAlarmNote(txt);
                if (falseAlarmNoteError) setFalseAlarmNoteError(null);
              }}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              editable={
                !falseAlarmTarget ||
                decisionInFlightIncidentId !== falseAlarmTarget.incident.incidentId
              }
            />

            {falseAlarmNoteError ? (
              <Text style={styles.falseAlarmErrorText}>{falseAlarmNoteError}</Text>
            ) : null}

            <View style={styles.btnRow}>
              <TouchableOpacity
                style={[styles.tealBtn, { flex: 1 }]}
                onPress={() => setFalseAlarmTarget(null)}
                disabled={
                  Boolean(falseAlarmTarget) &&
                  decisionInFlightIncidentId === falseAlarmTarget?.incident.incidentId
                }
              >
                <Text style={styles.tealBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.falseAlarmSubmitBtn,
                  Boolean(falseAlarmTarget) &&
                    decisionInFlightIncidentId === falseAlarmTarget?.incident.incidentId && {
                      opacity: 0.6,
                    },
                ]}
                onPress={handleSubmitFalseAlarm}
                disabled={
                  Boolean(falseAlarmTarget) &&
                  decisionInFlightIncidentId === falseAlarmTarget?.incident.incidentId
                }
              >
                {Boolean(falseAlarmTarget) &&
                decisionInFlightIncidentId === falseAlarmTarget?.incident.incidentId ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.falseAlarmSubmitBtnText}>Gửi báo nhầm</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={activeCall === null && falseAlarmTarget === null && completeTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!decisionInFlightIncidentId) setCompleteTarget(null);
        }}
      >
        <KeyboardAvoidingView
          style={styles.falseAlarmBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.falseAlarmSheet}>
            {(() => {
              const targetIsCameraOnly = completeTarget
                ? isCameraViewOnlyEmergency(completeTarget.alertItem, completeTarget.incident)
                : false;
              return (
                <>
                  <Text style={styles.falseAlarmModalTitle}>
                    Xác nhận kết thúc SOS
                  </Text>
                  <Text style={styles.falseAlarmModalSub}>
                    {targetIsCameraOnly
                      ? 'Nhập ghi chú xử lý (resolutionNote) để ghi nhận Đã giải quyết (/resolve) và Đóng hoàn tất (/close) sự cố từ camera AI.'
                      : 'Nhập ghi chú xử lý (resolutionNote) để ghi nhận Đã giải quyết (/resolve) và Đóng hoàn tất (/close) sự cố SOS.'}
                  </Text>
                </>
              );
            })()}

            <TextInput
              style={styles.falseAlarmInput}
              placeholder="Ví dụ: Đã tới hiện trường hỗ trợ bệnh nhân an toàn, kết thúc sự cố"
              placeholderTextColor="#94A3B8"
              value={completeNote}
              onChangeText={(txt) => {
                setCompleteNote(txt);
                if (completeNoteError) setCompleteNoteError(null);
              }}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              editable={
                !completeTarget ||
                decisionInFlightIncidentId !== completeTarget.incident.incidentId
              }
            />

            {completeNoteError ? (
              <Text style={styles.falseAlarmErrorText}>{completeNoteError}</Text>
            ) : null}

            <View style={styles.btnRow}>
              <TouchableOpacity
                style={[styles.tealBtn, { flex: 1 }]}
                onPress={() => setCompleteTarget(null)}
                disabled={
                  Boolean(completeTarget) &&
                  decisionInFlightIncidentId === completeTarget?.incident.incidentId
                }
              >
                <Text style={styles.tealBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.blueBtn,
                  { flex: 1.35, height: 46, borderRadius: 12 },
                  Boolean(completeTarget) &&
                    decisionInFlightIncidentId === completeTarget?.incident.incidentId && {
                      opacity: 0.6,
                    },
                ]}
                onPress={() => void handleSubmitCompleteSos()}
                disabled={
                  Boolean(completeTarget) &&
                  decisionInFlightIncidentId === completeTarget?.incident.incidentId
                }
              >
                {Boolean(completeTarget) &&
                decisionInFlightIncidentId === completeTarget?.incident.incidentId ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.blueBtnText}>Xác nhận kết thúc SOS</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollContent: {
    padding: Spacing.md,
    paddingBottom: 110,
  },
  pageHeader: {
    marginBottom: Spacing.md,
  },
  pageHeaderSub: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
  },
  activeAlertBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.dangerSurface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  alertDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.danger,
  },
  activeAlertText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.danger,
  },
  cardNormal: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.card,
  },
  cardAlertRed: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: Colors.danger,
    ...Shadows.card,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  cardIconBoxOrange: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: Colors.warningSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardIconBoxRed: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: Colors.dangerSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitleBox: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: -0.2,
  },
  fallSubBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.danger,
    marginTop: 2,
  },
  statusTagGray: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  metaRow: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    padding: 10,
    marginBottom: 10,
  },
  metaCol: {
    flex: 1,
  },
  metaLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.5,
  },
  metaVal: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  cardDesc: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 19,
    marginBottom: 12,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  blueBtn: {
    flex: 1.2,
    height: 48,
    backgroundColor: Colors.actionSurface,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    ...Shadows.button,
  },
  blueBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tealBtn: {
    flex: 0.85,
    height: 48,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  tealBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  outlineResolveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
  },
  outlineResolveBtnDone: {
    borderColor: '#86EFAC',
    backgroundColor: Colors.successSurface,
  },
  outlineResolveBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  statusTagRed: {
    backgroundColor: Colors.danger,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusTagBlue: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusTagGreen: {
    backgroundColor: '#166534',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sampleAlertBanner: {
    backgroundColor: Colors.dangerSurface,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  sampleAlertText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.danger,
  },
  emptyContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.card,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.successSurface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 18,
  },
  emptyRefreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  emptyRefreshText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  cameraCheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    backgroundColor: Colors.actionSurface,
    borderRadius: 14,
    paddingHorizontal: 12,
    ...Shadows.button,
  },
  cameraCheckBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sosEmergencyCallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    backgroundColor: Colors.danger,
    borderRadius: 16,
    paddingHorizontal: 14,
    ...Shadows.button,
  },
  sosEmergencyCallBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  sosAssignRow: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  sosAssignText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#334155',
  },
  sosDecisionBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  sosDecisionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#991B1B',
  },
  sosPermissionHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    lineHeight: 17,
  },
  confirmSosBtn: {
    flex: 1.25,
    height: 46,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    ...Shadows.button,
  },
  confirmSosBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  falseAlarmBtn: {
    flex: 0.9,
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  falseAlarmBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B91C1C',
  },
  sosConfirmedBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  sosConfirmedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sosConfirmedTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  sosConfirmedMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: '#047857',
  },
  viewRouteBtn: {
    height: 48,
    backgroundColor: '#0284C7',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.button,
  },
  viewRouteBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  sosTerminalBox: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  sosTerminalTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  sosTerminalNote: {
    fontSize: 12,
    color: '#475569',
  },
  sosNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sosNoticeText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: '#92400E',
    lineHeight: 16,
  },
  falseAlarmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  falseAlarmSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  falseAlarmModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  falseAlarmModalSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  falseAlarmInput: {
    minHeight: 88,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    color: Colors.textPrimary,
    backgroundColor: '#F8FAFC',
  },
  falseAlarmErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  falseAlarmSubmitBtn: {
    flex: 1.2,
    height: 46,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.button,
  },
  falseAlarmSubmitBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  deliveryCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  deliveryCountBadgeMuted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  deliveryCountDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#0284C7',
  },
  deliveryCountDotMuted: {
    backgroundColor: '#64748B',
  },
  deliveryCountText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
  },
  deliveryCountTextMuted: {
    color: '#475569',
  },
  deliveryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.card,
  },
  deliveryCardUnread: {
    borderColor: '#BAE6FD',
    borderWidth: 1.5,
  },
  deliveryIconBox: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliveryRouteSub: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0369A1',
    marginTop: 2,
  },
  deliveryStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  deliveryStatusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  deliveryPrimaryBtn: {
    flex: 1,
    height: 46,
    backgroundColor: Colors.actionSurface,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    ...Shadows.button,
  },
  deliveryPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  deliveryCompleteBtn: {
    flex: 1,
    height: 46,
    backgroundColor: '#059669',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    ...Shadows.button,
  },
  deliveryCompletedBtn: {
    flex: 1,
    height: 46,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  deliveryCompletedBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#047857',
  },
  deliveryEmptyCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  deliveryEmptyRefreshBtn: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  deliveryEmptyRefreshText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0369A1',
  },
});
