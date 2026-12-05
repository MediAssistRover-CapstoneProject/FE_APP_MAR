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
  RefreshControl,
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
  AlertCircle,
  Video,
  Navigation,
  Clock,
  MapPin,
  Package,
  PackageCheck,
  Truck,
  Bell,
  BatteryLow,
  ArrowRight,
  Lock,
  Calendar,
} from 'lucide-react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Colors, Spacing, BorderRadius, Shadows } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { SwipeableOverlaySheet } from '../../components/common/SwipeableOverlaySheet';
import { incidentApi } from '../../api/modules/incident.api';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { RestrictedIntrusionList } from '../../components/alerts/RestrictedIntrusionList';
import { useRestrictedIntrusions } from './useRestrictedIntrusions';
import { deliveryApi, type DeliveryResponse } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { mediaSessionApi, MediaSessionMode } from '../../api/modules/mediaSession.api';
import { getAlertPollingPlan } from '../../api/pollingPolicy';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import { IncidentResponse, AlertResponse, JobResponse } from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useDeliveryNotificationStore } from '../../store/useDeliveryNotificationStore';
import { useNotificationBellStore } from '../../store/useNotificationBellStore';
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
  loadLockedDeliveryNotificationKeys,
  saveCompletedDeliveryNotificationKeys,
  saveLockedDeliveryNotificationKeys,
} from './deliveryNotificationStorage';
import {
  filterOrganizedDeliveryFeed,
  isPastCalendarDay,
  organizeNormalStaffDeliveryFeed,
  type DeliveryFeedFilterTab,
  type OrganizedDeliveryNotificationItem,
} from './deliveryNotificationOrganizer';
import {
  buildDeliveryReadKey,
  buildSosUnifiedFacebookFeed,
  collectStaffBellCandidateIds,
  formatFacebookRelativeTime,
  isDeliveryItemUnread,
  partitionFacebookDeliveryFeed,
  type SosFacebookFeedEntry,
  type SosFeedFilterTab,
} from './facebookNotificationFeed';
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
  isBatteryAlert,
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

const MODAL_DISMISS_SETTLE_MS = Platform.OS === 'ios' ? 480 : 120;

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

