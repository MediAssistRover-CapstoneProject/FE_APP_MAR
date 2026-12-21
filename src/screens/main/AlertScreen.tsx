import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
} from 'react-native';
import { Alert } from '../../components/common/AppAlert';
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
  PackageCheck,
  Bell,
  BatteryLow,
  Lock,
} from 'lucide-react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Colors, Spacing, BorderRadius, Shadows } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { SwipeableOverlaySheet } from '../../components/common/SwipeableOverlaySheet';
import { incidentApi } from '../../api/modules/incident.api';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { StaffDeliveryInbox } from '../../components/alerts/StaffDeliveryInbox';
import { NotificationHeaderMenu } from '../../components/alerts/NotificationHeaderMenu';
import { SosInboxTabs, SosFeedFilter } from '../../components/alerts/SosInboxControls';
import { EmergencyAlertSummary, emergencySummaryStatus } from '../../components/alerts/EmergencyAlertSummary';
import { SosNotificationTimeline } from '../../components/alerts/SosNotificationTimeline';
import { DeliverySosHandoverCard } from '../../components/delivery/DeliverySosHandoverCard';
import { MobileBottomSheet } from '../../components/common/MobileBottomSheet';
import { useDeliverySosAlerts } from './useDeliverySosAlerts';
import { useRestrictedIntrusions } from './useRestrictedIntrusions';
import { deliveryApi, type DeliveryResponse } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { mediaSessionApi, MediaSessionMode, type MediaSessionResponse } from '../../api/modules/mediaSession.api';
import { waitForWebAssistCredentials } from './webAssistCredentials';
import { declineWebSos, isWebSosRinging, matchesWebSosResponder } from './webSosDecline';
import { getAlertPollingPlan } from '../../api/pollingPolicy';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import { IncidentResponse, AlertResponse, JobResponse, type EndpointResponse } from '../../api/types';
import { facilityApi } from '../../api/modules/facility.api';
import { robotApi } from '../../api/modules/robot.api';
import { DeliveryNoticeRow } from '../../components/alerts/DeliveryNoticeRow';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useDeliveryNotificationStore } from '../../store/useDeliveryNotificationStore';
import { useNotificationBellStore } from '../../store/useNotificationBellStore';
import { clearWebAlertState, showWebNotice, useWebAlertStore } from '../../store/useWebAlertStore';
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
  loadSosAlertSignaledKeys,
  saveCompletedDeliveryNotificationKeys,
  saveLockedDeliveryNotificationKeys,
  saveSosAlertSignaledKeys,
} from './deliveryNotificationStorage';
import {
  collectSosAlertSignalCandidates,
  evaluateSosAlertSignal,
  MAX_SOS_ALERT_SIGNALED_KEYS,
  preloadSosAlertAudio,
  stopSosAlertSignal,
  triggerSosAlertSignal,
  type SosAlertSignalSeverity,
  type SosAlertSignalCandidate,
} from './sosAlertSignal';
import {
  isPastCalendarDay,
  organizeNormalStaffDeliveryFeed,
  type OrganizedDeliveryNotificationItem,
} from './deliveryNotificationOrganizer';
import {
  buildDeliveryReadKey,
  buildSosReadKey,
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
  activeRestrictedAlertShift,
  buildNormalStaffDeliveryFeed,
  evaluateStaffSosDutyAccess,
  extractServiceRequestIdFromAlert,
  isDeliveryNotificationAlert,
  NormalDeliveryFeedItem,
  resolveDeliveryAlertServerAction,
} from './staffSosDuty';
import { MainTabParamList } from '../../types/navigation';
import { SOSCallModal } from '../../components/sos/SOSCallModal';
import { SOSStreamModal } from '../../components/sos/SOSStreamModal';
import { SosCompletionSheet } from '../../components/sos/SosCompletionSheet';
import { FallDetectionModal } from '../../components/sos/FallDetectionModal';
import { MediaCallModal, MediaSessionEndPayload } from '../../components/media/MediaCallModal';
import { formatFallLocationSummary } from '../../components/map/sosResponseRoute';
import {
  buildSosScopeKey,
  canActOnSosCompletion,
  canActOnSosDecision,
  classifyCameraMonitorOpenError,
  classifyEmergencyAlertKind,
  partitionSosInbox,
  preferLatestIncident,
  EmergencyAlertKind,
  extractSosConfirmationMeta,
  getFallConfirmationActionState,
  getMapSosCompletionUiState,
  getMediaViewerPolicyForMode,
  isBatteryAlert,
  isDeliverySosHandoverAlert,
  isCameraViewOnlyEmergency,
  isNonVoluntaryEndReason,
  isSosButtonIncident,
  isTerminalIncidentStatus,
  needsIncidentLookupForSosClassification,
  pickAutoFocusedSosIncident,
  reconcileMediaSessionEnd,
  SosCallSessionContext,
  submitSosCloseRetry,
  submitSosCompleteDecision,
  submitSosConfirmDecision,
  submitSosFalseAlarmDecision,
  validateFalseAlarmReason,
} from './sosDecision';
import {
  findMatchingRingingAssistAlert,
  mergeBackgroundOpenAlerts,
  pickNextUrgentAlertToPrompt,
} from './sosAlertWatchdog';
import {
  buildRestrictedMapMarker,
  isRestrictedIntrusionActive,
  isRestrictedIntrusionUnread,
  mergeRestrictedIntrusionLists,
} from './restrictedIntrusionHelper';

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

function leaveIncidentCall(call: ActiveCallTarget) {
  if (!call.sessionId || !call.incidentId) return;
  const reason = call.mode === 'ASSIST' ? 'STAFF_ENDED' : 'STAFF_ENDED_VIEW';
  void mediaSessionApi.endSession(call.sessionId, reason).catch(() => {
    // The server may already have ended media when saving the decision.
  });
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
  const [expandedNoticeId, setExpandedNoticeId] = useState<string | null>(null);
  const [expandedEmergencyKey, setExpandedEmergencyKey] = useState<string | null>(null);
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

  const showSOSCallOpeningRef = useRef(false);
  const showSOSCallRef = useRef(showSOSCall);
  useEffect(() => {
    showSOSCallRef.current = showSOSCall;
    if (showSOSCall) {
      showSOSCallOpeningRef.current = false;
    }
  }, [showSOSCall]);

  const lastAlertsFetchOkRef = useRef(false);
  const sosSignaledKeysRef = useRef<Set<string>>(new Set());
  const sosSourceHydratedRef = useRef({
    alerts: false,
    intrusions: false,
    handover: false,
  });
  const [sosSignalStorageLoadedScope, setSosSignalStorageLoadedScope] = useState('');
  const [sosAlertsLoadedScope, setSosAlertsLoadedScope] = useState('');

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
  const [inboxRestrictedAlerts, setInboxRestrictedAlerts] = useState<{
    scope: string;
    rows: AlertResponse[];
  } | null>(null);
  const liveAlertsRef = useRef<AlertResponse[]>([]);
  useEffect(() => {
    liveAlertsRef.current = liveAlerts;
  }, [liveAlerts]);
  const [isLoadingAlerts, setIsLoadingAlerts] = useState(false);
  const [alertsLoadFailed, setAlertsLoadFailed] = useState(false);
  const alertRequestVersion = useRef(0);
  const [selectedAlert, setSelectedAlert] = useState<AlertResponse | null>(null);
  const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null);

  const isFocused = useIsFocused();
  const isPollingRef = useRef(false);
  const incidentLookupCooldownRef = useRef<Record<string, number>>({});
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );
  const appStateRef = useRef<AppStateStatus>(appState);

  const token = useAuthStore((s) => s.token);
  const signedIn = !!token;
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
  const setActiveRestrictedZone = useSosContextStore((s) => s.setActiveRestrictedZone);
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
  const [sosSubView, setSosSubView] = useState<'fb_feed' | 'emergency'>('fb_feed');
  const [sosFeedFilter, setSosFeedFilter] = useState<SosFeedFilterTab>('all');
  const [openHandover, setOpenHandover] = useState<{ scope: string; jobId: string } | null>(null);
  const pendingAlertScrollKey = useRef<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const deliveryScopeKey = buildDeliveryNotificationScopeKey(
    currentServerUrl,
    currentUser?.accountId
  );
  const [noticeCatalog, setNoticeCatalog] = useState<{
    scope: string;
    robotNames: Record<string, string>;
    endpoints: Record<string, EndpointResponse>;
  } | null>(null);
  useEffect(() => {
    if (!isFocused || !deliveryScopeKey) return;
    let current = true;
    void Promise.allSettled([robotApi.getAllRobots(), facilityApi.getAllEndpoints()]).then(([robots, endpoints]) => {
      if (!current) return;
      setNoticeCatalog(previous => ({
        scope: deliveryScopeKey,
        robotNames: robots.status === 'fulfilled'
          ? Object.fromEntries(robots.value.map(r => [r.robotId.toLowerCase(), r.robotCode || r.robotName]))
          : previous?.scope === deliveryScopeKey ? previous.robotNames : {},
        endpoints: endpoints.status === 'fulfilled'
          ? Object.fromEntries(endpoints.value.map(e => [e.endpointId.toLowerCase(), e]))
          : previous?.scope === deliveryScopeKey ? previous.endpoints : {},
      }));
    });
    return () => { current = false; };
  }, [isFocused, deliveryScopeKey]);
  const catalog = noticeCatalog?.scope === deliveryScopeKey ? noticeCatalog : null;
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
        staffMe: staffMe?.account.accountId === currentUser?.accountId ? staffMe : null,
        shifts: staffMe && staffMe.account.accountId === currentUser?.accountId ? shifts : [],
        rooms,
        incidents: liveIncidents,
      }),
    [currentUser, staffMe, shifts, rooms, liveIncidents]
  );
  const isSosDuty = sosDutyAccess.isSosDuty;
  const zoneInboxScope = isSosDuty && signedIn ? deliveryScopeKey : '';
  const saveZoneAlerts = useCallback((alerts: AlertResponse[]) => {
    if (!zoneInboxScope || !currentUser?.accountId || !alerts.length) return;
    const addressed = alerts.filter(a =>
      isRestrictedIntrusion(a) && alertRecipientsIncludesAccount(a, currentUser.accountId)
    );
    if (!addressed.length) return;
    setInboxRestrictedAlerts(previous => ({
      scope: zoneInboxScope,
      rows: mergeRestrictedIntrusionLists(previous?.scope === zoneInboxScope ? previous.rows : [], addressed).slice(0, 100),
    }));
  }, [zoneInboxScope, currentUser?.accountId]);
  const webAssistRef = useRef<AbortController | null>(null);
  const [waitingForRobotStop, setWaitingForRobotStop] = useState(false);
  const [answeringWebCall, setAnsweringWebCall] = useState(false);
  const cancelWebAssist = useCallback(() => {
    if (!webAssistRef.current) return;
    webAssistRef.current.abort();
    webAssistRef.current = null;
    setWaitingForRobotStop(false);
    setAnsweringWebCall(false);
    setInFlightAlertId(null);
  }, [setInFlightAlertId]);

  // A ticket arriving after leaving the screen must never activate the microphone.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const removeBlur = navigation.addListener('blur', cancelWebAssist);
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') cancelWebAssist();
    });
    return () => {
      removeBlur();
      subscription.remove();
      cancelWebAssist();
    };
  }, [navigation, cancelWebAssist, currentAccountKey, signedIn, currentServerUrl, isSosDuty]);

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
        cancelWebAssist();
        inFlightAlertIdRef.current = null;
        setInFlightAlertIdState(null);
        setIsRetryingCamera(false);
      }
    }, 30_000);
    return () => clearTimeout(timer);
  }, [inFlightAlertId, cancelWebAssist]);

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
      const pickMatchingMonitorSession = (
        list: MediaSessionResponse[] | null | undefined,
        allowManualFallback = false
      ): MediaSessionResponse | undefined => {
        const candidates = (list || []).filter(
          (s) =>
            s.robotId === targetRobotId &&
            s.mode === 'MONITOR' &&
            (incidentId
              ? s.incidentId === incidentId || (allowManualFallback && !s.incidentId)
              : !s.incidentId) &&
            (s.state === 'RINGING' ||
              s.state === 'CONNECTING' ||
              s.state === 'ACTIVE' ||
              s.state === 'RECONNECTING')
        );
        return (
          (hintedSessionId
            ? candidates.find((s) => s.sessionId === hintedSessionId)
            : undefined) ||
          candidates.find(
            (s) =>
              (!incidentId || s.incidentId === incidentId) &&
              (!actorAccountId || !s.staffAccountId || s.staffAccountId === actorAccountId)
          ) ||
          (allowManualFallback ? candidates.find((s) => !s.incidentId) : undefined)
        );
      };
      let latestSessions = sessions;
      let targetSession = pickMatchingMonitorSession(sessions, false);

      if (!targetSession) {
        try {
          targetSession = await mediaSessionApi.createSession({
            robotId: targetRobotId,
            incidentId,
            mode: 'MONITOR',
          });
        } catch (createErr: any) {
          const isConflict =
            createErr?.status === 409 ||
            String(createErr?.message || '')
              .toUpperCase()
              .includes('ROBOT_MEDIA_SESSION_ALREADY_OPEN');
          if (isConflict) {
            latestSessions = await mediaSessionApi.getSessions().catch(() => sessions);
            targetSession = pickMatchingMonitorSession(
              latestSessions,
              verifiedKind !== 'AUTO_FALL'
            );
          }
          if (!targetSession) {
            const friendlyError = classifyCameraMonitorOpenError(
              createErr,
              latestSessions,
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
        const joinRes = await mediaSessionApi.waitForObserverToken(targetSession.sessionId,
          Platform.OS === 'web' ? { timeoutMs: 20_000 } : undefined);
        if (Platform.OS === 'web' && joinRes.session &&
            (joinRes.session.mode !== 'MONITOR' || joinRes.session.robotId !== targetRobotId ||
             joinRes.session.sessionId !== targetSession.sessionId)) {
          throw new Error('Vé xem camera không khớp với phiên của robot này.');
        }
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

  const handleDeclineSosCall = async () => {
    setShowSOSCall(false);
    if (Platform.OS !== 'web') return;
    const session = incomingWebSession;
    const accountId = currentUser?.accountId;
    if (!session?.incidentId || !selectedAlert || !accountId || inFlightAlertIdRef.current) return;

    const request = new AbortController();
    webAssistRef.current = request;
    setInFlightAlertId(selectedAlert.alertId);
    const isCurrent = () => !request.signal.aborted && webAssistRef.current === request &&
      !!useAuthStore.getState().token && useAuthStore.getState().user?.accountId === accountId &&
      apiClient.getBaseUrl() === currentServerUrl && appStateRef.current === 'active';
    try {
      const declined = await declineWebSos({
        session, alert: selectedAlert, accountId, isCurrent,
        getIncident: id => incidentApi.getIncidentDetail(id),
        getSession: id => mediaSessionApi.getSession(id),
        declineSession: id => mediaSessionApi.declineSession(id),
      });
      if (declined && isCurrent()) {
        Alert.alert('Đã từ chối cuộc gọi', 'Sự cố vẫn cần được xử lý trong mục Khẩn cấp.');
      }
    } catch (error) {
      if (!isCurrent()) return;
      const status = (error as { status?: number })?.status;
      const message = status === 409 || status === 422
        ? 'Cuộc gọi đã thay đổi hoặc hết thời gian chờ. Hãy kiểm tra lại mục Khẩn cấp.'
        : userMessage(error, 'Chưa thể xác nhận từ chối cuộc gọi. Hãy kiểm tra lại mục Khẩn cấp.');
      Alert.alert('Chưa xác nhận từ chối', message);
    } finally {
      if (webAssistRef.current === request) {
        webAssistRef.current = null;
        setInFlightAlertId(null);
      }
    }
  };

  // Tiếp nhận SOS bấm nút: Mở phiên ASSIST, lấy LiveKit join token và hiển thị đàm thoại 2 chiều
  const handleAcceptSosCall = async (alertItem: AlertResponse, incoming?: MediaSessionResponse) => {
    if (isBatteryAlert(alertItem) || inFlightAlertIdRef.current) return;
    const webAssist = Platform.OS === 'web' ? new AbortController() : null;
    const accountId = currentUser?.accountId ?? '';
    const isStale = () => webAssist !== null && (
      webAssist.signal.aborted || !accountId || !useAuthStore.getState().token ||
      useAuthStore.getState().user?.accountId !== accountId ||
      apiClient.getBaseUrl() !== currentServerUrl || appStateRef.current !== 'active'
    );
    if (isStale()) return;
    webAssistRef.current = webAssist;
    if (webAssist) setAnsweringWebCall(true);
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
      let checkedRing: MediaSessionResponse | undefined;
      if (webAssist && incoming) {
        if (!incidentId || incidentId !== incoming.incidentId) throw new Error('Cuộc gọi đã thay đổi.');
        const [freshIncident, freshSession] = await Promise.all([
          incidentApi.getIncidentDetail(incidentId), mediaSessionApi.getSession(incoming.sessionId),
        ]);
        if (isStale()) return;
        if (!isWebSosRinging(freshSession, incoming) ||
            !matchesWebSosResponder(freshSession, alertItem, freshIncident, accountId)) {
          throw new Error('Cuộc gọi không còn chờ bạn nhận. Hãy kiểm tra mục Khẩn cấp.');
        }
        currentIncident = freshIncident;
        targetRobotId = freshSession.robotId;
        checkedRing = freshSession;
      } else if (incidentId && (!targetRobotId || !currentIncident)) {
        try {
          currentIncident = await incidentApi.getIncidentDetail(incidentId);
          if (currentIncident?.robotId) {
            targetRobotId = currentIncident.robotId;
          }
        } catch (detailErr) {
          console.warn('Unable to load incident details for SOS call.');
        }
      }

      if (isStale()) return;
      // Bảo vệ: Nếu phát hiện thực tế là cảnh báo AI té ngã hoặc SOS tự động (GESTURE_SOS), chuyển sang luồng MONITOR chỉ xem
      const kind = classifyEmergencyAlertKind(alertItem, currentIncident);
      if (kind === 'AUTO_FALL' || kind === 'AUTO_GESTURE_SOS') {
        webAssistRef.current = null;
        if (webAssist) setAnsweringWebCall(false);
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
        if (isStale()) return;
      }
      if (incidentId && (!currentIncident || currentIncident.status === 'OPEN')) {
        const acknowledged = await incidentApi.acknowledgeIncident(incidentId).catch(() => null);
        if (acknowledged?.incidentId === incidentId) currentIncident = acknowledged;
        if (isStale()) return;
      }

      // Tìm phiên ASSIST khớp cả robotId và incidentId
      const sessions = checkedRing ? [checkedRing] : await mediaSessionApi.getSessions().catch(error => {
        if (webAssist) throw error;
        return [];
      });
      if (isStale()) return;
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

      const accept = async (expectedId: string) => {
        const accepted = await mediaSessionApi.acceptSession(expectedId);
        if (webAssist && accepted?.sessionId !== expectedId) {
          throw new Error('Phiên đàm thoại đã thay đổi. Vui lòng tải lại cảnh báo.');
        }
        return accepted;
      };
      // Nếu đã có phiên RINGING -> accept
      if (targetSession) {
        if (targetSession.state === 'RINGING') {
          try {
            targetSession = await accept(targetSession.sessionId);
          } catch (accErr) {
            if (webAssist) throw accErr;
            console.warn('Unable to accept existing media session.');
          }
        }
      } else {
        if (incoming) throw new Error('Cuộc gọi đã thay đổi. Hãy kiểm tra mục Khẩn cấp.');
        // Chưa có phiên -> Tạo phiên mới với mode 'ASSIST'
        try {
          targetSession = await mediaSessionApi.createSession({
            robotId: targetRobotId,
            incidentId,
            mode: 'ASSIST',
          });
          if (isStale()) return;
          if (targetSession && targetSession.state === 'RINGING') {
            targetSession = await accept(targetSession.sessionId);
          }
        } catch (createErr: any) {
          if (isStale()) return;
          console.warn('Unable to create media session.');
          Alert.alert(
            'Không thể mở phiên đàm thoại',
            userMessage(createErr, 'Robot chưa sẵn sàng nhận cuộc gọi hoặc thiếu quyền.')
          );
          return;
        }
      }

      if (isStale()) return;
      if (!targetSession?.sessionId) {
        Alert.alert('Lỗi phiên', 'Không thể khởi tạo hoặc tìm thấy phiên đàm thoại hợp lệ.');
        return;
      }

      // Lấy LiveKit join token trực tiếp từ BE (giữ Staff JWT ngoài WebView)
      let livekitUrl: string | undefined = undefined;
      let livekitToken: string | undefined = undefined;
      try {
        const joinRes = webAssist
          ? await waitForWebAssistCredentials({
              session: targetSession,
              robotId: targetRobotId,
              incidentId,
              accountId,
              getJoinToken: id => {
                if (isStale()) throw new Error('Phiên đã thay đổi.');
                return mediaSessionApi.getJoinToken(id);
              },
              signal: webAssist.signal,
              onWaiting: () => setWaitingForRobotStop(true),
            })
          : await mediaSessionApi.getJoinToken(targetSession.sessionId);
        if (isStale()) return;
        if (joinRes && joinRes.token) {
          livekitUrl = joinRes.url;
          livekitToken = joinRes.token;
        }
      } catch (tokenErr) {
        if (webAssist) throw tokenErr;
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

      if (currentIncident && currentIncident.incidentId === incidentId) upsertIncident(currentIncident);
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
      if (isStale()) return;
      console.warn('Unable to accept SOS call.');
      if (webAssist) {
        const message = err?.status === 409
          ? 'Robot đang có phiên đàm thoại khác hoặc đã có người tiếp nhận. Hãy tải lại cảnh báo.'
          : userMessage(err, 'Chưa thể kết nối với robot. Hãy thử vào lại đàm thoại.');
        Alert.alert('Chưa kết nối đàm thoại', message);
        return;
      }
      Alert.alert('Lỗi', userMessage(err, 'Không thể mở cuộc gọi và camera tới robot.'));
    } finally {
      if (!webAssist || webAssistRef.current === webAssist) {
        webAssistRef.current = null;
        if (webAssist) setAnsweringWebCall(false);
        setWaitingForRobotStop(false);
        setInFlightAlertId(null);
        fetchAlerts();
        fetchIncidents();
      }
    }
  };

  const upsertIncident = useCallback((updated: IncidentResponse) => {
    setLiveIncidents((prev) => {
      const idx = prev.findIndex((i) => i.incidentId === updated.incidentId);
      const next =
        idx === -1
          ? [updated, ...prev]
          : prev.map((item, i) => (i === idx ? preferLatestIncident(item, updated) : item));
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
      const accountAtStart = forAccountId ?? userAccountIdRef.current;
      const serverAtStart = apiClient.getBaseUrl();
      setIsLoadingIncidents(true);
      try {
        const page = await incidentApi.getIncidents({ page: 0, size });
        if (userAccountIdRef.current !== accountAtStart || apiClient.getBaseUrl() !== serverAtStart) return;
        const prevById = new Map(liveIncidentsRef.current.map((i) => [i.incidentId, i]));
        const result = (page?.content || []).map(next => preferLatestIncident(prevById.get(next.incidentId), next));
        const callId = activeCallRef.current?.incidentId;
        const currentCall = callId && prevById.get(callId);
        if (currentCall && !result.some(row => row.incidentId === callId)) result.push(currentCall);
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
          const isAdminActor =
            (currentUser?.role || '').toUpperCase().replace(/^ROLE_/, '') === 'ADMIN';
          const myInProgress = actorAccountId
            ? result.filter(
                (inc) =>
                  inc.status === 'IN_PROGRESS' &&
                  (inc.confirmedByAccountId === actorAccountId ||
                    inc.sosResponderAccountId === actorAccountId ||
                    inc.acknowledgedByAccountId === actorAccountId)
              )
            : [];
          const autoIncident =
            myInProgress.length === 1
              ? myInProgress[0]
              : pickAutoFocusedSosIncident({
                  incidents: result,
                  actorAccountId,
                  isAdmin: isAdminActor,
                });
          if (autoIncident) {
            setActiveSosIncident(
              {
                incidentId: autoIncident.incidentId,
                incidentType: autoIncident.incidentType,
                alertKind: String(autoIncident.incidentType || '').toUpperCase().includes('FALL')
                  ? 'AUTO_FALL'
                  : 'BUTTON_SOS',
                status: autoIncident.status,
                mapId: autoIncident.mapId,
                confirmedAt: autoIncident.confirmedAt
                  ? Date.parse(autoIncident.confirmedAt) || undefined
                  : undefined,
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
    const version = ++alertRequestVersion.current;
    const account = forAccountId ?? userAccountIdRef.current;
    const server = apiClient.getBaseUrl();
    const isCurrent = () => version === alertRequestVersion.current &&
      userAccountIdRef.current === account && apiClient.getBaseUrl() === server;
    setIsLoadingAlerts(true);
    try {
      const page = await alertApi.getAlerts({ page: 0, size });
      if (!isCurrent()) return [];
      const content = page?.content || [];
      saveZoneAlerts(content);
      const result = content.filter(a => !isRestrictedIntrusion(a));
      liveAlertsRef.current = result;
      setLiveAlerts(result);
      lastAlertsFetchOkRef.current = true;
      setAlertsLoadFailed(false);
      return result;
    } catch {
      lastAlertsFetchOkRef.current = false;
      if (isCurrent()) setAlertsLoadFailed(true);
      return [];
    } finally {
      if (isCurrent()) setIsLoadingAlerts(false);
    }
  }, [saveZoneAlerts]);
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
  const [webRings, setWebRings] = useState<{ scope: string; sessions: MediaSessionResponse[] } | null>(null);
  const [incomingWebSession, setIncomingWebSession] = useState<MediaSessionResponse | null>(null);
  const prevAccountScopeRef = useRef<string | undefined>(currentAccountKey);

  useEffect(() => {
    if (prevAccountScopeRef.current === currentAccountKey) return;
    prevAccountScopeRef.current = currentAccountKey;
    setCompleteTarget(null);
    setCompleteNote('');
    setCompleteNoteError(null);
    setDecisionInFlightIncidentId(null);
    promptedAlertIdsRef.current.clear();
    promptedSessionIdsRef.current.clear();
    resolvingPopupAlertIdsRef.current.clear();
    missingAlertJobIdsRef.current.clear();
    missingAlertDeliveryIdsRef.current.clear();
    setMissingAlertJobIds({});
    setMissingAlertDeliveryIds({});
    setSosSubView('fb_feed');
    setSosFeedFilter('all');
    pendingAlertScrollKey.current = null;
    setExpandedEmergencyKey(null);
    setExpandedNoticeId(null);
    alertCardPositions.current = {};
    incidentLookupCooldownRef.current = {};
    liveAlertsRef.current = [];
    liveIncidentsRef.current = [];
    alertJobsByIdRef.current = {};
    alertDeliveriesByRequestIdRef.current = {};
    alertRequestVersion.current += 1;
    setAlertsLoadFailed(false);
    setIsLoadingAlerts(false);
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
      const requestedServer = apiClient.getBaseUrl();
      const sessions = await mediaSessionApi.getSessions();
      if (forAccountId && userAccountIdRef.current !== forAccountId) return;
      const srv = apiClient.getBaseUrl();
      if (srv !== requestedServer) return;
      const acct = forAccountId ?? userAccountIdRef.current;

      // Phục hồi ngữ cảnh phiên đã kết thúc thực sự trên BE cho SOS bấm nút (ASSIST) hoặc cảnh báo AI (MONITOR)
      for (const s of sessions || []) {
        if (s.state === 'ENDED' && s.incidentId && (Platform.OS !== 'web' || s.endReason !== 'STAFF_DECLINED') && !isNonVoluntaryEndReason(s.endReason)) {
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

      if (Platform.OS === 'web') {
        useWebAlertStore.setState({ sessionsUnavailable: !Array.isArray(sessions) });
        if (Array.isArray(sessions)) {
          setWebRings({ scope: deliveryScopeKey, sessions: sessions.filter(s => isWebSosRinging(s)) });
        }
        return;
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
            showSOSCallOpeningRef.current = true;
            setShowSOSCall(true);
          }
        }
      }
    } catch {
      if (Platform.OS === 'web' && userAccountIdRef.current === forAccountId) {
        useWebAlertStore.setState({ sessionsUnavailable: true });
      }
    }
  }, [getRobotIdFromAlert, recordCompletedCall, refreshSingleIncident, deliveryScopeKey]);

  const alertPollingPlan = getAlertPollingPlan({ isFocused, appState });
  const zoneShift = signedIn ? activeRestrictedAlertShift(currentUser, staffMe, rooms) : undefined;
  const intrusionScope = zoneShift ? deliveryScopeKey + ':' + zoneShift.shiftId : '';
  const sosHandoverScope = isSosDuty && signedIn ? deliveryScopeKey : '';
  const {
    alerts: sosAlerts,
    activeJobIds: activeSosHandoverJobIds,
    loaded: sosAlertsLoaded,
    refresh: refreshSosHandoverAlerts,
  } = useDeliverySosAlerts(
    sosHandoverScope,
    appState === 'active',
    currentServerUrl,
    token,
    currentUser?.accountId
  );
  const handoverAlerts = React.useMemo(() => {
    const merged = new Map<string, AlertResponse>();
    for (const alert of [...sosAlerts, ...liveAlerts]) {
      if (!isDeliverySosHandoverAlert(alert) || !alert.alertId) continue;
      if (alert.status !== 'OPEN' && alert.status !== 'ACKNOWLEDGED') continue;
      const jobId = (alert.dataJson?.job_id ?? alert.dataJson?.jobId) as unknown;
      if (typeof jobId !== 'string' || !jobId.trim()) continue;
      if (!alertRecipientsIncludesAccount(alert, currentUser?.accountId)) continue;
      merged.set(alert.alertId, alert);
    }
    return Array.from(merged.values());
  }, [sosAlerts, liveAlerts, currentUser?.accountId]);
  const shiftEndsAt = zoneShift?.endsAt;
  useEffect(() => {
    if (!shiftEndsAt) return;
    const timer = setTimeout(() => setNowMs(Date.now()), Math.max(0, Date.parse(shiftEndsAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [shiftEndsAt]);
  const {
    alerts: intrusions,
    error: intrusionError,
    loaded: intrusionsLoaded,
    refresh: refreshIntrusions,
    update: updateIntrusion,
  } = useRestrictedIntrusions(intrusionScope, alertPollingPlan.intervalMs);

  useEffect(() => {
    setInboxRestrictedAlerts(prev => prev?.scope === zoneInboxScope ? prev : null);
  }, [zoneInboxScope]);

  const mergedIntrusions = React.useMemo(() => {
    if (!zoneInboxScope) return [];
    const inbox = inboxRestrictedAlerts?.scope === zoneInboxScope ? inboxRestrictedAlerts.rows : [];
    return mergeRestrictedIntrusionLists(inbox, intrusions);
  }, [zoneInboxScope, intrusions, inboxRestrictedAlerts]);

  const handleUpdateIntrusion = useCallback(
    (updated: AlertResponse) => {
      updateIntrusion(updated);
      saveZoneAlerts([updated]);
    },
    [updateIntrusion, saveZoneAlerts]
  );

  const handleRefreshIntrusions = useCallback(async () => {
    await Promise.all([
      intrusionScope ? refreshIntrusions() : Promise.resolve(),
      fetchAlerts(userAccountIdRef.current, 60).then(() => undefined),
    ]);
  }, [intrusionScope, refreshIntrusions, fetchAlerts]);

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
        if (Platform.OS === 'web') useWebAlertStore.setState({ alertsUnavailable: !lastAlertsFetchOkRef.current });
        if (lastAlertsFetchOkRef.current && deliveryScopeKey) {
          setSosAlertsLoadedScope(deliveryScopeKey);
        }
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
        const openContent = openPage?.content || [];
        saveZoneAlerts(openContent);
        const openAlerts = openContent.filter(a => !isRestrictedIntrusion(a));
        const mergedAlerts = mergeBackgroundOpenAlerts(liveAlertsRef.current, openAlerts, 60);
        liveAlertsRef.current = mergedAlerts;
        setLiveAlerts(mergedAlerts);

        // Chỉ lấy thêm incidents khi thực sự có alert OPEN chưa có incident trong cache
        if (Platform.OS === 'web') useWebAlertStore.setState({ alertsUnavailable: false });
        const hasMissingIncident = openAlerts.some(
          (a) =>
            a.incidentId && !isBatteryAlert(a) &&
            !liveIncidentsRef.current.some((inc) => inc.incidentId === a.incidentId)
        );
        if (hasMissingIncident) {
          await fetchIncidents(accountAtStart, 20);
        }
        if (accountAtStart && userAccountIdRef.current !== accountAtStart) return;
        if (deliveryScopeKey) {
          setSosAlertsLoadedScope(deliveryScopeKey);
        }

        const hasActiveEmergencyOpen = openAlerts.some(
          (a) => !isDeliveryNotificationAlert(a) && !isDeliverySosHandoverAlert(a) && !isBatteryAlert(a)
        );
        const now = Date.now();
        if (hasActiveEmergencyOpen || showSOSCallRef.current || now - lastIdleMediaSessionPollAtRef.current >= 18_000) {
          lastIdleMediaSessionPollAtRef.current = now;
          await fetchMediaSessions(accountAtStart);
        }
      }
    } catch (err) {
        if (Platform.OS === 'web' && userAccountIdRef.current === accountAtStart) {
          useWebAlertStore.setState({ alertsUnavailable: true });
        }
        console.warn('Alert refresh failed.');
    } finally {
      isPollingRef.current = false;
    }
  }, [
    isSosDuty,
    isFocused,
    deliveryScopeKey,
    alertPollingPlan.mode,
    alertPollingPlan.pageSize,
    fetchIncidents,
    fetchAlerts,
    saveZoneAlerts,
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
    if (!isFocused || appState !== 'active') return;
    let timer: ReturnType<typeof setTimeout>;
    const updateClock = () => {
      const now = Date.now();
      setNowMs(now);
      timer = setTimeout(updateClock, 60_000 - now % 60_000);
    };
    updateClock();
    return () => clearTimeout(timer);
  }, [isFocused, appState]);

  // Nếu tài khoản đang là nhân viên bình thường (không trực SOS), dọn sạch mọi modal SOS nếu có
  useEffect(() => {
    if (isSosDuty) return;
    setExpandedEmergencyKey(null);
    setShowSOSCall(false);
    setShowSOSStream(false);
    setShowFallDetail(false);
    setFalseAlarmTarget(null);
    setCompleteTarget(null);
    setActiveCall(null);
  }, [isSosDuty]);

  // Polling normally closes ended sessions. Bound ringing even if the network drops.
  useEffect(() => {
    if (Platform.OS !== 'web' || !showSOSCall || !incomingWebSession) return;
    let disposed = false;
    const started = Date.now();
    const close = () => {
      if (!disposed) setShowSOSCall(false);
    };
    let timer = setTimeout(close, 60_000);
    void mediaSessionApi.getConfiguration().then(config => {
      const seconds = config?.ringTimeoutSec;
      if (disposed || !seconds || !Number.isFinite(seconds) || seconds <= 0) return;
      const created = Date.parse(incomingWebSession.createdAt ?? '');
      const deadline = (Number.isFinite(created) ? Math.min(started, created) : started) + seconds * 1000;
      clearTimeout(timer);
      timer = setTimeout(close, Math.max(0, deadline - Date.now()));
    }).catch(() => {});
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [showSOSCall, incomingWebSession]);

  // Join independently arriving alerts, incidents and sessions. A medical alert can
  // remain OPEN after a decline or timeout, so only a fresh RINGING session rings.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const accountId = currentUser?.accountId;
    if (!isSosDuty || !signedIn || !accountId || webRings?.scope !== deliveryScopeKey) {
      if (showSOSCall) setShowSOSCall(false);
      return;
    }
    if (showSOSCall) {
      const incident = liveIncidents.find(i => i.incidentId === incomingWebSession?.incidentId);
      if (!incomingWebSession || !selectedAlert ||
          !webRings.sessions.some(s => isWebSosRinging(s, incomingWebSession)) ||
          (incident && !matchesWebSosResponder(incomingWebSession, selectedAlert, incident, accountId))) {
        setShowSOSCall(false);
      }
      return;
    }
    if (appState !== 'active' || activeCall || falseAlarmTarget || completeTarget ||
        showFallDetail || showSOSStream || inFlightAlertIdRef.current) return;
    for (const session of webRings.sessions) {
      if (!session.incidentId || promptedSessionIdsRef.current.has(session.sessionId) ||
          !isWebSosRinging(session)) continue;
      const id = session.incidentId;
      const incident = liveIncidents.find(i => i.incidentId === id);
      if (!incident) {
        if (liveAlerts.some(a => a.incidentId === id) && !resolvingPopupAlertIdsRef.current.has(id) &&
            Date.now() - (incidentLookupCooldownRef.current[id] || 0) >= 5000) {
          incidentLookupCooldownRef.current[id] = Date.now();
          resolvingPopupAlertIdsRef.current.add(id);
          void refreshSingleIncident(id).finally(() => resolvingPopupAlertIdsRef.current.delete(id));
        }
        continue;
      }
      const alert = liveAlerts.find(a => a.incidentId === id && matchesWebSosResponder(session, a, incident, accountId));
      if (!alert) continue;
      promptedSessionIdsRef.current.add(session.sessionId);
      promptedAlertIdsRef.current.add(alert.alertId);
      showSOSCallOpeningRef.current = true;
      setIncomingWebSession(session);
      setSelectedAlert(alert);
      setShowSOSCall(true);
      return;
    }
  }, [webRings, deliveryScopeKey, signedIn, isSosDuty, currentUser?.accountId, appState, liveAlerts,
    liveIncidents, refreshSingleIncident, activeCall, falseAlarmTarget, completeTarget, showFallDetail,
    showSOSStream, showSOSCall, selectedAlert, incomingWebSession, inFlightAlertId]);

  // Tự động mở màn hình cảnh báo nếu có sự cố SOS, Té ngã hoặc SOS tự động mới phát sinh (CHỈ khi trực SOS)
  useEffect(() => {
    if (!isSosDuty) return;
    if (Platform.OS === 'web' && showSOSCallOpeningRef.current) return;
    const candidate = pickNextUrgentAlertToPrompt({
      alerts: Platform.OS !== 'web' ? liveAlerts : liveAlerts.filter(alert => {
        const linked = liveIncidents.find(i => i.incidentId === alert.incidentId);
        return classifyEmergencyAlertKind(alert, linked) !== 'BUTTON_SOS' ||
          needsIncidentLookupForSosClassification(alert, linked);
      }),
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
      showSOSCallOpeningRef.current = true;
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
          setExpandedEmergencyKey(`incident:${outcome.record.incidentId}`);
          setSosSubView('emergency');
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
          setExpandedEmergencyKey(`incident:${activeContext.incidentId}`);
          setSosSubView('emergency');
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
      if (inFlightDecisionSetRef.current.has(incidentId)) return;
      const server = apiClient.getBaseUrl();
      const actorId = userAccountIdRef.current;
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

      if (apiClient.getBaseUrl() !== server || userAccountIdRef.current !== actorId) return;
      if (res.ok && res.incident?.incidentId === incidentId && res.incident.status === 'IN_PROGRESS') {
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
        setExpandedEmergencyKey(`incident:${incidentId}`);
        setSosSubView('emergency');
        void fetchAlerts(actorId);
        if (activeCallRef.current?.incidentId !== incidentId) {
          Alert.alert('Đã xác nhận sự cố', 'Mở bản đồ để xem đường đi và xác nhận kết thúc sau khi hỗ trợ.');
        }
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
            'Phiên xem trước đã kết thúc. Mở lại camera để xác nhận té ngã khi còn hình ảnh trực tiếp.',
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
      if (activeCallRef.current?.incidentId === incident.incidentId) {
        // Keep audio/video live while composing. Cancelling must not hang up the call.
        setFalseAlarmNote('');
        setFalseAlarmNoteError(null);
        setFalseAlarmTarget({ incident, alertItem });
        return;
      }
      const hadOtherModal = Boolean(showFallDetailRef.current || showSOSCallRef.current);
      setShowFallDetail(false);
      setShowSOSCall(false);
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
    if (inFlightDecisionSetRef.current.has(incidentId)) return;
    const srv = apiClient.getBaseUrl();
    const acct = userAccountIdRef.current;
    const callAtSubmit = activeCallRef.current;
    const latest = liveIncidentsRef.current.find(i => i.incidentId === incidentId) ?? incident;
    const perm = canActOnSosDecision(latest, currentUser);
    if (!perm.allowed || latest.status === 'IN_PROGRESS') {
      setFalseAlarmNoteError(perm.reason || 'Sự cố đã được xác nhận. Hãy kiểm tra lại trạng thái.');
      return;
    }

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
      clearRouteForIncident: (id) => invalidateRouteForIncident(id, srv, acct),
    });

    setDecisionInFlightIncidentId((cur) => (cur === incidentId ? null : cur));

    if (apiClient.getBaseUrl() !== srv || userAccountIdRef.current !== acct) return;
    if (res.ok && res.incident?.incidentId === incidentId && res.incident.status === 'FALSE_ALARM') {
      if (callAtSubmit?.incidentId === incidentId && activeCallRef.current === callAtSubmit) {
        leaveIncidentCall(callAtSubmit);
        setActiveCall(null);
      }
      upsertIncident(res.incident);
      clearCompletedCall(incidentId, srv, acct);
      clearActiveSosIncident(incidentId, srv, acct);
      setFalseAlarmTarget(null);
      setFalseAlarmNote('');
      await Promise.all([fetchIncidents(), fetchAlerts()]);
      Alert.alert('Đã báo nhầm', 'Đã lưu lý do và kết thúc xử lý sự cố.');
    } else {
      await Promise.all([fetchIncidents(), fetchAlerts()]);
      setFalseAlarmNoteError(
        userMessage(res.error, 'Không thể gửi báo nhầm. Đã làm mới trạng thái sự cố từ máy chủ.')
      );
    }
  }, [
    falseAlarmTarget,
    falseAlarmNote,
    currentUser,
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

  const completionUi = getMapSosCompletionUiState({
    incident: completeTarget?.incident,
    actor: currentUser,
    fallbackAlertKind: completeTarget ? classifyEmergencyAlertKind(completeTarget.alertItem) : null,
  });

  const completeFromAlert = useCallback(async (incident: IncidentResponse, retryOnly: boolean) => {
    const { incidentId } = incident;
    if (inFlightDecisionSetRef.current.has(incidentId)) return;
    const srv = currentServerUrl;
    const acct = currentAccountKey;
    const isCurrent = () => apiClient.getBaseUrl() === srv && userAccountIdRef.current === acct;
    const request = {
      incidentId,
      currentIncident: incident,
      actor: currentUser,
      isCurrent,
      inFlightIncidentIds: inFlightDecisionSetRef.current,
      closeIncident: (id: string) => incidentApi.closeIncident(id),
      refreshIncident: (id: string) => incidentApi.getIncidentDetail(id),
      clearRouteForIncident: (id: string) => invalidateRouteForIncident(id, srv, acct),
      clearCompletedCall: (id: string) => clearCompletedCall(id, srv, acct),
    };
    setCompleteNoteError(null);
    setDecisionInFlightIncidentId(incidentId);
    const res = retryOnly
      ? await submitSosCloseRetry(request)
      : await submitSosCompleteDecision({
          ...request,
          resolutionNote: completeNote,
          resolveIncident: (id, note) => incidentApi.resolveIncident(id, note),
        });
    if (!isCurrent()) return;
    setDecisionInFlightIncidentId(cur => cur === incidentId ? null : cur);
    if (res.outcomeKind === 'IN_FLIGHT') return;
    if (res.incident) upsertIncident(res.incident);
    void Promise.all([fetchIncidents(), fetchAlerts()]);

    const pendingClose = res.incident?.status === 'RESOLVED';
    if (res.closed || pendingClose || res.outcomeKind === 'FALSE_ALARM') {
      clearActiveSosIncident(incidentId, srv, acct);
      setCompleteTarget(null);
      setCompleteNote('');
      const canRetry = pendingClose && canActOnSosCompletion(res.incident, currentUser).canClose;
      const message = userMessage(res.error, canRetry
        ? 'Sự cố đã được giải quyết. Chỉ cần thử lại bước đóng.'
        : 'Hãy kiểm tra lại nhân viên phụ trách.');
      setCallFeedbackByIncident(prev => {
        const next = { ...prev };
        if (canRetry) next[incidentId] = message;
        else delete next[incidentId];
        return next;
      });
      if (pendingClose) {
        Alert.alert(canRetry ? 'Sự cố đang chờ đóng' : 'Quyền xử lý đã thay đổi', message);
      } else if (res.outcomeKind === 'FALSE_ALARM') {
        Alert.alert('Sự cố đã được đánh dấu báo nhầm');
      } else {
        Alert.alert(res.outcomeKind === 'ALREADY_CLOSED' ? 'Sự cố đã được đóng trước đó' : 'Đã đóng sự cố');
      }
      return;
    }

    const message = userMessage(res.error, 'Chưa thể kết thúc sự cố. Vui lòng thử lại.');
    if (retryOnly || (res.incident && !canActOnSosCompletion(res.incident, currentUser).canResolve)) {
      setCompleteTarget(null);
      Alert.alert('Chưa đóng được sự cố', message);
    } else {
      setCompleteNoteError(message);
    }
  }, [currentServerUrl, currentAccountKey, currentUser, completeNote, invalidateRouteForIncident,
    clearCompletedCall, clearActiveSosIncident, upsertIncident, fetchIncidents, fetchAlerts]);

  const handleOpenCompleteSosModal = useCallback(
    (incident: IncidentResponse, alertItem: AlertResponse) => {
      const perm = canActOnSosCompletion(incident, currentUser);
      if (perm.isAlreadyClosed) {
        Alert.alert('Sự cố đã đóng', 'Sự cố này đã được đóng trước đó.');
        void refreshSingleIncident(incident.incidentId);
        return;
      }
      if (perm.stage === 'RETRY_CLOSE_ONLY' && perm.allowed) {
        void completeFromAlert(incident, true);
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
      setCompleteNote(incident.resolutionNote || '');
      setCompleteNoteError(null);
      scheduleAfterModalDismiss(() => {
        setCompleteTarget({ incident, alertItem });
      }, hadOtherModal);
    },
    [currentUser, refreshSingleIncident, completeFromAlert, scheduleAfterModalDismiss]
  );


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
  const { emergencies, notices, all: displayAlerts } = React.useMemo(
    () => partitionSosInbox(
      liveAlerts.filter(a => !isDeliveryNotificationAlert(a) && !isDeliverySosHandoverAlert(a)),
      liveIncidents
    ), [liveAlerts, liveIncidents]
  );
  const emergencyCards = React.useMemo(() => {
    const incidents = new Map(liveIncidents.map(incident => [incident.incidentId.toLowerCase(), incident]));
    return emergencies.map(alertItem => {
      const linkedIncident = alertItem.incidentId ? incidents.get(alertItem.incidentId.toLowerCase()) : undefined;
      const alertKind = classifyEmergencyAlertKind(alertItem, linkedIncident);
      const summaryStatus = emergencySummaryStatus(alertItem.status, linkedIncident?.status);
      const status = linkedIncident?.status || alertItem.status;
      const active = status === 'OPEN' || status === 'ACKNOWLEDGED' || status === 'IN_PROGRESS';
      const rank = status === 'OPEN' ? 0 : active ? 1 : 2;
      const timestamp = Date.parse(alertItem.createdAt || '') || 0;
      return { alertItem, linkedIncident, alertKind, summaryStatus, active, rank, timestamp };
    }).sort((a, b) => a.rank - b.rank || b.timestamp - a.timestamp || a.alertItem.alertId.localeCompare(b.alertItem.alertId));
  }, [emergencies, liveIncidents]);
  const activeAlertCount = emergencyCards.filter(card => card.active).length;

  useEffect(() => {
    if (!activeCall?.incidentId || !isSosDuty) return;
    const key = 'incident:' + activeCall.incidentId;
    pendingAlertScrollKey.current = key;
    setExpandedEmergencyKey(key);
    setSosSubView('emergency');
    if (activeCall.alertId) markBellKeysRead([buildSosReadKey(activeCall.alertId)]);
  }, [activeCall?.incidentId, activeCall?.alertId, isSosDuty, markBellKeysRead]);

  const getAlertTitle = (alertItem?: AlertResponse | null, incident?: IncidentResponse | null) => {
    if (isBatteryAlert(alertItem)) return 'Cảnh báo pin robot';
    const kind = getAlertKind(alertItem, incident);
    if (kind === 'AUTO_FALL') {
      return 'Nghi ngờ té ngã';
    }
    if (kind === 'AUTO_GESTURE_SOS') {
      return 'Phát hiện tín hiệu SOS';
    }
    if (kind === 'BUTTON_SOS') {
      return 'Yêu cầu SOS từ robot';
    }
    const type = (incident?.incidentType || alertItem?.notificationType || '').toUpperCase();
    if (type.includes('SEIZURE')) {
      return 'Nghi ngờ chuyển động co giật';
    }
    return alertItem?.notificationType || 'Cảnh báo khẩn cấp';
  };

  const getAlertLocation = (alertItem?: AlertResponse | null) => {
    if (!alertItem) return 'Khu vực bệnh viện';
    const data = alertItem.dataJson || {};
    if (data.location) return userMessage(data.location, 'Khu vực bệnh viện');
    if (data.room) return userMessage(data.room, 'Khu vực bệnh viện');
    if (data.map_name) return userMessage(data.map_name, 'Khu vực bệnh viện');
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
      catalog?.robotNames[getRobotIdFromAlert(alertItem)?.toLowerCase() || ''] ||
      'Robot'
    );
  };

  const roomsByIdMap = React.useMemo(() => {
    const map: Record<string, (typeof rooms)[number]> = {};
    for (const r of rooms || []) {
      if (r?.roomId) map[r.roomId.toLowerCase()] = r;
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

  const fbDeliveryFeed = React.useMemo(
    () =>
      partitionFacebookDeliveryFeed({
        monthGroups: organizedDeliveryFeed.monthGroups,
        readKeys: bellReadKeys,
      }),
    [organizedDeliveryFeed.monthGroups, bellReadKeys]
  );

  const sosUnifiedFeed = React.useMemo(
    () =>
      buildSosUnifiedFacebookFeed({
        emergencyAlerts: notices,
        handoverAlerts,
        incidents: liveIncidents,
        deliveryItems: organizedDeliveryFeed.items,
        readKeys: bellReadKeys,
        filter: sosFeedFilter,
        nowMs,
      }),
    [notices, handoverAlerts, liveIncidents, organizedDeliveryFeed.items, bellReadKeys, sosFeedFilter, nowMs]
  );

  const activeIntrusions = React.useMemo(
    () => mergedIntrusions.filter(isRestrictedIntrusionActive),
    [mergedIntrusions]
  );
  const intrusionKeys = React.useMemo(
    () => activeIntrusions.map(a => 'zone:' + a.alertId),
    [activeIntrusions]
  );
  const unreadZoneIds = React.useMemo(
    () => new Set(activeIntrusions.filter(a => isRestrictedIntrusionUnread(a, bellReadKeys)).map(a => a.alertId)),
    [activeIntrusions, bellReadKeys]
  );
  const handleOpenRestrictedOnMap = useCallback(
    (targetAlert: AlertResponse) => {
      if (!targetAlert?.alertId) return;
      markBellKeysRead(['zone:' + targetAlert.alertId]);
      const marker = buildRestrictedMapMarker(targetAlert);
      setActiveRestrictedZone(marker, currentServerUrl, currentAccountKey);
      navigation.navigate('Home', {
        focusRestrictedAlertId: targetAlert.alertId,
        restrictedRequestNonce: Date.now(),
      });
    },
    [markBellKeysRead, setActiveRestrictedZone, currentServerUrl, currentAccountKey, navigation]
  );
  const bellCandidateIds = React.useMemo(
    () =>
      collectStaffBellCandidateIds({
        isSosDuty,
        organizedDeliveryItems: organizedDeliveryFeed.items,
        emergencyAlerts: displayAlerts,
      }).concat(intrusionKeys, handoverAlerts.map(a => buildDeliveryReadKey(a.alertId))),
    [isSosDuty, organizedDeliveryFeed.items, displayAlerts, intrusionKeys, handoverAlerts]
  );

  useEffect(() => {
    syncBellCandidates(bellCandidateIds);
  }, [bellCandidateIds, syncBellCandidates]);

  useEffect(() => {
    if (Platform.OS === 'web') return clearWebAlertState;
  }, [deliveryScopeKey, isSosDuty]);

  useEffect(() => {
    sosSignaledKeysRef.current = new Set();
    sosSourceHydratedRef.current = { alerts: false, intrusions: false, handover: false };
    setSosSignalStorageLoadedScope('');
    setSosAlertsLoadedScope('');

    if (!isSosDuty || !deliveryScopeKey) {
      stopSosAlertSignal();
      return;
    }

    preloadSosAlertAudio();

    let cancelled = false;
    void loadSosAlertSignaledKeys(deliveryScopeKey).then((keys) => {
      if (cancelled) return;
      const next = new Set<string>();
      for (const rawKey of keys) {
        const trimmed = typeof rawKey === 'string' ? rawKey.trim().toLowerCase() : '';
        if (trimmed) next.add(trimmed);
      }
      sosSignaledKeysRef.current = next;
      setSosSignalStorageLoadedScope(deliveryScopeKey);
    });

    return () => {
      cancelled = true;
      stopSosAlertSignal();
    };
  }, [isSosDuty, deliveryScopeKey]);

  useEffect(() => {
    if (isSosDuty && activeCall) {
      stopSosAlertSignal();
    }
  }, [isSosDuty, activeCall]);

  useEffect(() => {
    if (!intrusionScope) {
      sosSourceHydratedRef.current.intrusions = false;
    }
    if (!sosHandoverScope) {
      sosSourceHydratedRef.current.handover = false;
    }
  }, [intrusionScope, sosHandoverScope]);

  useEffect(() => {
    if (
      !isSosDuty ||
      appState !== 'active' ||
      !deliveryScopeKey ||
      sosSignalStorageLoadedScope !== deliveryScopeKey
    ) {
      return;
    }

    const workingSet = new Set<string>(sosSignaledKeysRef.current);
    const activeKeysNow = new Set<string>();
    let anyKeysChanged = false;
    let highestSeverity: SosAlertSignalSeverity | null = null;
    const arrivals: SosAlertSignalCandidate[] = [];
    const nowTimestamp = Date.now();

    const runSource = (
      source: 'alerts' | 'intrusions' | 'handover',
      candidates: ReturnType<typeof collectSosAlertSignalCandidates>
    ) => {
      for (const candidate of candidates) {
        const k = candidate.key.trim().toLowerCase();
        if (k) activeKeysNow.add(k);
      }
      const evalResult = evaluateSosAlertSignal({
        candidates,
        seenKeys: workingSet,
        sourceHydrated: sosSourceHydratedRef.current[source],
        nowMs: nowTimestamp,
      });
      sosSourceHydratedRef.current[source] = evalResult.nextSourceHydrated;

      if (evalResult.seenKeysChanged) {
        for (const k of evalResult.nextSeenKeys) {
          workingSet.add(k);
        }
        anyKeysChanged = true;
      }

      if (evalResult.shouldSignal && evalResult.highestSeverity) {
        arrivals.push(...evalResult.newlyArrived);
        if (highestSeverity !== 'emergency') {
          highestSeverity = evalResult.highestSeverity;
        }
      }
    };

    if (sosAlertsLoadedScope === deliveryScopeKey) {
      runSource(
        'alerts',
        collectSosAlertSignalCandidates({
          source: 'alerts',
          alerts: displayAlerts,
          incidents: liveIncidents,
        })
      );
    }

    if ((intrusionScope && intrusionsLoaded) || sosAlertsLoadedScope === deliveryScopeKey) {
      runSource(
        'intrusions',
        collectSosAlertSignalCandidates({
          source: 'intrusions',
          alerts: mergedIntrusions,
        })
      );
    }

    if (sosHandoverScope && sosAlertsLoaded) {
      runSource(
        'handover',
        collectSosAlertSignalCandidates({
          source: 'handover',
          alerts: handoverAlerts,
        })
      );
    }

    let cappedKeys: string[];
    if (workingSet.size > MAX_SOS_ALERT_SIGNALED_KEYS) {
      const allKeys = Array.from(workingSet);
      const active = allKeys.filter((k) => activeKeysNow.has(k));
      const inactive = allKeys.filter((k) => !activeKeysNow.has(k));
      cappedKeys =
        active.length >= MAX_SOS_ALERT_SIGNALED_KEYS
          ? active.slice(-MAX_SOS_ALERT_SIGNALED_KEYS)
          : [
              ...inactive.slice(-(MAX_SOS_ALERT_SIGNALED_KEYS - active.length)),
              ...active,
            ];
    } else {
      cappedKeys = Array.from(workingSet);
    }

    sosSignaledKeysRef.current = new Set(cappedKeys);

    if (anyKeysChanged) {
      void saveSosAlertSignaledKeys(deliveryScopeKey, cappedKeys);
    }

    const isSosModalOpening = showSOSCall || showSOSCallOpeningRef.current;
    if (Platform.OS === 'web') {
      const current = useWebAlertStore.getState().notice;
      if (current?.key && (!activeKeysNow.has(current.key) || bellReadKeys.includes(current.key))) {
        useWebAlertStore.setState({ notice: null });
      }
      const arrival = arrivals.find(item => item.severity === highestSeverity);
      if (arrival) {
        const alert = arrival.key.startsWith('sos:')
          ? displayAlerts.find(item => item.alertId === arrival.alertId) : undefined;
        const target = alert && emergencies.includes(alert) && (alert.incidentId
          ? `incident:${alert.incidentId}` : `alert:${alert.alertId}`);
        showWebNotice({
          kind: arrival.key.startsWith('zone:') ? 'notice' : arrival.severity, key: arrival.key,
          open: () => {
            if (target) {
              pendingAlertScrollKey.current = target;
              setExpandedEmergencyKey(target);
              setSosSubView('emergency');
            } else {
              setExpandedNoticeId(alert?.alertId || null);
              setSosFeedFilter(arrival.key.startsWith('zone:') ? 'zone' : 'all');
              setSosSubView('fb_feed');
            }
          },
        });
      }
    }
    if (highestSeverity && !isSosModalOpening) {
      void triggerSosAlertSignal(highestSeverity, { suppressAudio: Boolean(activeCall) });
    }
  }, [
    isSosDuty,
    appState,
    deliveryScopeKey,
    sosSignalStorageLoadedScope,
    sosAlertsLoadedScope,
    intrusionScope,
    sosHandoverScope,
    intrusionsLoaded,
    sosAlertsLoaded,
    displayAlerts,
    emergencies,
    bellReadKeys,
    liveIncidents,
    mergedIntrusions,
    handoverAlerts,
    showSOSCall,
    activeCall,
  ]);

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
  }, [isSosDuty, sosSubView, expandedEmergencyKey, isFocused]);

  const refreshNormalDeliveryFeed = useCallback(async () => {
    setIsManualRefreshingDelivery(true);
    const acct = userAccountIdRef.current;
    try {
      setNowMs(Date.now());
      const [freshAlerts] = await Promise.all([
        fetchAlerts(acct, 100),
        syncDeliveryNotifications().catch(() => []),
        useStaffProfileStore.getState().ensureLoaded(true),
        useSosDutyStore.getState().ensureRoomsLoaded(true),
      ]);
      if (acct && userAccountIdRef.current !== acct) return;
      await syncDeliveryProgressDetails(freshAlerts, acct);
    } finally {
      setIsManualRefreshingDelivery(false);
    }
  }, [fetchAlerts, syncDeliveryNotifications, syncDeliveryProgressDetails]);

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
          item.lockReason || 'Đơn giao nhận này đã khóa. Bạn có thể kiểm tra trạng thái trong mục Nhiệm vụ.'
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
      if (entry.handoverJobId && sosHandoverScope) {
        setOpenHandover({ scope: sosHandoverScope, jobId: entry.handoverJobId });
        return;
      }
      if (entry.kind === 'DELIVERY' && entry.deliveryItem) {
        handleOpenDeliveryOrderFromNotification(entry.deliveryItem);
        return;
      }
      setExpandedNoticeId(prev => prev === entry.alertId ? null : entry.alertId);
    },
    [markBellKeysRead, handleOpenDeliveryOrderFromNotification, sosHandoverScope]
  );

  const handleLockStaleDeliveryNotification = useCallback(
    (item: OrganizedDeliveryNotificationItem) => {
      const displayName = item.itemName || item.title;
      Alert.alert(
        'Khóa lệnh nhận hàng treo',
        `Khóa thông báo của "${displayName}"? Sau khi khóa, bạn sẽ không thể nhận hàng từ thông báo này.`,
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

  const renderFacebookDeliveryRow = (
    item: OrganizedDeliveryNotificationItem,
    unread: boolean,
    options?: { pinned?: boolean; timeLabel?: string }
  ) => {
    const job = item.jobId ? mergedDeliveryJobsById[item.jobId.toLowerCase()] : undefined;
    const delivery = item.serviceRequestId ? mergedDeliveriesByRequestId[item.serviceRequestId.toLowerCase()] : undefined;
    const endpointId = delivery?.resolvedDeliveryEndpointId || delivery?.deliveryEndpointId || job?.inputJson?.delivery_endpoint_id;
    const endpoint = typeof endpointId === 'string' ? catalog?.endpoints[endpointId.toLowerCase()] : undefined;
    const roomId = endpoint?.roomId || delivery?.deliveryRoomId;
    const destination = (roomId ? roomsByIdMap[roomId.toLowerCase()]?.roomName : undefined) || endpoint?.endpointName;
    const robotCode = getAlertRobot(item.alert);
    const robot = (job?.robotId ? catalog?.robotNames[job.robotId.toLowerCase()] : undefined)
      || (item.alert && robotCode !== 'Robot' ? robotCode : undefined);
    return (
      <DeliveryNoticeRow key={item.orderKey} item={item} unread={unread} pinned={options?.pinned}
        time={options?.timeLabel || formatFacebookRelativeTime(item.createdAt, nowMs)}
        destination={destination} robot={robot} busy={busyDeliveryAlertId === item.alertId}
        onOpen={() => handleOpenDeliveryOrderFromNotification(item)}
        onFinish={() => { void handleCompleteDeliveryOrderFromNotification(item); }}
        onLock={() => handleLockStaleDeliveryNotification(item)}
      />
    );
  };

  const renderNoticeActions = (alert: AlertResponse) => {
    const pending = inFlightAlertId === alert.alertId || resolvingAlertId === alert.alertId;
    const isBattery = isBatteryAlert(alert);
    const action = alert.status === 'OPEN'
      ? { title: isBattery ? 'Ghi nhận cảnh báo pin' : 'Tiếp nhận cảnh báo', run: handleAcknowledgeAlert }
      : alert.status === 'ACKNOWLEDGED'
      ? { title: 'Đánh dấu đã giải quyết', run: handleResolveAlert }
      : alert.status === 'RESOLVED' && (isBattery || !alert.incidentId)
      ? { title: 'Đóng cảnh báo', run: handleCloseAlert }
      : null;
    if (!action) return null;
    return (
      <TouchableOpacity accessibilityRole="button" style={styles.outlineResolveBtn}
        disabled={pending} onPress={() => void action.run(alert)}>
        {pending ? <ActivityIndicator color={Colors.primary} /> : <>
          <Check size={16} color={Colors.primary} />
          <Text style={styles.outlineResolveBtnText}>{action.title}</Text>
        </>}
      </TouchableOpacity>
    );
  };

  const renderSosNotification = (entry: SosFacebookFeedEntry, time: string) => {
    if (entry.kind === 'DELIVERY' && entry.deliveryItem) {
      return renderFacebookDeliveryRow(entry.deliveryItem, entry.isUnread, { timeLabel: time });
    }
    const item = entry.alertItem;
    const expanded = item && expandedNoticeId === item.alertId;
    const isBattery = isBatteryAlert(item);
    const percent = item?.dataJson?.batteryPercent ?? item?.dataJson?.battery_percent ?? item?.dataJson?.battery;
    const Icon = entry.handoverJobId ? PackageCheck : isBattery ? BatteryLow : ShieldAlert;
    const color = entry.handoverJobId ? '#116B76' : entry.isUnread || entry.isActiveEmergency ? (isBattery ? '#92400E' : '#B91C1C') : '#475569';
    const backgroundColor = entry.handoverJobId ? '#DDF5F1' : entry.isUnread ? (isBattery ? '#FEF3C7' : '#FEE2E2') : '#F1F5F9';
    return (
      <View>
        <TouchableOpacity style={[styles.fbNotifRow, entry.isUnread && styles.fbNotifRowUnread]}
          accessibilityState={item ? { expanded: Boolean(expanded) } : undefined}
          accessibilityRole="button" onPress={() => handlePressSosFeedEntry(entry)} activeOpacity={0.82}>
          <View style={[styles.fbAvatarCircle, { backgroundColor }]}>
            <Icon size={23} color={color} />
          </View>
          <View style={styles.fbRowContent}>
            <Text style={styles.fbBoldSpan}>{item ? getAlertTitle(item, entry.linkedIncident) : entry.title}</Text>
            <Text style={styles.fbMessageText} numberOfLines={2}>
              {entry.alertItem ? [getAlertLocation(entry.alertItem), getAlertRobot(entry.alertItem)].filter(Boolean).join(' · ') : entry.subtitle}
            </Text>
            <View style={styles.fbMetaLine}>
              {!!time && <Text style={[styles.fbTimeText, entry.isUnread && styles.fbTimeTextUnread]}>{time}</Text>}
              <View style={[styles.fbInlineStatusPill, { backgroundColor }]}>
                <Text style={[styles.fbInlineStatusText, { color }]}>{entry.statusLabel}</Text>
              </View>
            </View>
            {!!entry.handoverJobId && (
              <View
                style={{
                  alignSelf: 'flex-start',
                  marginTop: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: '#0F766E',
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                  Xem chi tiết thu hồi
                </Text>
              </View>
            )}
          </View>
          {entry.isUnread && <View style={styles.fbUnreadDot} />}
        </TouchableOpacity>
        {expanded && item && <View style={{ padding: 14, gap: 8 }}>
          {isBattery && typeof percent === 'number' && percent >= 0 && percent <= 100 && (
            <Text style={styles.fallSubBadge}>Pin lúc cảnh báo {Math.round(percent)}%</Text>
          )}
          <Text style={styles.cardDesc}>{userMessage(item.message, entry.subtitle)}</Text>
          {renderNoticeActions(item)}
        </View>}
      </View>
    );
  };

  const refreshSosInbox = () => {
    if (sosSubView === 'fb_feed') {
      void refreshNormalDeliveryFeed();
    } else {
      void fetchAlerts(userAccountIdRef.current);
    }
    if (intrusionScope) void refreshIntrusions();
    if (sosHandoverScope) void refreshSosHandoverAlerts();
    void fetchIncidents(userAccountIdRef.current);
  };

  if (!isSosDuty) {
    return (
      <StaffDeliveryInbox
        key={deliveryScopeKey}
        accessibilityLabel="Thông báo nhận hàng"
        feed={organizedDeliveryFeed}
        unreadItems={fbDeliveryFeed.newItems}
        loadFailed={alertsLoadFailed}
        loading={isLoadingAlerts}
        refreshing={isManualRefreshingDelivery}
        onRefresh={() => void refreshNormalDeliveryFeed()}
        onMarkAllRead={() => {
          const keys = fbDeliveryFeed.newItems.flatMap(item =>
            [item.alertId, ...item.siblingAlertIds].map(buildDeliveryReadKey).filter(Boolean)
          );
          if (keys.length) markAllBellKeysRead(keys);
        }}
        renderRow={renderFacebookDeliveryRow}
      />
    );
  }

  return (
    <View style={styles.container}>
      <StaffHeader
        title="Cảnh báo"
        subtitle="Trực SOS"
        rightAction={<NotificationHeaderMenu refreshing={isLoadingAlerts || isLoadingIncidents || isManualRefreshingDelivery}
          unreadCount={sosUnifiedFeed.unreadCount + unreadZoneIds.size}
          onMarkAllRead={() => markAllBellKeysRead(bellCandidateIds)}
          onRefresh={refreshSosInbox} />}
      />

      {isFocused && appState === 'active' && openHandover && openHandover.scope === sosHandoverScope && (
          <MobileBottomSheet visible title="Thu hồi hàng" onClose={() => setOpenHandover(null)}>
            {({ onScroll }) => <ScrollView onScroll={onScroll} contentContainerStyle={{ padding: 16 }}>
              <DeliverySosHandoverCard
                key={openHandover.scope + openHandover.jobId}
                jobId={openHandover.jobId}
                robotNames={catalog?.robotNames}
                responderAccountId={currentUser?.accountId}
                onRecovered={() => { void refreshSosHandoverAlerts(); }}
              />
            </ScrollView>}
          </MobileBottomSheet>
      )}
      <SosInboxTabs value={sosSubView} onChange={setSosSubView}
        unread={sosUnifiedFeed.unreadCount + unreadZoneIds.size} waiting={activeAlertCount} />

      {sosSubView === 'fb_feed' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.fbScrollContent}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshingDelivery}
              onRefresh={refreshSosInbox}
              tintColor={Colors.primary}
              colors={[Colors.primary]}
            />
          }
        >
          {isFocused && appState === 'active' && sosFeedFilter !== 'zone' && sosHandoverScope && activeSosHandoverJobIds.length > 0 && (
            <View style={{ gap: 12, marginBottom: 12 }}>
              {activeSosHandoverJobIds.map((hJobId) => (
                <DeliverySosHandoverCard
                  key={`${sosHandoverScope}:feed:${hJobId}`}
                  robotNames={catalog?.robotNames}
                  jobId={hJobId}
                  responderAccountId={currentUser?.accountId}
                  onRecovered={() => { void refreshSosHandoverAlerts(); }}
                />
              ))}
            </View>
          )}
          {isFocused && appState === 'active' && <SosFeedFilter value={sosFeedFilter} onChange={setSosFeedFilter}
            counts={{ all: sosUnifiedFeed.totalCount + mergedIntrusions.length, unread: sosUnifiedFeed.unreadCount + unreadZoneIds.size,
              zone: mergedIntrusions.length, delivery: sosUnifiedFeed.deliveryCount }} />}

          {isFocused && appState === 'active' && (
            <SosNotificationTimeline
              key={zoneInboxScope + ':' + sosFeedFilter}
              feed={sosUnifiedFeed}
              nowMs={nowMs}
              renderEntry={renderSosNotification}
              alerts={sosFeedFilter === 'delivery' ? [] : mergedIntrusions}
              error={sosFeedFilter === 'delivery' ? undefined : intrusionError}
              onRefresh={handleRefreshIntrusions}
              onUpdate={handleUpdateIntrusion}
              onRead={id => markBellKeysRead(['zone:' + id])}
              onOpenRestrictedOnMap={handleOpenRestrictedOnMap}
              unreadIds={sosFeedFilter === 'unread' ? unreadZoneIds : undefined}
              emptyState={
                <View style={styles.emptyContainer}>
                  <View style={styles.emptyIconCircle}><Bell size={28} color={Colors.primary} /></View>
                  <Text style={styles.emptyTitle}>{alertsLoadFailed ? 'Chưa tải được thông báo' :
                    sosFeedFilter === 'unread' ? 'Đã đọc hết thông báo' : 'Chưa có thông báo'}</Text>
                  {alertsLoadFailed && <TouchableOpacity accessibilityRole="button" style={styles.emptyRefreshBtn}
                    onPress={refreshSosInbox}><Text style={styles.emptyRefreshText}>Thử lại</Text></TouchableOpacity>}
                </View>
              }
            />
          )}
        </ScrollView>
      ) : (
        <ScrollView
          ref={scrollViewRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          refreshControl={<RefreshControl refreshing={isLoadingAlerts} onRefresh={refreshSosInbox}
            tintColor={Colors.primary} colors={[Colors.primary]} />}
        >
        {emergencyCards.length > 0 ? (
          emergencyCards.map(({ alertItem, linkedIncident, alertKind, summaryStatus, active }) => {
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
            const isOpen =
              !isFinalClosedOrFalseAlarm && !isResolvedPendingClose && alertItem.status === 'OPEN';
            const cardKey = alertItem.incidentId ? `incident:${alertItem.incidentId}` : `alert:${alertItem.alertId}`;
            const expanded = expandedEmergencyKey === cardKey;
            const time = Date.parse(alertItem.createdAt || '');
            const reportedAt = Number.isFinite(time) ? new Date(time).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit',
              hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
            }) : '';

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
                  alertCardPositions.current[cardKey] = ev.nativeEvent.layout.y;
                }}
                style={[styles.emergencyCard, summaryStatus === 'Chờ tiếp nhận' && styles.emergencyCardUrgent]}
              >
                <EmergencyAlertSummary status={summaryStatus} urgent={active} battery={false}
                  title={getAlertTitle(alertItem, linkedIncident)} location={getAlertLocation(alertItem)} robot={getAlertRobot(alertItem)}
                  time={reportedAt}
                  expanded={expanded} onToggle={() => {
                    setExpandedEmergencyKey(expanded ? null : cardKey);
                    if (!expanded) markBellKeysRead([buildSosReadKey(alertItem.alertId)]);
                  }} />
                {expanded && <View style={styles.emergencyDetails}>
                  {isCameraViewOnly && (data.source || data.detection_kind) ? (
                    <Text style={styles.fallSubBadge}>
                      {data.source === 'PATROL_VISION_AI' ? 'Tuần tra tự động' :
                        data.source === 'CONTINUOUS_VISION_AI' ? 'Camera liên tục' : 'Cảnh báo tự động'}
                      {typeof data.confidence === 'number' ? ` · Độ tin cậy ${(data.confidence * 100).toFixed(1)}%` : ''}
                    </Text>
                  ) : null}

                <Text style={styles.cardDesc}>
                  {userMessage(
                    alertItem.message,
                    'Cảnh báo từ robot cần xác minh.'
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

                {!usesPostViewDecisionFlow && renderNoticeActions(alertItem)}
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
                              Đã giải quyết · Chờ đóng sự cố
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
                            onPress={() => void completeFromAlert(linkedIncident, true)}
                            activeOpacity={0.85}
                            disabled={isSubmittingDecision}
                          >
                            {isSubmittingDecision ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <>
                                <CheckCircle2 size={16} color="#FFFFFF" />
                                <Text style={styles.blueBtnText}>
                                  {isFall ? 'Thử đóng sự cố té ngã' : 'Thử đóng sự cố SOS'}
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
                                ? 'Đã xác nhận sự cố'
                                : 'Đã xác nhận yêu cầu SOS'}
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
                          accessibilityRole="button"
                          activeOpacity={0.85}
                        >
                          <Navigation size={17} color={Colors.primaryDark} />
                          <Text style={styles.viewRouteBtnText}>{isFall ? 'Vị trí té ngã' : 'Vị trí robot'} · Xem đường đi</Text>
                        </TouchableOpacity>

                        {callFeedback ? (
                          <View style={styles.sosNoticeBanner}>
                            <Clock size={14} color="#B45309" />
                            <Text style={styles.sosNoticeText}>{callFeedback}</Text>
                          </View>
                        ) : null}

                        {sosCompletionPerm?.allowed || isCameraViewOnly ? (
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
                                    <Text style={styles.blueBtnText}>{isFall ? 'Xác nhận kết thúc té ngã' : 'Xác nhận kết thúc SOS'}</Text>
                                  </>
                                )}
                              </TouchableOpacity>
                            ) : null}

                            {isCameraViewOnly ? (
                              <TouchableOpacity
                                style={[styles.tealBtn, { flex: 0.9 }]}
                                onPress={() => void openViewOnlyCameraForAlert(alertItem)}
                                activeOpacity={0.8}
                                disabled={inFlightAlertId === alertItem.alertId}
                              >
                                <Video size={15} color={Colors.textPrimary} />
                                <Text style={styles.tealBtnText}>Xem lại camera robot</Text>
                              </TouchableOpacity>
                            ) : null}
                          </View>
                        ) : null}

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
                                      {completedCall && isFall && sosPermission?.allowed ? 'Mở lại camera để xác nhận' : completedCall ? 'Xem lại camera robot' : 'Xem camera robot'}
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
                                style={styles.viewRouteBtn}
                                accessibilityRole="button"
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
                              {completedCall && (
                                <Text style={styles.sosDecisionHeader}>
                                  {isCameraViewOnly ? 'Đã kết thúc xem camera robot' : 'Cuộc gọi hỗ trợ đã kết thúc'}
                                </Text>
                              )}
                              {sosPermission?.allowed && fallActionState.helperMessage ? (                                <Text style={styles.sosPermissionHint}>
                                  {fallActionState.helperMessage}
                                </Text>
                              ) : null}
                              {sosPermission?.allowed ? (
                                <View style={styles.btnRow}>
                                  {fallActionState.canSubmitConfirmDirectly && <TouchableOpacity
                                    style={[styles.confirmSosBtn, (isSubmittingDecision || inFlightAlertId === alertItem.alertId) && { opacity: 0.6 }]}
                                    accessibilityRole="button"
                                    onPress={() => void handleConfirmRealSos(linkedIncident, { alertItem, alertKind })}
                                    disabled={isSubmittingDecision || inFlightAlertId === alertItem.alertId}
                                    activeOpacity={0.85}
                                  >
                                    {isSubmittingDecision ? <ActivityIndicator size="small" color="#FFFFFF" /> : <>
                                      <CheckCircle2 size={16} color="#FFFFFF" />
                                      <Text style={styles.confirmSosBtnText}>{fallActionState.primaryActionLabel}</Text>
                                    </>}
                                  </TouchableOpacity>}

                                  <TouchableOpacity
                                    style={[
                                      styles.falseAlarmBtn,
                                      !fallActionState.canSubmitConfirmDirectly && { flex: 1 },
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
                                Vào cuộc gọi để xác nhận SOS hoặc báo nhầm.
                              </Text>
                            </View>
                          )
                        )}

                        {!isCameraViewOnly && !completedCall && !isOpen && (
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

                </View>}
              </View>
            );
          })
        ) : isLoadingAlerts && !liveAlerts.length ? (
          <ActivityIndicator style={{ marginTop: 28 }} accessibilityLabel="Đang tải cảnh báo" color={Colors.primary} />
        ) : (
          <View style={styles.emptyContainer}>
            <View style={styles.emptyIconCircle}>
              <ShieldAlert size={28} color={Colors.textSecondary} />
            </View>
            <Text style={styles.emptyTitle}>{alertsLoadFailed ? 'Chưa tải được cảnh báo khẩn cấp' : 'Chưa có cảnh báo khẩn cấp'}</Text>
            <TouchableOpacity
              style={styles.emptyRefreshBtn}
              onPress={refreshSosInbox} accessibilityRole="button"
              activeOpacity={0.8}
            >
              <RefreshCw size={14} color={Colors.primary} />
              <Text style={styles.emptyRefreshText}>Cập nhật lại</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
      )}

      {(answeringWebCall || waitingForRobotStop) && !activeCall && (
        <Modal transparent visible onRequestClose={cancelWebAssist}>
          <View style={styles.falseAlarmBackdrop}>
            <View style={styles.sosNoticeBanner}>
              <ActivityIndicator size="small" color="#92400E" />
              <Text style={[styles.sosNoticeText, { fontSize: 14, lineHeight: 20 }]}>
                {waitingForRobotStop ? 'Đang chờ robot dừng để kết nối đàm thoại…' : 'Đang kết nối với robot…'}
              </Text>
              <TouchableOpacity accessibilityRole="button" onPress={cancelWebAssist} style={{ padding: 10 }}>
                <Text style={styles.emptyRefreshText}>Dừng chờ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}
      <SOSCallModal
        key={`sos-call-${modalEpoch}-${incomingWebSession?.sessionId ?? ''}`}
        visible={
          activeCall === null &&
          falseAlarmTarget === null &&
          completeTarget === null &&
          !showFallDetail &&
          showSOSCall
        }
        // Web acknowledges once in the guarded handler after checking the alert and account.
        alertId={Platform.OS === 'web' ? undefined : selectedAlert?.alertId}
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
                void handleAcceptSosCall(targetAlert, incomingWebSession ?? undefined);
              }
            }, hadSosCallModal && Platform.OS !== 'web');
          }
        }}
        onDecline={() => void handleDeclineSosCall()}
        onDismiss={() => setShowSOSCall(false)}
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
                void completeFromAlert(selectedIncident, true);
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
            robotName={(() => {
              if (!selectedAlert) return 'Robot';
              const label = getAlertRobot(selectedAlert);
              return /^robot\b/i.test(label) ? label : `Robot ${label}`;
            })()}
            onAcknowledge={() => {
              fetchAlerts();
              fetchIncidents();
            }}
          />
        );
      })()}

      {(() => {
        const activeCallIncident = activeCall?.incidentId
          ? liveIncidents.find((i) => i.incidentId === activeCall.incidentId) ||
            getLinkedIncidentForAlert(activeCall.alertItem)
          : undefined;
        const isFallCall = classifyEmergencyAlertKind(activeCall?.alertItem, activeCallIncident) === 'AUTO_FALL';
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
            confirmActionLabel="Xác nhận"
            confirmedStatusLabel={isFallCall ? 'Đã xác nhận té ngã' : 'Đã xác nhận SOS'}
            openMapActionLabel={isFallCall ? 'Vị trí té ngã' : 'Vị trí robot'}
            falseAlarmEditor={falseAlarmTarget && activeCallIncident?.incidentId === falseAlarmTarget.incident.incidentId ? (
              <View style={{ gap: 8 }}>
                <TextInput
                  accessibilityLabel="Lý do báo nhầm"
                  style={[styles.falseAlarmInput, { minHeight: 44, height: 44, marginTop: 0 }]}
                  placeholder="Nhập lý do báo nhầm"
                  placeholderTextColor="#64748B"
                  value={falseAlarmNote}
                  editable={!decisionInFlightIncidentId}
                  onChangeText={value => { setFalseAlarmNote(value); setFalseAlarmNoteError(null); }}
                />
                {falseAlarmNoteError && <Text accessibilityRole="alert" style={{ color: '#FECACA' }}>{falseAlarmNoteError}</Text>}
                <View style={styles.btnRow}>
                  <TouchableOpacity accessibilityRole="button" style={[styles.tealBtn, { flex: 1 }]}
                    disabled={!!decisionInFlightIncidentId} onPress={() => setFalseAlarmTarget(null)}>
                    <Text style={styles.tealBtnText}>Hủy</Text>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" style={[styles.falseAlarmSubmitBtn, { flex: 1.4 }]}
                    disabled={!!decisionInFlightIncidentId} onPress={handleSubmitFalseAlarm}>
                    <Text style={styles.falseAlarmSubmitBtnText}>Gửi báo nhầm</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : undefined}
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
                ? () => handleOpenFalseAlarmModal(activeCallIncident, activeCall.alertItem)
                : undefined
            }
            onOpenMapRouteWhileViewing={
              activeCallIncident?.status === 'IN_PROGRESS' && activeCall
                ? () => {
                    if (activeCallRef.current !== activeCall) return;
                    leaveIncidentCall(activeCall);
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
                      ? 'Nhập lý do báo nhầm sau khi kiểm tra hình ảnh.'
                      : 'Nhập lý do báo nhầm sau khi trao đổi với người gọi.'}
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

      <SosCompletionSheet
        key={`complete-sheet-${modalEpoch}`}
        visible={activeCall === null && falseAlarmTarget === null && completeTarget !== null}
        title={completionUi.sheetTitle}
        subtitle={completionUi.sheetSubtitle}
        placeholder={completionUi.defaultNotePlaceholder}
        submitLabel={completionUi.buttonLabel}
        quickNotes={completionUi.quickNotes}
        note={completeNote}
        error={completeNoteError}
        isSubmitting={Boolean(decisionInFlightIncidentId)}
        onChangeNote={(note) => {
          setCompleteNote(note);
          setCompleteNoteError(null);
        }}
        onClose={() => setCompleteTarget(null)}
        onSubmit={() => {
          if (completeTarget) void completeFromAlert(completeTarget.incident, false);
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  emergencyCard: { padding: 16, marginBottom: 12, borderRadius: 14, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  emergencyCardUrgent: { borderColor: '#DC9FA9', backgroundColor: '#FFFAFA' },
  emergencyDetails: { marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  scrollContent: {
    padding: Spacing.md,
    paddingBottom: 20,
  },
  pageHeader: {
    marginBottom: Spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pageTitle: {
    fontSize: 16, fontWeight: '700', color: Colors.textPrimary,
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
    borderWidth: 1,
    borderColor: '#EACBD3',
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
    minHeight: 48,
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  viewRouteBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primaryDark,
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
  flexOne: {
    flex: 1,
  },
  fbScrollContent: {
    paddingHorizontal: 16, paddingTop: 12, paddingBottom: 20,
  },
  fbCircleIconBtn: {
    width: 44, height: 44, borderRadius: 10, backgroundColor: Colors.surface,
    borderWidth: 1, borderColor: Colors.border, alignItems: 'center', justifyContent: 'center',
  },
  fbNotifRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 12,
    backgroundColor: Colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border,
  },
  fbNotifRowUnread: {
    backgroundColor: '#F0F8F8',
  },
  fbNotifRowLocked: {
    backgroundColor: '#F8FAFC',
  },
  fbAvatarWrap: {
    width: 36, flexShrink: 0,
  },
  fbAvatarCircle: {
    width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
  },
  fbRowContent: {
    flex: 1,
    gap: 5,
  },
  fbMessageText: {
    fontSize: 13, lineHeight: 18, color: Colors.textSecondary,
  },
  fbBoldSpan: {
    fontSize: 15, fontWeight: '700', color: Colors.textPrimary,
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
    color: Colors.textSecondary,
  },
  fbTimeTextUnread: {
    color: Colors.primary,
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
  fbUnreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.primary,
    flexShrink: 0,
  },

});