function formatIncidentStatusVi(status?: string | null): string {
  switch (String(status || '').toUpperCase()) {
    case 'OPEN':
      return 'Chưa xử lý';
    case 'ACKNOWLEDGED':
      return 'Đã tiếp nhận';
    case 'IN_PROGRESS':
      return 'Đang xử lý';
    case 'RESOLVED':
      return 'Đã xử lý';
    case 'CLOSED':
      return 'Đã đóng';
    case 'FALSE_ALARM':
      return 'Đã báo nhầm';
    default:
      return 'Đã cập nhật';
  }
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
      return status ? 'Đang cập nhật trạng thái phân công' : null;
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
  const alertCardPositions = useRef<Record<string, number>>({});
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
  const storeMissingJobIds = useDeliveryNotificationStore((s) => s.missingJobIds);
  const storeMissingDeliveryRequestIds = useDeliveryNotificationStore(
    (s) => s.missingDeliveryRequestIds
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
  const [missingAlertJobIds, setMissingAlertJobIds] = useState<Record<string, true>>({});
  const [missingAlertDeliveryIds, setMissingAlertDeliveryIds] = useState<Record<string, true>>({});
  const [busyDeliveryAlertId, setBusyDeliveryAlertId] = useState<string | null>(null);
  const [isManualRefreshingDelivery, setIsManualRefreshingDelivery] = useState(false);
  const [deliveryFilterTab, setDeliveryFilterTab] = useState<DeliveryFeedFilterTab>('all');
  const [normalUnreadOnly, setNormalUnreadOnly] = useState(false);
  const [sosSubView, setSosSubView] = useState<'fb_feed' | 'emergency'>('fb_feed');
  const [sosFeedFilter, setSosFeedFilter] = useState<SosFeedFilterTab>('all');
  const pendingAlertScrollKey = useRef<string | null>(null);
  const [selectedDeliveryMonth, setSelectedDeliveryMonth] = useState<string>('ALL');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const deliveryScopeKey = buildDeliveryNotificationScopeKey(
    currentServerUrl,
    currentUser?.accountId
  );
  const bellReadKeys = useNotificationBellStore((s) => s.readKeys);
  const hydrateBellScope = useNotificationBellStore((s) => s.hydrateScope);
  const syncBellCandidates = useNotificationBellStore((s) => s.syncCandidates);
  const setBellTabFocused = useNotificationBellStore((s) => s.setBellTabFocused);
  const markBellKeysRead = useNotificationBellStore((s) => s.markKeysRead);
  const markAllBellKeysRead = useNotificationBellStore((s) => s.markAllRead);
  const [completedDeliveryKeys, setCompletedDeliveryKeys] = useState<string[]>([]);
  const completedDeliveryKeysRef = useRef<string[]>([]);
  const [lockedDeliveryKeys, setLockedDeliveryKeys] = useState<string[]>([]);
  const lockedDeliveryKeysRef = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    completedDeliveryKeysRef.current = [];
    setCompletedDeliveryKeys([]);
    lockedDeliveryKeysRef.current = [];
    setLockedDeliveryKeys([]);
    if (!deliveryScopeKey) return;
    void loadCompletedDeliveryNotificationKeys(deliveryScopeKey).then((keys) => {
      if (cancelled) return;
      completedDeliveryKeysRef.current = keys;
      setCompletedDeliveryKeys(keys);
    });
    void loadLockedDeliveryNotificationKeys(deliveryScopeKey).then((keys) => {
      if (cancelled) return;
      lockedDeliveryKeysRef.current = keys;
      setLockedDeliveryKeys(keys);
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

  const markDeliveryNotificationsLocked = useCallback(
    async (keysToAdd: string[]) => {
      const normalizedAdds = (keysToAdd || [])
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean);
      if (normalizedAdds.length === 0) return;
      const merged = Array.from(
        new Set([...(lockedDeliveryKeysRef.current || []), ...normalizedAdds])
      ).slice(-300);
      lockedDeliveryKeysRef.current = merged;
      setLockedDeliveryKeys(merged);
      if (deliveryScopeKey) {
        await saveLockedDeliveryNotificationKeys(deliveryScopeKey, merged);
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
    void hydrateBellScope(deliveryScopeKey);
  }, [deliveryScopeKey, hydrateBellScope]);

  useEffect(() => {
    setBellTabFocused(isFocused);
  }, [isFocused, setBellTabFocused]);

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
    // iOS cần đợi hết animation đóng Modal (slide ~350-450ms) rồi mới được present Modal kế tiếp.
    // Nếu present chồng lên Modal đang đóng, iOS bỏ qua lệnh present và để lại lớp phủ trong suốt chặn cảm ứng.
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      fn();
    }, MODAL_DISMISS_SETTLE_MS);
  }, []);

  // Watchdog chống kẹt khóa "đang xử lý": nếu 1 thao tác mở camera/cuộc gọi treo quá 30s thì tự nhả khóa
  // để các nút ở thẻ cảnh báo bấm lại được thay vì bị vô hiệu hóa vĩnh viễn.
  useEffect(() => {
    if (!inFlightAlertId) return;
    const timer = setTimeout(() => {
      if (inFlightAlertIdRef.current === inFlightAlertId) {
        inFlightAlertIdRef.current = null;
        setInFlightAlertIdState(null);
        setIsRetryingCamera(false);
      }
    }, 30_000);
    return () => clearTimeout(timer);
  }, [inFlightAlertId]);

  // Dọn sạch lớp phủ Modal native bị kẹt: khi toàn bộ modal SOS đã đóng ổn định, remount các Modal
  // (đổi key) để iOS hủy mọi ViewController phủ còn sót lại sau các lần chuyển modal liên tiếp.
  const [modalEpoch, setModalEpoch] = useState(0);
  const anyModalOpen =
    activeCall !== null ||
    falseAlarmTarget !== null ||
    completeTarget !== null ||
    showFallDetail ||
    showSOSCall ||
    showSOSStream;
  const wasAnyModalOpenRef = useRef(false);
  useEffect(() => {
    if (anyModalOpen) {
      wasAnyModalOpenRef.current = true;
      return;
    }
    if (!wasAnyModalOpenRef.current) return;
    const timer = setTimeout(() => {
      wasAnyModalOpenRef.current = false;
      setModalEpoch((n) => n + 1);
    }, MODAL_DISMISS_SETTLE_MS + 400);
    return () => clearTimeout(timer);
  }, [anyModalOpen]);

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
      if (a.status !== 'OPEN' || isBatteryAlert(a)) return false;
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
    if (isBatteryAlert(alertItem)) return;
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
          console.warn('Unable to load incident details for camera view.');
        }
      }

      if (currentIncident && isTerminalIncidentStatus(currentIncident.status)) {
        if (isRetry) setActiveCall(null);
        Alert.alert(
          'Sự cố đã kết thúc',
          `Sự cố ở trạng thái ${formatIncidentStatusVi(currentIncident.status).toLowerCase()}. Không cần mở camera xem lại.`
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
      if (verifiedKind !== 'AUTO_FALL' && verifiedKind !== 'AUTO_GESTURE_SOS') return;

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
        (typeof alertItem.dataJson?.robot_code === 'string' &&
        /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(alertItem.dataJson.robot_code)
          ? alertItem.dataJson.robot_code
          : null) ||
        (typeof alertItem.dataJson?.robot === 'string' &&
        /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(alertItem.dataJson.robot)
          ? alertItem.dataJson.robot
          : 'Robot');

      const isAdminActor = (currentUser?.role || '').toUpperCase().replace(/^ROLE_/, '') === 'ADMIN';
      const isAuthorizedForAlertAck =
        !currentIncident?.sosResponderAccountId ||
        isAdminActor ||
        currentIncident.sosResponderAccountId === currentUser?.accountId;

      // Chỉ acknowledge alert nếu đúng người được phân công; KHÔNG gọi incidentApi.acknowledgeIncident sớm
      // để tránh làm kẹt quyền khi POST /confirm trên BE (BE sẽ tự acknowledge cho đúng sosResponder)
      if (alertItem.status === 'OPEN' && isAuthorizedForAlertAck) {
        await alertApi.acknowledgeAlert(alertItem.alertId).catch((err) => {
          console.warn('Unable to acknowledge camera alert.');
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
      console.warn('Unable to open view-only robot camera.');
      const fallbackMsg = userMessage(err, 'Không thể mở camera robot.');
      const targetRobotId = getRobotIdFromAlert(alertItem) || '';
      if (targetRobotId) {
        setActiveCall({
          robotId: targetRobotId,
          robotName: 'Robot',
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
    if (isBatteryAlert(alertItem) || inFlightAlertIdRef.current) return;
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
          console.warn('Unable to load incident details for SOS call.');
        }
      }

      // Bảo vệ: Nếu phát hiện thực tế là cảnh báo AI té ngã hoặc SOS tự động (GESTURE_SOS), chuyển sang luồng MONITOR chỉ xem
      const kind = classifyEmergencyAlertKind(alertItem, currentIncident);
      if (kind === 'AUTO_FALL' || kind === 'AUTO_GESTURE_SOS') {
        setInFlightAlertId(null);
        await openViewOnlyCameraForAlert(alertItem);
        return;
      }
      if (kind !== 'BUTTON_SOS') return;

      // Kiểm tra trạng thái sự cố có hợp lệ để mở cuộc gọi không
      if (currentIncident) {
        const isTerminal =
          currentIncident.status === 'RESOLVED' ||
          currentIncident.status === 'CLOSED' ||
          currentIncident.status === 'FALSE_ALARM';
        if (isTerminal) {
          Alert.alert(
            'Sự cố đã kết thúc',
            `Sự cố ở trạng thái ${formatIncidentStatusVi(currentIncident.status).toLowerCase()}. Không thể mở cuộc gọi hỗ trợ.`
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
          console.warn('Unable to acknowledge alert before SOS call.');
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
            console.warn('Unable to accept existing media session.');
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
          console.warn('Unable to create media session.');
          Alert.alert(
            'Không thể mở phiên đàm thoại',
            userMessage(createErr, 'Robot chưa sẵn sàng nhận cuộc gọi hoặc thiếu quyền.')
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
        console.warn('Unable to obtain scoped LiveKit credentials.');
      }

      if (!livekitToken || !livekitUrl) {
        Alert.alert(
          'Đã tiếp nhận sự cố',
          'Sự cố đã được ghi nhận tiếp nhận thành công trên hệ thống. Tuy nhiên kênh đàm thoại LiveKit chưa thể kết nối (máy chủ chưa cấp vé). Bạn có thể bấm "Vào lại đàm thoại" để thử lại.'
        );
        return;
      }

      const robotDisplayName =
        (typeof alertItem.dataJson?.robot_code === 'string' &&
        /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(alertItem.dataJson.robot_code)
          ? alertItem.dataJson.robot_code
          : null) ||
        (typeof alertItem.dataJson?.robot === 'string' &&
        /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(alertItem.dataJson.robot)
          ? alertItem.dataJson.robot
          : 'Robot');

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
      console.warn('Unable to accept SOS call.');
      Alert.alert('Lỗi', userMessage(err, 'Không thể mở cuộc gọi và camera tới robot.'));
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
        console.warn('Unable to refresh live incidents.');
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
      const result = (page?.content || []).filter(a => !isRestrictedIntrusion(a));
      if (forAccountId && userAccountIdRef.current !== forAccountId) return [];
      liveAlertsRef.current = result;
      setLiveAlerts(result);
      return result;
    } catch (err) {
        console.warn('Unable to refresh live alerts.');
      return [];
    } finally {
      setIsLoadingAlerts(false);
    }
  }, []);

  const lastBatchProgressSyncAtRef = useRef(0);
  const lastNormalBgPollAtRef = useRef(0);
  const lastIdleMediaSessionPollAtRef = useRef(0);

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

      // Kiểm tra xem có đơn nào thực sự chưa có cache hoặc còn đang chạy trong ngày không để tránh quét DB liên tục
      let hasUncachedItem = false;
      let hasActiveTodayItem = false;
      for (const alert of deliveryAlerts) {
        const jId = extractJobIdFromAlert(alert);
        if (!jId || isMissingJob(jId)) continue;
        const cachedJob = currentJobs[jId.toLowerCase()];
        if (!cachedJob) {
          hasUncachedItem = true;
          break;
        }
        const st = String(cachedJob.status || '').trim().toUpperCase();
        const isTerminalJob =
          st === 'SUCCEEDED' ||
          st === 'CANCELLED' ||
          st === 'FAILED' ||
          st === 'RECOVERY_REQUIRED';
        if (!isTerminalJob && !isPastCalendarDay(alert.createdAt)) {
          hasActiveTodayItem = true;
        }
        const rId = (cachedJob.serviceRequestId || extractServiceRequestIdFromAlert(alert) || '').trim();
        if (rId && !isMissingDelivery(rId) && !currentDeliveries[rId.toLowerCase()]) {
          hasUncachedItem = true;
          break;
        }
      }

      if (!hasUncachedItem && !hasActiveTodayItem) {
        return;
      }

      const nowMs = Date.now();
      const shouldRunBatchQuery =
        hasUncachedItem || nowMs - lastBatchProgressSyncAtRef.current >= 15_000;
      if (shouldRunBatchQuery) {
        lastBatchProgressSyncAtRef.current = nowMs;
      }

      const [batchJobsPage, batchDeliveriesPage] = shouldRunBatchQuery
        ? await Promise.all([
            dispatchApi.getJobs({ page: 0, size: 100 }).catch(() => null),
            hasUuidTarget
              ? deliveryApi
                  .getDeliveryRequests({
                    receiverId: targetAccountId!.trim(),
                    page: 0,
                    size: 100,
                  })
                  .catch(() => null)
              : Promise.resolve(null),
          ])
        : [null, null];
      if (forAccountId && userAccountIdRef.current !== forAccountId) return;

      const nextJobs = { ...alertJobsByIdRef.current };
      let jobsChanged = false;
      if (batchJobsPage?.content && Array.isArray(batchJobsPage.content)) {
        for (const job of batchJobsPage.content) {
          if (!job?.jobId) continue;
          const key = job.jobId.toLowerCase();
          const existing = currentJobs[key];
          const hasIncomingSteps = Boolean(
            (job.steps && job.steps.length > 0) ||
              (job.tasks && job.tasks.some((t) => t.steps && t.steps.length > 0))
          );
          const mergedJob: JobResponse =
            existing && !hasIncomingSteps
              ? {
                  ...job,
                  steps: existing.steps,
                  tasks: existing.tasks,
                }
              : job;
          currentJobs[key] = mergedJob;
          if (
            !existing ||
            existing.status !== mergedJob.status ||
            existing.endedAt !== mergedJob.endedAt ||
            existing.selectedJobStepId !== mergedJob.selectedJobStepId ||
            existing.cancelRequestedAt !== mergedJob.cancelRequestedAt ||
            existing.stopRequestedAt !== mergedJob.stopRequestedAt ||
            existing.stopStatus !== mergedJob.stopStatus ||
            existing.failureReason !== mergedJob.failureReason ||
            existing.errorCode !== mergedJob.errorCode ||
            (!existing.steps?.length && Boolean(mergedJob.steps?.length))
          ) {
            nextJobs[key] = mergedJob;
            jobsChanged = true;
          }
        }
      }

      const nextDeliveries = { ...alertDeliveriesByRequestIdRef.current };
      let deliveriesChanged = false;
      const batchLoadedReqIds = new Set<string>();
      if (batchDeliveriesPage?.content && Array.isArray(batchDeliveriesPage.content)) {
        for (const deliv of batchDeliveriesPage.content) {
          const reqId = deliv?.request?.serviceRequestId;
          if (!reqId) continue;
          const key = reqId.toLowerCase();
          batchLoadedReqIds.add(key);
          const existingDeliv = currentDeliveries[key];
          currentDeliveries[key] = deliv;
          if (
            !existingDeliv ||
            existingDeliv.rowVersion !== deliv.rowVersion ||
            existingDeliv.request?.status !== deliv.request?.status ||
            existingDeliv.deliveredAt !== deliv.deliveredAt ||
            existingDeliv.deliveryPayloadConfirmedAt !== deliv.deliveryPayloadConfirmedAt ||
            existingDeliv.pickedUpAt !== deliv.pickedUpAt
          ) {
            nextDeliveries[key] = deliv;
            deliveriesChanged = true;
          }
        }
      }

      const alertCreatedAtByJobId = new Map<string, string>();
      for (const alert of deliveryAlerts) {
        const jId = extractJobIdFromAlert(alert);
        if (!jId || !alert.createdAt) continue;
        const jKey = jId.toLowerCase();
        const prevTs = alertCreatedAtByJobId.get(jKey);
        if (!prevTs || Date.parse(alert.createdAt) > Date.parse(prevTs)) {
          alertCreatedAtByJobId.set(jKey, alert.createdAt);
        }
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
        const key = id.toLowerCase();
        const existing = currentJobs[key];
        if (!existing) return true;
        const st = String(existing.status || '').trim().toUpperCase();
        if (
          st === 'SUCCEEDED' ||
          st === 'CANCELLED' ||
          st === 'FAILED' ||
          st === 'RECOVERY_REQUIRED'
        ) {
          return false;
        }
        const isToday = !isPastCalendarDay(alertCreatedAtByJobId.get(key));
        const hasSteps = Boolean(
          (existing.steps && existing.steps.length > 0) ||
            (existing.tasks && existing.tasks.some((t) => t.steps && t.steps.length > 0))
        );
        if (st === 'RUNNING' && !hasSteps) {
          return true;
        }
        return isToday;
      });

      if (jobIdsToFetch.length > 0) {
        const jobResults = await Promise.allSettled(
          jobIdsToFetch.map((id) => dispatchApi.getJobDetail(id))
        );
        if (forAccountId && userAccountIdRef.current !== forAccountId) return;
        let missingJobsChanged = false;
        jobResults.forEach((res, idx) => {
          const key = jobIdsToFetch[idx].toLowerCase();
          if (res.status === 'fulfilled' && res.value) {
            nextJobs[key] = res.value;
            currentJobs[key] = res.value;
            jobsChanged = true;
          } else if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
            if (!missingAlertJobIdsRef.current.has(key)) {
              missingAlertJobIdsRef.current.add(key);
              missingJobsChanged = true;
            }
          }
        });
        if (missingJobsChanged) {
          const nextMissing: Record<string, true> = {};
          missingAlertJobIdsRef.current.forEach((id) => {
            nextMissing[id] = true;
          });
          setMissingAlertJobIds(nextMissing);
        }
      }

      if (jobsChanged) {
        alertJobsByIdRef.current = nextJobs;
        setAlertJobsById(nextJobs);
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
        const key = reqId.toLowerCase();
        if (batchLoadedReqIds.has(key)) return false;
        const existingDeliv = currentDeliveries[key];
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
        let missingDelivsChanged = false;
        delivResults.forEach((res, idx) => {
          const key = reqIdsToFetch[idx].toLowerCase();
          if (res.status === 'fulfilled' && res.value) {
            nextDeliveries[key] = res.value;
            deliveriesChanged = true;
          } else if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
            if (!missingAlertDeliveryIdsRef.current.has(key)) {
              missingAlertDeliveryIdsRef.current.add(key);
              missingDelivsChanged = true;
            }
          }
        });
        if (missingDelivsChanged) {
          const nextMissing: Record<string, true> = {};
          missingAlertDeliveryIdsRef.current.forEach((id) => {
            nextMissing[id] = true;
          });
          setMissingAlertDeliveryIds(nextMissing);
        }
      }

      if (deliveriesChanged) {
        alertDeliveriesByRequestIdRef.current = nextDeliveries;
        setAlertDeliveriesByRequestId(nextDeliveries);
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
    setMissingAlertJobIds({});
    setMissingAlertDeliveryIds({});
    setDeliveryFilterTab('all');
    setNormalUnreadOnly(false);
    setSosSubView('fb_feed');
    setSosFeedFilter('all');
    pendingAlertScrollKey.current = null;
    alertCardPositions.current = {};
    setSelectedDeliveryMonth('ALL');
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
          const matchedAlert = liveAlertsRef.current.find(
            (a) => a.incidentId === s.incidentId && !isBatteryAlert(a)
          );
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
  const { alerts: intrusions, error: intrusionError, refresh: refreshIntrusions, update: updateIntrusion } =
    useRestrictedIntrusions(deliveryScopeKey, alertPollingPlan.intervalMs);

  const pollAll = useCallback(async () => {
    if (alertPollingPlan.mode === 'PAUSED' || appStateRef.current !== 'active') return;
    if (isPollingRef.current) return;
    const accountAtStart = userAccountIdRef.current;

    if (!isSosDuty) {
      if (alertPollingPlan.mode === 'BACKGROUND_WATCHDOG') {
        const now = Date.now();
        if (now - lastNormalBgPollAtRef.current < 18_000) {
          return;
        }
        lastNormalBgPollAtRef.current = now;
      }
      isPollingRef.current = true;
      try {
        if (alertPollingPlan.mode === 'FOCUSED_LIST') {
          const [freshAlerts] = await Promise.all([
            fetchAlerts(accountAtStart, 100),
            syncDeliveryNotifications().catch(() => []),
          ]);
          if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
          await syncDeliveryProgressDetails(freshAlerts, accountAtStart);
        } else {
          // DeliveryNotificationMonitor đã đồng bộ DELIVERY_CREATED toàn app; ở nền chỉ lấy nhẹ OPEN cho chuông đỏ
          const openPage = await alertApi.getAlerts({
            status: 'OPEN',
            page: 0,
            size: alertPollingPlan.pageSize,
          });
          if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
          const openAlerts = (openPage?.content || []).filter(a => !isRestrictedIntrusion(a));
          const prevIds = new Set(liveAlertsRef.current.map((a) => a.alertId));
          const mergedAlerts = mergeBackgroundOpenAlerts(liveAlertsRef.current, openAlerts, 60);
          liveAlertsRef.current = mergedAlerts;
          setLiveAlerts(mergedAlerts);
          const hasBrandNewDeliveryAlert = openAlerts.some(
            (a) => isDeliveryNotificationAlert(a) && !prevIds.has(a.alertId)
          );
          if (hasBrandNewDeliveryAlert) {
            await syncDeliveryProgressDetails(mergedAlerts, accountAtStart);
          }
        }
        setNowMs(Date.now());
      } catch (err) {
        console.warn('Delivery notification refresh failed.');
      } finally {
        isPollingRef.current = false;
      }
      return;
    }

    isPollingRef.current = true;
    try {
      if (alertPollingPlan.mode === 'FOCUSED_LIST') {
        const [, freshAlerts] = await Promise.all([
          fetchIncidents(accountAtStart, alertPollingPlan.pageSize),
          fetchAlerts(accountAtStart, Math.max(alertPollingPlan.pageSize, 60)),
          syncDeliveryNotifications().catch(() => []),
        ]);
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        await Promise.all([
          fetchMediaSessions(accountAtStart),
          (freshAlerts || liveAlertsRef.current).some(isDeliveryNotificationAlert)
            ? syncDeliveryProgressDetails(freshAlerts || liveAlertsRef.current, accountAtStart)
            : Promise.resolve(),
        ]);
      } else {
        // Watchdog nhẹ khi đang ở tab khác (ví dụ tab Bản đồ): chỉ ưu tiên phát hiện SOS / té ngã tức thì, không quét lại batch đơn giao hàng
        const openPage = await alertApi.getAlerts({
          status: 'OPEN',
          page: 0,
          size: alertPollingPlan.pageSize,
        });
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        const openAlerts = (openPage?.content || []).filter(a => !isRestrictedIntrusion(a));
        const mergedAlerts = mergeBackgroundOpenAlerts(liveAlertsRef.current, openAlerts, 60);
        liveAlertsRef.current = mergedAlerts;
        setLiveAlerts(mergedAlerts);

        // Chỉ lấy thêm incidents khi thực sự có alert OPEN chưa có incident trong cache
        const hasMissingIncident = openAlerts.some(
          (a) =>
            a.incidentId && !isBatteryAlert(a) &&
            !liveIncidentsRef.current.some((inc) => inc.incidentId === a.incidentId)
        );
        if (hasMissingIncident) {
          await fetchIncidents(accountAtStart, 20);
        }
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;

        const hasActiveEmergencyOpen = openAlerts.some(
          (a) => !isDeliveryNotificationAlert(a) && !isBatteryAlert(a)
        );
        const now = Date.now();
        if (hasActiveEmergencyOpen || now - lastIdleMediaSessionPollAtRef.current >= 18_000) {
          lastIdleMediaSessionPollAtRef.current = now;
          await fetchMediaSessions(accountAtStart);
        }
      }
    } catch (err) {
        console.warn('Alert refresh failed.');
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
    void pollAll();
    const timer = setInterval(() => {
      void pollAll();
    }, alertPollingPlan.intervalMs);
    return () => clearInterval(timer);
  }, [isSosDuty, isFocused, alertPollingPlan.mode, alertPollingPlan.intervalMs, pollAll]);

  useEffect(() => {
    if (isSosDuty || !isFocused || appState !== 'active') return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, [isSosDuty, isFocused, appState]);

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
      if (alertItem.incidentId && !isBatteryAlert(alertItem)) {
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
      if (!isBatteryAlert(alertItem)) await fetchIncidents();
    } catch (err: any) {
      console.warn('Unable to resolve alert.');
          Alert.alert('Lỗi', userMessage(err, 'Không thể cập nhật trạng thái cảnh báo.'));
    } finally {
      setResolvingAlertId(null);
    }
  };

  const handleAcknowledgeAlert = async (alertItem: AlertResponse) => {
    if (inFlightAlertIdRef.current) return;
    setInFlightAlertId(alertItem.alertId);
    try {
      await alertApi.acknowledgeAlert(alertItem.alertId);
      if (alertItem.incidentId && !isBatteryAlert(alertItem)) {
        await incidentApi.acknowledgeIncident(alertItem.incidentId).catch(() => null);
      }
      await fetchAlerts();
      if (!isBatteryAlert(alertItem)) await fetchIncidents();
    } catch (err: any) {
      console.warn('Unable to acknowledge alert.');
      Alert.alert('Lỗi', userMessage(err, 'Không thể tiếp nhận cảnh báo.'));
    } finally {
      setInFlightAlertId(null);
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
          const targetY = alertCardPositions.current[`incident:${outcome.record.incidentId}`];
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
            userMessage(
              res.error,
              'Cần mở "Xem camera robot" và bấm "Xác nhận sự cố" ngay khi camera đang hiển thị hình ảnh.'
            )
          );
        }
      } else {
        await Promise.all([fetchIncidents(), fetchAlerts()]);
        Alert.alert(
          'Không thể xác nhận sự cố',
          userMessage(res.error, 'Đã làm mới trạng thái sự cố từ máy chủ. Vui lòng thử lại.')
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
        userMessage(res.error, 'Không thể gửi báo nhầm. Đã làm mới trạng thái sự cố từ máy chủ.')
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
        const msg = userMessage(
          res.error,
          'Chưa thể đóng sự cố trên máy chủ. Dữ liệu đã được làm mới, vui lòng thử lại.'
        );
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
        userMessage(res.error, 'Sự cố này đã đóng trên máy chủ.')
      );
      return;
    }

    if (res.outcomeKind === 'RESOLVED_CLOSE_FAILED' || res.outcomeKind === 'RESOLVED_ONLY') {
      setCompleteTarget(null);
      setCompleteNote('');
      const msg = userMessage(
        res.error,
        'Đã ghi nhận sự cố đã giải quyết, nhưng chưa đóng hoàn tất. Vui lòng thử lại bước đóng.'
      );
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
      Alert.alert('Sự cố đã báo nhầm', userMessage(res.error, 'Sự cố đã được cập nhật.'));
      return;
    }

    setCompleteNoteError(
      userMessage(res.error, 'Không thể xác nhận kết thúc SOS. Trạng thái đã được làm mới.')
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
      if (alertItem.incidentId && !isBatteryAlert(alertItem)) {
        await incidentApi.closeIncident(alertItem.incidentId).catch(() => null);
      }
      await alertApi.closeAlert(alertItem.alertId);
      Alert.alert('Thành công', 'Đã đóng hoàn tất cảnh báo.');
      await fetchAlerts();
      if (!isBatteryAlert(alertItem)) await fetchIncidents();
    } catch (err: any) {
      console.warn('Unable to close alert.');
          Alert.alert('Lỗi', userMessage(err, 'Không thể đóng cảnh báo.'));
    }
  };

  // Khử trùng alert cùng incidentId (nếu BE cập nhật/gửi lại) và loại bỏ thông báo giao hàng khỏi danh sách khẩn cấp SOS
  const displayAlerts = React.useMemo(() => {
    const seenIncidentIds = new Set<string>();
    const result: AlertResponse[] = [];
    for (const a of liveAlerts) {
      if (isDeliveryNotificationAlert(a)) continue;
      if (a.incidentId && !isBatteryAlert(a)) {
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
    if (isBatteryAlert(alertItem)) return 'Cảnh báo pin robot';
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
    if (data.map_name) return userMessage(data.map_name, 'Khu vực bệnh viện');
    if (data.location) return userMessage(data.location, 'Khu vực bệnh viện');
    if (data.room) return userMessage(data.room, 'Khu vực bệnh viện');
    if (alertItem.zoneId) return 'Khu vực bệnh viện';
    return 'Vị trí Robot';
  };

  const getAlertRobot = (alertItem?: AlertResponse | null) => {
    if (!alertItem) return 'Chưa xác định';
    const data = alertItem.dataJson || {};
    return (
      (typeof data.robot_code === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(data.robot_code)
        ? data.robot_code
        : null) ||
      (typeof data.robot === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(data.robot)
        ? data.robot
        : null) ||
      'Robot'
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

  const mergedMissingJobIds = React.useMemo(
    () => ({
      ...(storeMissingJobIds || {}),
      ...missingAlertJobIds,
    }),
    [storeMissingJobIds, missingAlertJobIds]
  );

  const mergedMissingDeliveryIds = React.useMemo(
    () => ({
      ...(storeMissingDeliveryRequestIds || {}),
      ...missingAlertDeliveryIds,
    }),
    [storeMissingDeliveryRequestIds, missingAlertDeliveryIds]
  );

  const organizedDeliveryFeed = React.useMemo(
    () =>
      organizeNormalStaffDeliveryFeed({
        feed: deliveryFeed,
        jobsById: mergedDeliveryJobsById,
        deliveriesByRequestId: mergedDeliveriesByRequestId,
        missingJobIds: mergedMissingJobIds,
        missingDeliveryRequestIds: mergedMissingDeliveryIds,
        lockedKeys: lockedDeliveryKeys,
        nowMs,
      }),
    [
      deliveryFeed,
      mergedDeliveryJobsById,
      mergedDeliveriesByRequestId,
      mergedMissingJobIds,
      mergedMissingDeliveryIds,
      lockedDeliveryKeys,
      nowMs,
    ]
  );

  useEffect(() => {
    if (
      selectedDeliveryMonth !== 'ALL' &&
      !organizedDeliveryFeed.availableMonths.some(
        (m) => m.monthKey === selectedDeliveryMonth
      )
    ) {
      setSelectedDeliveryMonth('ALL');
    }
  }, [organizedDeliveryFeed.availableMonths, selectedDeliveryMonth]);

  const filteredDeliveryMonthGroups = React.useMemo(
    () =>
      filterOrganizedDeliveryFeed(organizedDeliveryFeed, {
        filterTab: deliveryFilterTab,
        selectedMonthKey: selectedDeliveryMonth,
      }),
    [organizedDeliveryFeed, deliveryFilterTab, selectedDeliveryMonth]
  );

  const fbDeliveryFeed = React.useMemo(
    () =>
      partitionFacebookDeliveryFeed({
        monthGroups: filteredDeliveryMonthGroups,
        readKeys: bellReadKeys,
      }),
    [filteredDeliveryMonthGroups, bellReadKeys]
  );

  const sosUnifiedFeed = React.useMemo(
    () =>
      buildSosUnifiedFacebookFeed({
        emergencyAlerts: displayAlerts,
        incidents: liveIncidents,
        deliveryItems: organizedDeliveryFeed.items,
        readKeys: bellReadKeys,
        filter: sosFeedFilter,
        nowMs,
      }),
    [displayAlerts, liveIncidents, organizedDeliveryFeed.items, bellReadKeys, sosFeedFilter, nowMs]
  );

  const intrusionKeys = React.useMemo(() => intrusions.map(a => 'zone:' + a.alertId), [intrusions]);
  const unreadZoneIds = React.useMemo(() => new Set(
    intrusions.filter(a => !bellReadKeys.includes('zone:' + a.alertId)).map(a => a.alertId)
  ), [intrusions, bellReadKeys]);
  const bellCandidateIds = React.useMemo(
    () =>
      collectStaffBellCandidateIds({
        isSosDuty,
        organizedDeliveryItems: organizedDeliveryFeed.items,
        emergencyAlerts: displayAlerts,
      }).concat(intrusionKeys),
    [isSosDuty, organizedDeliveryFeed.items, displayAlerts, intrusionKeys]
  );

  useEffect(() => {
    syncBellCandidates(bellCandidateIds);
  }, [bellCandidateIds, syncBellCandidates]);

  useEffect(() => {
    if (!isSosDuty || sosSubView !== 'emergency') return;
    const key = pendingAlertScrollKey.current;
    if (!key) return;
    const timer = setTimeout(() => {
      const y = alertCardPositions.current[key];
      if (typeof y === 'number') {
        scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
      }
      pendingAlertScrollKey.current = null;
    }, 120);
    return () => clearTimeout(timer);
  }, [isSosDuty, sosSubView]);

  const unreadDeliveryCount = organizedDeliveryFeed.counts.unread;

  const refreshNormalDeliveryFeed = useCallback(async () => {
    setIsManualRefreshingDelivery(true);
    const acct = userAccountIdRef.current;
    try {
      setNowMs(Date.now());
      const [freshAlerts] = await Promise.all([
        fetchAlerts(acct, 100),
        refreshIntrusions(),
        syncDeliveryNotifications().catch(() => []),
        useStaffProfileStore.getState().ensureLoaded(true),
        useSosDutyStore.getState().ensureRoomsLoaded(true),
      ]);
      if (acct && userAccountIdRef.current !== acct) return;
      await syncDeliveryProgressDetails(freshAlerts, acct);
    } finally {
      setIsManualRefreshingDelivery(false);
    }
  }, [fetchAlerts, refreshIntrusions, syncDeliveryNotifications, syncDeliveryProgressDetails]);

  const handleCompleteDeliveryOrderFromNotification = useCallback(
    async (item: OrganizedDeliveryNotificationItem) => {
      if (!item.alertId || busyDeliveryAlertId || item.isLocked) return;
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
          const freshAlerts = await fetchAlerts(acct, 100);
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

        const keysSet = new Set<string>([
          `alert:${item.alertId.toLowerCase()}`,
          ...item.siblingAlertIds.map((id) => `alert:${id.toLowerCase()}`),
        ]);
        if (item.jobId && (!latestJob || latestJob.status === 'SUCCEEDED')) {
          keysSet.add(`job:${item.jobId.toLowerCase()}`);
        }

        const siblingResolvableIds = new Set<string>();
        for (const sibAlert of item.siblingAlerts || []) {
          if (
            sibAlert.alertId !== item.alertId &&
            resolveDeliveryAlertServerAction(sibAlert) === 'RESOLVE'
          ) {
            siblingResolvableIds.add(sibAlert.alertId);
          }
        }

        if (item.jobId && latestJob?.status === 'SUCCEEDED') {
          const siblingItems = deliveryFeed.filter(
            (other) =>
              other.alertId !== item.alertId &&
              other.jobId?.toLowerCase() === item.jobId?.toLowerCase()
          );
          for (const sibling of siblingItems) {
            keysSet.add(`alert:${sibling.alertId.toLowerCase()}`);
            if (resolveDeliveryAlertServerAction(sibling.alert) === 'RESOLVE') {
              siblingResolvableIds.add(sibling.alertId);
            }
          }
        }

        if (siblingResolvableIds.size > 0) {
          await Promise.allSettled(
            Array.from(siblingResolvableIds).map((id) => alertApi.resolveAlert(id))
          );
        }

        await markDeliveryNotificationsCompleted(Array.from(keysSet));
        markBellKeysRead(Array.from(keysSet));

        const freshAlerts = await fetchAlerts(acct, 100);
        await Promise.all([
          syncDeliveryNotifications().catch(() => []),
          syncDeliveryProgressDetails(freshAlerts, acct),
        ]);
      } catch (err: any) {
        Alert.alert(
          'Không thể hoàn thành đơn nhận hàng',
          userMessage(err, 'Chưa thể cập nhật hoàn tất đơn nhận hàng. Vui lòng thử lại.')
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
    (item: OrganizedDeliveryNotificationItem) => {
      if (item.isLocked) {
        Alert.alert(
          'Đơn hàng đã khóa',
          item.lockReason || 'Đơn giao nhận này đã qua ngày hoặc lỗi kiểm thử nên đã tự động khóa.'
        );
        return;
      }
      const keysToMarkRead = [
        buildDeliveryReadKey(item.alertId),
        ...item.siblingAlertIds.map((id) => buildDeliveryReadKey(id)),
      ].filter(Boolean);
      if (keysToMarkRead.length > 0) {
        markBellKeysRead(keysToMarkRead);
      }
      if (item.canAcknowledge && item.alertId) {
        void alertApi
          .acknowledgeAlert(item.alertId)
          .then(() => fetchAlerts(userAccountIdRef.current, 100))
          .catch(() => null);
      }
      const matchedJobId =
        item.jobId ||
        (item.serviceRequestId
          ? Object.values(mergedDeliveryJobsById).find(
              (j) =>
                j?.serviceRequestId &&
                j.serviceRequestId.toLowerCase() === item.serviceRequestId!.toLowerCase()
            )?.jobId
          : undefined);
      navigation.navigate(
        'Explore',
        matchedJobId
          ? {
              focusJobId: matchedJobId,
              focusJobNonce: Date.now(),
            }
          : undefined
      );
    },
    [fetchAlerts, markBellKeysRead, mergedDeliveryJobsById, navigation]
  );

  const handlePressSosFeedEntry = useCallback(
    (entry: SosFacebookFeedEntry) => {
      if (entry.id) {
        markBellKeysRead([entry.id]);
      }
      if (entry.kind === 'DELIVERY' && entry.deliveryItem) {
        handleOpenDeliveryOrderFromNotification(entry.deliveryItem);
        return;
      }
      pendingAlertScrollKey.current = entry.incidentId
        ? `incident:${entry.incidentId}`
        : `alert:${entry.alertId}`;
      if (entry.incidentId) {
        setRecentFocusedIncidentId(entry.incidentId);
      }
      setSosSubView('emergency');
    },
    [markBellKeysRead, handleOpenDeliveryOrderFromNotification]
  );

  const handleLockStaleDeliveryNotification = useCallback(
    (item: OrganizedDeliveryNotificationItem) => {
      const displayName = item.itemName || item.title;
      Alert.alert(
        'Khóa lệnh nhận hàng treo',
        `Bạn có chắc muốn khóa lệnh "${displayName}"? Lệnh bị treo do kiểm thử sẽ được khóa và không cho phép nhận hàng nữa.`,
        [
          { text: 'Hủy', style: 'cancel' },
          {
            text: 'Khóa lệnh này',
            onPress: () => {
              const keysToLock = [
                ...item.siblingAlertIds.map((id) => `alert:${id.toLowerCase()}`),
                ...(item.jobId ? [`job:${item.jobId.toLowerCase()}`] : []),
              ];
              void markDeliveryNotificationsLocked(keysToLock);
            },
          },
        ]
      );
    },
    [markDeliveryNotificationsLocked]
  );

  const getDeliveryTonePalette = (tone: DeliveryAlertTone) => {
    switch (tone) {
      case 'emerald':
        return {
          iconBg: '#ECFDF5',
          iconColor: '#059669',
          badgeBg: '#ECFDF5',
          badgeText: '#047857',
          accentColor: '#059669',
        };
      case 'teal':
        return {
          iconBg: '#CCFBF1',
          iconColor: '#0D9488',
          badgeBg: '#F0FDFA',
          badgeText: '#0F766E',
          accentColor: '#0D9488',
        };
      case 'sky':
        return {
          iconBg: '#E0F2FE',
          iconColor: '#0284C7',
          badgeBg: '#E0F2FE',
          badgeText: '#0369A1',
          accentColor: '#0284C7',
        };
      default:
        return {
          iconBg: '#F1F5F9',
          iconColor: '#64748B',
          badgeBg: '#F1F5F9',
          badgeText: '#475569',
          accentColor: '#94A3B8',
        };
    }
  };

  const renderFacebookDeliveryRow = (
    item: OrganizedDeliveryNotificationItem,
    isFbUnread: boolean,
    options?: { compactOnLocked?: boolean }
  ) => {
    const palette = getDeliveryTonePalette(item.badgeTone);
    const isBusyThis = busyDeliveryAlertId === item.alertId;
    const linkedJob = item.jobId ? mergedDeliveryJobsById[item.jobId.toLowerCase()] : undefined;
    const runningStep = selectedRunningStep(linkedJob || null);
    const runningStepCode = String(runningStep?.stepCodeSnapshot || '').trim().toUpperCase();
    const hasPendingClosingStep = Boolean(
      linkedJob?.status === 'RUNNING' &&
        deliveryPhase(runningStep) === 'receiver' &&
        (runningStepCode === 'CLOSE_RECEIVER' ||
          runningStepCode === 'LOCK_RECEIVER' ||
          runningStepCode === 'VERIFY_RECEIVER')
    );
    const isOrderFullyDone = item.isReceived && item.isCompleted && !hasPendingClosingStep;
    const displayTitle = item.itemName || item.title;
    const relativeTime = formatFacebookRelativeTime(item.createdAt, nowMs);
    const cornerBg = item.isLocked
      ? '#64748B'
      : item.iconKind === 'arrived' || isOrderFullyDone
      ? '#059669'
      : item.iconKind === 'approaching'
      ? '#0D9488'
      : '#0866FF';

    return (
      <TouchableOpacity
        key={item.id}
        style={[
          styles.fbNotifRow,
          isFbUnread && !item.isLocked && styles.fbNotifRowUnread,
          item.isLocked && styles.fbNotifRowLocked,
        ]}
        onPress={() => handleOpenDeliveryOrderFromNotification(item)}
        activeOpacity={0.82}
        accessibilityRole="button"
      >
        <View style={styles.fbAvatarWrap}>
          <View style={[styles.fbAvatarCircle, { backgroundColor: palette.iconBg }]}>
            {item.isLocked ? (
              <Lock size={22} color={palette.iconColor} />
            ) : item.iconKind === 'arrived' || isOrderFullyDone ? (
              <PackageCheck size={23} color={palette.iconColor} />
            ) : item.iconKind === 'approaching' ? (
              <Truck size={23} color={palette.iconColor} />
            ) : item.iconKind === 'created' ? (
              <Package size={23} color={palette.iconColor} />
            ) : (
              <Bell size={23} color={palette.iconColor} />
            )}
          </View>
          <View style={[styles.fbCornerBadge, { backgroundColor: cornerBg }]}>
            {item.isLocked ? (
              <Lock size={11} color="#FFFFFF" />
            ) : item.iconKind === 'arrived' || isOrderFullyDone ? (
              <PackageCheck size={11} color="#FFFFFF" />
            ) : item.iconKind === 'approaching' ? (
              <Truck size={11} color="#FFFFFF" />
            ) : (
              <Package size={11} color="#FFFFFF" />
            )}
          </View>
        </View>

        <View style={styles.fbRowContent}>
          <Text
            style={[styles.fbMessageText, item.isLocked && styles.fbMessageTextLocked]}
            numberOfLines={3}
          >
            <Text style={styles.fbBoldSpan}>{displayTitle}</Text>
            {' · '}
            {item.typeLabel}
            {item.routeSummary ? ` (${item.routeSummary})` : ''}
            {item.isLocked
              ? ` — ${userMessage(item.lockReason || item.message, 'Đơn giao nhận này cần được kiểm tra.')}`
              : ` — ${userMessage(item.message, 'Bạn có cập nhật mới về đơn giao nhận.')}`}
          </Text>

          <View style={styles.fbMetaLine}>
            <Text
              style={[
                styles.fbTimeText,
                isFbUnread && !item.isLocked && styles.fbTimeTextUnread,
              ]}
            >
              {relativeTime}
            </Text>
            <View style={[styles.fbInlineStatusPill, { backgroundColor: palette.badgeBg }]}>
              <Text style={[styles.fbInlineStatusText, { color: palette.badgeText }]}>
                {item.badgeLabel}
              </Text>
            </View>
            {item.itemQuantityLabel ? (
              <Text style={styles.fbQtyInline}>· {item.itemQuantityLabel}</Text>
            ) : null}
          </View>

          {item.isStaleToday && !item.isLocked && (
            <View style={styles.fbStaleStrip}>
              <Clock size={12} color="#92400E" />
              <Text style={styles.fbStaleStripText}>Đơn chờ lâu (có thể treo khi test)</Text>
            </View>
          )}

          {item.isLocked ? (
            !options?.compactOnLocked ? (
              <View style={styles.fbActionRow}>
                <View style={styles.fbLockedChip}>
                  <Lock size={12} color="#64748B" />
                  <Text style={styles.fbLockedChipText}>
                    {item.lockedActionLabel || 'Đã khóa nhận hàng'}
                  </Text>
                </View>
              </View>
            ) : null
          ) : item.isReceived ? (
            <View style={styles.fbActionRow}>
              <TouchableOpacity
                style={[
                  isOrderFullyDone ? styles.fbDoneBtn : styles.fbCompleteBtn,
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
                      size={14}
                      color={isOrderFullyDone ? '#047857' : '#FFFFFF'}
                    />
                    <Text
                      style={
                        isOrderFullyDone ? styles.fbDoneBtnText : styles.fbPrimaryBtnText
                      }
                    >
                      {isOrderFullyDone ? 'Đã hoàn thành đơn nhận hàng' : item.primaryActionLabel}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.fbActionRow}>
              <TouchableOpacity
                style={[styles.fbPrimaryBtn, isBusyThis && { opacity: 0.65 }]}
                onPress={() => handleOpenDeliveryOrderFromNotification(item)}
                disabled={isBusyThis}
                activeOpacity={0.85}
              >
                <Text style={styles.fbPrimaryBtnText}>{item.primaryActionLabel}</Text>
                <ArrowRight size={14} color="#FFFFFF" />
              </TouchableOpacity>
              {item.isStaleToday && (
                <TouchableOpacity
                  style={styles.fbLockStaleBtn}
                  onPress={() => handleLockStaleDeliveryNotification(item)}
                  disabled={isBusyThis}
                  activeOpacity={0.8}
                >
                  <Lock size={13} color="#475569" />
                  <Text style={styles.fbLockStaleBtnText}>Khóa treo</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {isFbUnread && !item.isLocked && <View style={styles.fbUnreadDot} />}
      </TouchableOpacity>
    );
  };

  const intrusionSection = isFocused && appState === 'active' ? (
    <RestrictedIntrusionList key={deliveryScopeKey} alerts={intrusions} error={intrusionError}
      onRefresh={refreshIntrusions} onUpdate={updateIntrusion}
      onRead={id => markBellKeysRead(['zone:' + id])}
      unreadIds={isSosDuty && sosFeedFilter === 'unread' ? unreadZoneIds : undefined} />
  ) : null;

  if (!isSosDuty) {
    return (
      <View style={styles.fbContainer}>
        <StaffHeader />

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.fbScrollContent, { paddingBottom: 120 }]}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshingDelivery}
              onRefresh={() => {
                void refreshNormalDeliveryFeed();
              }}
              tintColor="#0866FF"
              colors={['#0866FF']}
            />
          }
        >
          {intrusionSection}
          <View style={styles.fbHeaderCard}>
            <View style={styles.fbHeaderTop}>
              <View style={styles.flexOne}>
                <Text style={styles.fbHeaderEyebrow}>GIAO NHẬN ROBOT · STAFF</Text>
                <Text style={styles.fbHeaderTitle} numberOfLines={1} adjustsFontSizeToFit>
                  Thông báo nhận hàng
                </Text>
              </View>
              <View style={styles.fbHeaderActions}>
                {fbDeliveryFeed.unreadCount > 0 && (
                  <TouchableOpacity
                    style={styles.fbMarkAllReadBtn}
                    onPress={() => {
                      const keys = fbDeliveryFeed.newItems
                        .map((i) => buildDeliveryReadKey(i.alertId))
                        .filter(Boolean);
                      if (keys.length > 0) markAllBellKeysRead(keys);
                    }}
                    activeOpacity={0.8}
                  >
                    <Check size={14} color="#0866FF" />
                    <Text style={styles.fbMarkAllReadText}>Đọc tất cả</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.fbCircleIconBtn}
                  onPress={() => {
                    void refreshNormalDeliveryFeed();
                  }}
                  disabled={isLoadingAlerts || isManualRefreshingDelivery}
                  activeOpacity={0.75}
                >
                  {isLoadingAlerts || isManualRefreshingDelivery ? (
                    <ActivityIndicator size="small" color="#0866FF" />
                  ) : (
                    <RefreshCw size={17} color="#1C1E21" />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.fbSummaryStrip}>
              <View style={styles.fbSummaryChipBlue}>
                <Text style={styles.fbSummaryChipBlueText}>
                  {fbDeliveryFeed.unreadCount > 0
                    ? `${fbDeliveryFeed.unreadCount} mới`
                    : 'Đã xem hết'}
                </Text>
              </View>
              <Text style={styles.fbSummaryMeta}>
                Cần nhận: {organizedDeliveryFeed.counts.actionable} · Hoàn thành:{' '}
                {organizedDeliveryFeed.counts.completed} · Đã khóa:{' '}
                {organizedDeliveryFeed.counts.locked}
              </Text>
            </View>
          </View>

          <View style={styles.deliveryFilterSection}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.deliveryFilterRow}
            >
              <TouchableOpacity
                style={[
                  styles.fbFilterPill,
                  !normalUnreadOnly && deliveryFilterTab === 'all' && styles.fbFilterPillActive,
                ]}
                onPress={() => {
                  setNormalUnreadOnly(false);
                  setDeliveryFilterTab('all');
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.fbFilterPillText,
                    !normalUnreadOnly &&
                      deliveryFilterTab === 'all' &&
                      styles.fbFilterPillTextActive,
                  ]}
                >
                  Tất cả ({organizedDeliveryFeed.counts.total})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.fbFilterPill, normalUnreadOnly && styles.fbFilterPillActive]}
                onPress={() => {
                  setDeliveryFilterTab('all');
                  setNormalUnreadOnly(true);
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.fbFilterPillText,
                    normalUnreadOnly && styles.fbFilterPillTextActive,
                  ]}
                >
                  Chưa đọc ({fbDeliveryFeed.unreadCount})
                </Text>
              </TouchableOpacity>

              {(
                [
                  {
                    id: 'actionable',
                    label: 'Cần nhận',
                    count: organizedDeliveryFeed.counts.actionable,
                  },
                  {
                    id: 'completed',
                    label: 'Hoàn thành',
                    count: organizedDeliveryFeed.counts.completed,
                  },
                  {
                    id: 'locked',
                    label: 'Đã khóa',
                    count: organizedDeliveryFeed.counts.locked,
                  },
                ] as const
              ).map((tab) => {
                const active = !normalUnreadOnly && deliveryFilterTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.fbFilterPill, active && styles.fbFilterPillActive]}
                    onPress={() => {
                      setNormalUnreadOnly(false);
                      setDeliveryFilterTab(tab.id);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[styles.fbFilterPillText, active && styles.fbFilterPillTextActive]}
                    >
                      {tab.label} ({tab.count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {organizedDeliveryFeed.availableMonths.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.deliveryMonthFilterRow}
              >
                <TouchableOpacity
                  style={[
                    styles.deliveryMonthPill,
                    selectedDeliveryMonth === 'ALL' && styles.deliveryMonthPillActive,
                  ]}
                  onPress={() => setSelectedDeliveryMonth('ALL')}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.deliveryMonthPillText,
                      selectedDeliveryMonth === 'ALL' && styles.deliveryMonthPillTextActive,
                    ]}
                  >
                    Tất cả tháng
                  </Text>
                </TouchableOpacity>
                {organizedDeliveryFeed.availableMonths.map((monthOpt) => {
                  const active = selectedDeliveryMonth === monthOpt.monthKey;
                  return (
                    <TouchableOpacity
                      key={monthOpt.monthKey}
                      style={[
                        styles.deliveryMonthPill,
                        active && styles.deliveryMonthPillActive,
                      ]}
                      onPress={() => setSelectedDeliveryMonth(monthOpt.monthKey)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.deliveryMonthPillText,
                          active && styles.deliveryMonthPillTextActive,
                        ]}
                      >
                        {monthOpt.monthLabel} ({monthOpt.count})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {fbDeliveryFeed.newItems.length > 0 && (
            <View style={styles.fbFeedGroup}>
              <Text style={styles.fbSectionHeading}>Mới</Text>
              <View style={styles.fbGroupSurface}>
                {fbDeliveryFeed.newItems.map((item) => renderFacebookDeliveryRow(item, true))}
              </View>
            </View>
          )}

          {!normalUnreadOnly && fbDeliveryFeed.earlierMonthGroups.length > 0 && (
            <View style={styles.fbFeedGroup}>
              {fbDeliveryFeed.newItems.length > 0 && (
                <Text style={styles.fbSectionHeading}>Trước đó</Text>
              )}
              {fbDeliveryFeed.earlierMonthGroups.map((monthGroup) => (
                <View key={monthGroup.monthKey} style={styles.deliveryMonthSection}>
                  <View style={styles.deliveryMonthBar}>
                    <View style={styles.deliveryMonthBarLeft}>
                      <Calendar size={15} color={Colors.primaryDark} />
                      <Text style={styles.deliveryMonthTitle}>{monthGroup.monthLabel}</Text>
                    </View>
                    <View style={styles.deliveryMonthMetaPill}>
                      <Text style={styles.deliveryMonthMetaText}>
                        {monthGroup.totalOrders} đơn
                        {monthGroup.lockedCount > 0 ? ` · ${monthGroup.lockedCount} đã khóa` : ''}
                      </Text>
                    </View>
                  </View>

                  {monthGroup.days.map((dayGroup) => (
                    <View key={dayGroup.dateKey} style={styles.deliveryDaySection}>
                      <View style={styles.deliveryDayHeader}>
                        <View style={styles.deliveryDayHeaderLeft}>
                          <View
                            style={[
                              styles.deliveryDayAccentDot,
                              dayGroup.isToday
                                ? styles.deliveryDayAccentToday
                                : styles.deliveryDayAccentPast,
                            ]}
                          />
                          <View>
                            <Text style={styles.deliveryDayTitle}>{dayGroup.title}</Text>
                            <Text style={styles.deliveryDaySubtitle}>{dayGroup.subtitle}</Text>
                          </View>
                        </View>

                        {dayGroup.isPastDay && dayGroup.lockedCount > 0 ? (
                          <View style={styles.deliveryDayBadgeLocked}>
                            <Lock size={11} color="#475569" />
                            <Text style={styles.deliveryDayBadgeLockedText}>Qua ngày · Đã khóa</Text>
                          </View>
                        ) : (
                          <View style={styles.deliveryDayBadgeMuted}>
                            <Text style={styles.deliveryDayBadgeMutedText}>
                              {dayGroup.items.length} đơn
                            </Text>
                          </View>
                        )}
                      </View>

                      <View style={styles.fbGroupSurface}>
                        {dayGroup.items.map((item) => renderFacebookDeliveryRow(item, false))}
                      </View>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}

          {fbDeliveryFeed.newItems.length === 0 &&
            (normalUnreadOnly || fbDeliveryFeed.earlierMonthGroups.length === 0) && (
              <View style={styles.emptyContainer}>
                <View style={styles.deliveryEmptyCircle}>
                  <PackageCheck size={36} color="#0D9488" />
                </View>
                <Text style={styles.emptyTitle}>
                  {normalUnreadOnly
                    ? 'Không có thông báo mới'
                    : organizedDeliveryFeed.counts.total === 0
                    ? 'Chưa có thông báo nhận hàng'
                    : 'Không có đơn trong mục này'}
                </Text>
                <Text style={styles.emptySubtitle}>
                  {normalUnreadOnly
                    ? 'Bạn đã xem toàn bộ thông báo giao nhận mới.'
                    : 'Khi có đơn vận chuyển mới hoặc robot mang hàng đến phòng của bạn, thông báo sẽ hiển thị tại đây.'}
                </Text>
                {normalUnreadOnly || organizedDeliveryFeed.counts.total > 0 ? (
                  <TouchableOpacity
                    style={styles.deliveryEmptyRefreshBtn}
                    onPress={() => {
                      setNormalUnreadOnly(false);
                      setDeliveryFilterTab('all');
                      setSelectedDeliveryMonth('ALL');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.deliveryEmptyRefreshText}>Xem tất cả thông báo</Text>
                  </TouchableOpacity>
                ) : (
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
                )}
              </View>
            )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StaffHeader />

      <View style={styles.sosSubTabBar}>
        <TouchableOpacity
          style={[styles.sosSubTabBtn, sosSubView === 'fb_feed' && styles.sosSubTabBtnActiveBlue]}
          onPress={() => setSosSubView('fb_feed')}
          activeOpacity={0.82}
        >
          <Bell size={15} color={sosSubView === 'fb_feed' ? '#0866FF' : '#475569'} />
          <Text
            style={[
              styles.sosSubTabText,
              sosSubView === 'fb_feed' && styles.sosSubTabTextActiveBlue,
            ]}
          >
            Thông báo
          </Text>
          {sosUnifiedFeed.unreadCount + unreadZoneIds.size > 0 && (
            <View style={styles.sosSubTabCountBlue}>
              <Text style={styles.sosSubTabCountText}>{sosUnifiedFeed.unreadCount + unreadZoneIds.size}</Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.sosSubTabBtn, sosSubView === 'emergency' && styles.sosSubTabBtnActiveRed]}
          onPress={() => setSosSubView('emergency')}
          activeOpacity={0.82}
        >
          <ShieldAlert size={15} color={sosSubView === 'emergency' ? '#DC2626' : '#475569'} />
          <Text
            style={[
              styles.sosSubTabText,
              sosSubView === 'emergency' && styles.sosSubTabTextActiveRed,
            ]}
          >
            Cảnh báo khẩn cấp
          </Text>
          {activeAlertCount > 0 && (
            <View style={styles.sosSubTabCountRed}>
              <Text style={styles.sosSubTabCountText}>{activeAlertCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {sosSubView === 'fb_feed' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.fbScrollContent, { paddingBottom: 120 }]}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshingDelivery}
              onRefresh={() => {
                void refreshNormalDeliveryFeed();
                void fetchIncidents();
              }}
              tintColor="#0866FF"
              colors={['#0866FF']}
            />
          }
        >
          <View style={styles.fbHeaderCard}>
            <View style={styles.fbHeaderTop}>
              <View style={styles.flexOne}>
                <Text style={styles.fbHeaderEyebrow}>TRUNG TÂM THÔNG BÁO · STAFF SOS</Text>
                <Text style={styles.fbHeaderTitle}>Thông báo</Text>
              </View>
              <View style={styles.fbHeaderActions}>
                {sosUnifiedFeed.unreadCount + unreadZoneIds.size > 0 && (
                  <TouchableOpacity
                    style={styles.fbMarkAllReadBtn}
                    onPress={() => {
                      const keys = sosUnifiedFeed.newEntries.map((e) => e.id).concat(intrusionKeys).filter(Boolean);
                      if (keys.length > 0) markAllBellKeysRead(keys);
                    }}
                    activeOpacity={0.8}
                  >
                    <Check size={14} color="#0866FF" />
                    <Text style={styles.fbMarkAllReadText}>Đọc tất cả</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.fbCircleIconBtn}
                  onPress={() => {
                    void refreshNormalDeliveryFeed();
                    void fetchIncidents();
                  }}
                  activeOpacity={0.75}
                >
                  {isLoadingAlerts || isLoadingIncidents ? (
                    <ActivityIndicator size="small" color="#0866FF" />
                  ) : (
                    <RefreshCw size={17} color="#1C1E21" />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.deliveryFilterRow, { marginTop: 10 }]}
            >
              {(
                [
                  { id: 'all', label: `Tất cả (${sosUnifiedFeed.totalCount + intrusions.length})` },
                  { id: 'unread', label: `Mới (${sosUnifiedFeed.unreadCount + unreadZoneIds.size})` },
                  { id: 'sos', label: `Khẩn cấp SOS (${sosUnifiedFeed.sosCount})` },
                  { id: 'delivery', label: `Giao nhận hàng (${sosUnifiedFeed.deliveryCount})` },
                ] as const
              ).map((tab) => {
                const active = sosFeedFilter === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.fbFilterPill, active && styles.fbFilterPillActive]}
                    onPress={() => setSosFeedFilter(tab.id)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[styles.fbFilterPillText, active && styles.fbFilterPillTextActive]}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {(sosFeedFilter === 'all' || sosFeedFilter === 'unread') && intrusionSection}
          {sosUnifiedFeed.newEntries.length > 0 && (
            <View style={styles.fbFeedGroup}>
              <Text style={styles.fbSectionHeading}>Mới</Text>
              <View style={styles.fbGroupSurface}>
                {sosUnifiedFeed.newEntries.map((entry) =>
                  entry.kind === 'DELIVERY' && entry.deliveryItem ? (
                    renderFacebookDeliveryRow(entry.deliveryItem, true)
                  ) : (
                    <TouchableOpacity
                      key={entry.id}
                      style={[styles.fbNotifRow, styles.fbNotifRowUnread]}
                      onPress={() => handlePressSosFeedEntry(entry)}
                      activeOpacity={0.82}
                    >
                      <View style={styles.fbAvatarWrap}>
                        <View
                          style={[
                            styles.fbAvatarCircle,
                            {
                              backgroundColor:
                                entry.sosSubKind === 'FALL' || entry.sosSubKind === 'BUTTON_SOS'
                                  ? '#FEE2E2'
                                  : '#FEF3C7',
                            },
                          ]}
                        >
                          {entry.kind === 'SYSTEM' ? <BatteryLow size={23} color="#B45309" /> : <ShieldAlert
                            size={23}
                            color={
                              entry.sosSubKind === 'FALL' || entry.sosSubKind === 'BUTTON_SOS'
                                ? '#DC2626'
                                : '#D97706'
                            }
                          />}
                        </View>
                        {entry.kind !== 'SYSTEM' && (
                          <View style={[styles.fbCornerBadge, { backgroundColor: '#DC2626' }]}>
                            <ShieldAlert size={11} color="#FFFFFF" />
                          </View>
                        )}
                      </View>
                      <View style={styles.fbRowContent}>
                        <Text style={styles.fbMessageText} numberOfLines={3}>
                          <Text style={styles.fbBoldSpan}>{entry.title}</Text>
                          {' — '}
                          {entry.subtitle}
                        </Text>
                        <View style={styles.fbMetaLine}>
                          <Text style={[styles.fbTimeText, styles.fbTimeTextUnread]}>
                            {entry.relativeTime}
                          </Text>
                          <View style={[styles.fbInlineStatusPill, { backgroundColor: entry.kind === 'SYSTEM' ? '#FEF3C7' : '#FEE2E2' }]}>
                            <Text style={[styles.fbInlineStatusText, { color: entry.kind === 'SYSTEM' ? '#92400E' : '#B91C1C' }]}>
                              {entry.statusLabel}
                            </Text>
                          </View>
                          <Text style={styles.fbJumpSosHint}>
                            {entry.kind === 'SYSTEM' ? '· Xem cảnh báo pin' : '· Chạm để xử lý SOS →'}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.fbUnreadDot} />
                    </TouchableOpacity>
                  )
                )}
              </View>
            </View>
          )}

          {sosUnifiedFeed.earlierEntries.length > 0 && (
            <View style={styles.fbFeedGroup}>
              {sosUnifiedFeed.newEntries.length > 0 && (
                <Text style={styles.fbSectionHeading}>Trước đó</Text>
              )}
              <View style={styles.fbGroupSurface}>
                {sosUnifiedFeed.earlierEntries.map((entry) =>
                  entry.kind === 'DELIVERY' && entry.deliveryItem ? (
                    renderFacebookDeliveryRow(entry.deliveryItem, false)
                  ) : (
                    <TouchableOpacity
                      key={entry.id}
                      style={styles.fbNotifRow}
                      onPress={() => handlePressSosFeedEntry(entry)}
                      activeOpacity={0.82}
                    >
                      <View style={styles.fbAvatarWrap}>
                        <View style={[styles.fbAvatarCircle, { backgroundColor: '#F1F5F9' }]}>
                          {entry.kind === 'SYSTEM'
                            ? <BatteryLow size={22} color="#B45309" />
                            : <ShieldAlert size={22} color="#64748B" />}
                        </View>
                        {entry.kind !== 'SYSTEM' && <View
                          style={[
                            styles.fbCornerBadge,
                            {
                              backgroundColor: entry.isActiveEmergency ? '#DC2626' : '#64748B',
                            },
                          ]}
                        >
                          <ShieldAlert size={11} color="#FFFFFF" />
                        </View>}
                      </View>
                      <View style={styles.fbRowContent}>
                        <Text style={styles.fbMessageText} numberOfLines={3}>
                          <Text style={styles.fbBoldSpan}>{entry.title}</Text>
                          {' — '}
                          {entry.subtitle}
                        </Text>
                        <View style={styles.fbMetaLine}>
                          <Text style={styles.fbTimeText}>{entry.relativeTime}</Text>
                          <View style={[styles.fbInlineStatusPill, { backgroundColor: '#F1F5F9' }]}>
                            <Text style={[styles.fbInlineStatusText, { color: '#475569' }]}>
                              {entry.statusLabel}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </TouchableOpacity>
                  )
                )}
              </View>
            </View>
          )}

          {sosUnifiedFeed.newEntries.length === 0 &&
            sosUnifiedFeed.earlierEntries.length === 0 &&
            !(sosFeedFilter === 'all' && intrusions.length || sosFeedFilter === 'unread' && unreadZoneIds.size) && (
              <View style={styles.emptyContainer}>
                <View style={styles.emptyIconCircle}>
                  <Bell size={34} color="#0866FF" />
                </View>
                <Text style={styles.emptyTitle}>Chưa có thông báo mới</Text>
                <Text style={styles.emptySubtitle}>
                  Mọi thông báo giao nhận hàng và cảnh báo SOS khẩn cấp sẽ hiển thị tại đây.
                </Text>
              </View>
            )}
        </ScrollView>
      ) : (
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
            const batteryAlert = isBatteryAlert(alertItem);
            const linkedIncident = !batteryAlert && alertItem.incidentId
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
            const isCritical = !batteryAlert && (alertItem.severity === 'CRITICAL' || isFall || isAutoGestureSos);
            const isResolvingThis = resolvingAlertId === alertItem.alertId;
            const data = alertItem.dataJson || {};
            const metrics = data.metrics || {};
            const batteryPercent = data.batteryPercent ?? data.battery_percent ?? data.battery;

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
                  const key = !batteryAlert && alertItem.incidentId
                    ? `incident:${alertItem.incidentId}`
                    : `alert:${alertItem.alertId}`;
                  alertCardPositions.current[key] = ev.nativeEvent.layout.y;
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
                    {batteryAlert ? <BatteryLow size={18} color="#B45309" /> : (
                      <Text style={{ fontSize: 16 }}>
                        {isFall ? '🚨' : isAutoGestureSos ? '✋' : isCritical ? '🆘' : '⚠️'}
                      </Text>
                    )}
                  </View>
                  <View style={styles.cardTitleBox}>
                    <Text style={styles.cardTitle}>{getAlertTitle(alertItem, linkedIncident)}</Text>
                    {batteryAlert && typeof batteryPercent === 'number' &&
                      batteryPercent >= 0 && batteryPercent <= 100 && (
                        <Text style={styles.fallSubBadge}>Pin lúc cảnh báo {Math.round(batteryPercent)}%</Text>
                    )}
                    {isCameraViewOnly && (data.source || data.detection_kind) ? (
                      <Text style={styles.fallSubBadge}>
                        {data.source === 'PATROL_VISION_AI'
                          ? 'Tuần tra tự động'
                          : data.source === 'CONTINUOUS_VISION_AI'
                          ? 'Camera liên tục'
                          : 'Cảnh báo tự động'}
                        {typeof data.confidence === 'number'
                          ? ` · Độ tin cậy ${(data.confidence * 100).toFixed(1)}%`
                          : ''}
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
                  {userMessage(
                    alertItem.message,
                    batteryAlert ? 'Robot cần được theo dõi pin.' : 'Cảnh báo từ robot cần xác minh.'
                  )}
                </Text>

                {usesPostViewDecisionFlow && (linkedIncident?.sosResponderAccountId || routingLabel) ? (
                  <View style={styles.sosAssignRow}>
                    <Text style={styles.sosAssignText} numberOfLines={2}>
                      {linkedIncident?.sosResponderAccountId
                        ? `Phân công: ${assignedToMe ? 'Bạn' : 'Nhân viên được phân công'}`
                        : 'Chưa phân công'}
                      {routingLabel ? ` · ${routingLabel}` : ''}
                    </Text>
                  </View>
                ) : null}

                {isCameraViewOnly && metrics.reason ? (
                  <View style={styles.sampleAlertBanner}>
                    <Text style={styles.sampleAlertText}>
                      Lý do AI: {userMessage(metrics.reason, 'AI phát hiện dấu hiệu cần xác minh.')}
                      {data.floor_evidence ? ' · Có bằng chứng sàn' : ''}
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
                        <Text style={styles.sosEmergencyCallBtnText}>
                          {batteryAlert ? 'Ghi nhận cảnh báo pin' : 'Tiếp nhận cảnh báo'}
                        </Text>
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
                              Người xác nhận: Nhân viên trực
                              {confirmMeta.confirmedAt
                                ? ` · ${formatShortTime(confirmMeta.confirmedAt) || ''}`
                                : ''}
                            </Text>
                          ) : confirmMeta.acknowledgedByAccountId ? (
                            <Text style={styles.sosConfirmedMeta}>
                              Người tiếp nhận: Nhân viên trực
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
                                    ? 'Đã kết thúc xem camera robot'
                                    : 'Cuộc gọi hỗ trợ đã kết thúc'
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

                {!usesPostViewDecisionFlow && (batteryAlert || !alertItem.incidentId) && alertItem.status === 'RESOLVED' && (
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
      )}

      <SOSCallModal
        key={`sos-call-${modalEpoch}`}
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
        key={`sos-stream-${modalEpoch}`}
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
            key={`fall-detail-${modalEpoch}`}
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
            key={`media-call-${modalEpoch}`}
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

      <SwipeableOverlaySheet
        key={`false-alarm-sheet-${modalEpoch}`}
        visible={activeCall === null && falseAlarmTarget !== null}
        onClose={() => {
          if (!decisionInFlightIncidentId) setFalseAlarmTarget(null);
        }}
        dismissEnabled={!decisionInFlightIncidentId}
        variant="center"
        backdropColor="rgba(15, 23, 42, 0.55)"
        showHandle
        handleColor="#CBD5E1"
        keyboardAvoiding
        sheetStyle={[styles.falseAlarmSheet, { paddingTop: 6 }]}
      >
        {({ requestDismiss: dismissFalseAlarm }) => (
          <>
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
                onPress={dismissFalseAlarm}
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
          </>
        )}
      </SwipeableOverlaySheet>

      <SwipeableOverlaySheet
        key={`complete-sheet-${modalEpoch}`}
        visible={activeCall === null && falseAlarmTarget === null && completeTarget !== null}
        onClose={() => {
          if (!decisionInFlightIncidentId) setCompleteTarget(null);
        }}
        dismissEnabled={!decisionInFlightIncidentId}
        variant="center"
        backdropColor="rgba(15, 23, 42, 0.55)"
        showHandle
        handleColor="#CBD5E1"
        keyboardAvoiding
        sheetStyle={[styles.falseAlarmSheet, { paddingTop: 6 }]}
      >
        {({ requestDismiss: dismissComplete }) => (
          <>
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
                onPress={dismissComplete}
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
          </>
        )}
      </SwipeableOverlaySheet>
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
  deliveryHeroCard: {
    backgroundColor: Colors.heroSurface,
    borderRadius: 24,
    padding: 18,
    marginBottom: 14,
    ...Shadows.hero,
  },
  deliveryHeroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  deliveryHeroTitleWrap: {
    flex: 1,
  },
  deliveryHeroEyebrow: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#BAE6FD',
    letterSpacing: 0.9,
    marginBottom: 4,
  },
  deliveryHeroTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  deliveryHeroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  deliveryHeroRefreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliveryHeroStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.45)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  deliveryHeroStatusBadgeMuted: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.2)',
  },
  deliveryHeroStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#6EE7B7',
  },
  deliveryHeroStatusDotMuted: {
    backgroundColor: '#CBD5E1',
  },
  deliveryHeroStatusText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  deliveryHeroKpiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    marginBottom: 12,
  },
  deliveryHeroKpiCell: {
    flex: 1,
    alignItems: 'center',
  },
  deliveryHeroKpiVal: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  deliveryHeroKpiLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#D1E1EA',
    marginTop: 2,
  },
  deliveryHeroKpiDivider: {
    width: 1,
    height: 26,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  deliveryHeroFootnote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deliveryHeroFootnoteText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '500',
    color: '#D1E1EA',
  },
  deliveryFilterSection: {
    marginBottom: 14,
    gap: 8,
  },
  deliveryFilterRow: {
    gap: 8,
    paddingRight: 8,
  },
  deliveryFilterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE6ED',
  },
  deliveryFilterPillActive: {
    backgroundColor: Colors.heroSurface,
    borderColor: Colors.heroSurface,
  },
  deliveryFilterPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
  },
  deliveryFilterPillTextActive: {
    color: '#FFFFFF',
  },
  deliveryMonthFilterRow: {
    gap: 8,
    paddingRight: 8,
  },
  deliveryMonthPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  deliveryMonthPillActive: {
    backgroundColor: '#E0F2FE',
    borderColor: '#7DD3FC',
  },
  deliveryMonthPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  deliveryMonthPillTextActive: {
    color: '#0369A1',
    fontWeight: '700',
  },
  deliveryMonthSection: {
    marginBottom: 16,
  },
  deliveryMonthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EAF4FA',
    borderWidth: 1,
    borderColor: '#CFE4F2',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  deliveryMonthBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  deliveryMonthTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0B3851',
    letterSpacing: -0.1,
  },
  deliveryMonthMetaPill: {
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#DCECF5',
  },
  deliveryMonthMetaText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369A1',
  },
  deliveryDaySection: {
    marginBottom: 8,
  },
  deliveryDayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 8,
    marginTop: 2,
  },
  deliveryDayHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deliveryDayAccentDot: {
    width: 8,
    height: 24,
    borderRadius: 4,
  },
  deliveryDayAccentToday: {
    backgroundColor: '#0D9488',
  },
  deliveryDayAccentPast: {
    backgroundColor: '#94A3B8',
  },
  deliveryDayTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#132D41',
  },
  deliveryDaySubtitle: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
    marginTop: 1,
  },
  deliveryDayBadgeToday: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  deliveryDayBadgeTodayText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
  },
  deliveryDayBadgeLocked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  deliveryDayBadgeLockedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  deliveryDayBadgeMuted: {
    backgroundColor: '#F1F5F9',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  deliveryDayBadgeMutedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  deliveryCard: {
    position: 'relative',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 15,
    paddingLeft: 18,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    ...Shadows.card,
  },
  deliveryCardUnread: {
    borderColor: '#93C5FD',
    borderWidth: 1.5,
  },
  deliveryCardLocked: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  deliveryCardSideAccent: {
    position: 'absolute',
    left: 0,
    top: 14,
    bottom: 14,
    width: 4,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
  },
  deliveryCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 10,
  },
  deliveryIconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliveryCardEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  deliveryCardTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#132D41',
    letterSpacing: -0.2,
  },
  deliveryCardTitleLocked: {
    color: '#475569',
  },
  deliveryTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  deliveryTimeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
  },
  deliveryRouteBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 6,
    marginBottom: 10,
  },
  deliveryRouteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deliveryRouteMainText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0369A1',
  },
  deliveryRouteTextLocked: {
    color: '#475569',
  },
  deliveryQtyPill: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  deliveryQtyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369A1',
  },
  deliveryTimelineText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#526478',
    lineHeight: 16,
  },
  deliveryCardDesc: {
    fontSize: 13,
    color: '#526478',
    lineHeight: 19,
    marginBottom: 12,
  },
  deliveryLockInfoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 12,
  },
  deliveryLockInfoBoxWarn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  deliveryLockInfoText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    lineHeight: 17,
  },
  deliveryLockInfoTextWarn: {
    color: '#92400E',
  },
  deliveryStaleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
  },
  deliveryStaleBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
  },
  deliveryLockedBtn: {
    flex: 1,
    height: 44,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  deliveryLockedBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#64748B',
  },
  deliveryLockStaleBtn: {
    height: 46,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
  },
  deliveryLockStaleBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#475569',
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
  flexOne: {
    flex: 1,
  },
  fbContainer: {
    flex: 1,
    backgroundColor: '#F0F2F5',
  },
  fbScrollContent: {
    paddingTop: 10,
    paddingHorizontal: 14,
  },
  fbHeaderCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E4E6EB',
  },
  fbHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  fbHeaderEyebrow: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#0866FF',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  fbHeaderTitle: {
    fontSize: 25,
    fontWeight: '800',
    color: '#050505',
    letterSpacing: -0.4,
  },
  fbHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fbMarkAllReadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E7F3FF',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
  },
  fbMarkAllReadText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0866FF',
  },
  fbCircleIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E4E6EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fbSummaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F0F2F5',
  },
  fbSummaryChipBlue: {
    backgroundColor: '#E7F3FF',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  fbSummaryChipBlueText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0866FF',
  },
  fbSummaryMeta: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#65676B',
  },
  fbFilterPill: {
    backgroundColor: '#E4E6EB',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  fbFilterPillActive: {
    backgroundColor: '#E7F3FF',
    borderWidth: 1,
    borderColor: '#90CAF9',
  },
  fbFilterPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#050505',
  },
  fbFilterPillTextActive: {
    color: '#0866FF',
  },
  fbFeedGroup: {
    marginBottom: 14,
  },
  fbSectionHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: '#050505',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  fbGroupSurface: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E4E6EB',
  },
  fbNotifRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F2F5',
  },
  fbNotifRowUnread: {
    backgroundColor: '#E7F3FF',
  },
  fbNotifRowLocked: {
    backgroundColor: '#F8FAFC',
  },
  fbAvatarWrap: {
    position: 'relative',
    width: 52,
    height: 52,
    flexShrink: 0,
  },
  fbAvatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fbCornerBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fbRowContent: {
    flex: 1,
    gap: 5,
  },
  fbMessageText: {
    fontSize: 13.5,
    lineHeight: 19,
    color: '#050505',
    fontWeight: '400',
  },
  fbMessageTextLocked: {
    color: '#475569',
  },
  fbBoldSpan: {
    fontWeight: '700',
    color: '#050505',
  },
  fbMetaLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  fbTimeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#65676B',
  },
  fbTimeTextUnread: {
    color: '#0866FF',
    fontWeight: '700',
  },
  fbInlineStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  fbInlineStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  fbQtyInline: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#65676B',
  },
  fbJumpSosHint: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0866FF',
  },
  fbStaleStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  fbStaleStripText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#92400E',
  },
  fbActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 3,
  },
  fbPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#0866FF',
  },
  fbCompleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#059669',
  },
  fbPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  fbDoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  fbDoneBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#047857',
  },
  fbLockStaleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 11,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  fbLockStaleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  fbLockedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#E2E8F0',
  },
  fbLockedChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#475569',
  },
  fbUnreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0866FF',
    flexShrink: 0,
  },
  sosSubTabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sosSubTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sosSubTabBtnActiveBlue: {
    backgroundColor: '#E7F3FF',
    borderColor: '#90CAF9',
  },
  sosSubTabBtnActiveRed: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  sosSubTabText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#475569',
  },
  sosSubTabTextActiveBlue: {
    color: '#0866FF',
  },
  sosSubTabTextActiveRed: {
    color: '#DC2626',
  },
  sosSubTabCountBlue: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: '#0866FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosSubTabCountRed: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosSubTabCountText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
});
