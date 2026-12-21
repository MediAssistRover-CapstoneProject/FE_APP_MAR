import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ScrollView,
  Animated,
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Platform,
} from 'react-native';
import { Alert } from '../../components/common/AppAlert';
import { RouteProp, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Colors, Spacing, BorderRadius, Shadows, Typography } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { SwipeableOverlaySheet } from '../../components/common/SwipeableOverlaySheet';
import { robotApi, RobotPoseDto, RobotSnapshotResponse } from '../../api/modules/robot.api';
import {
  BATTERY_SSE_REFRESH_INTERVAL_MS,
  getMapPollingPlan,
  shouldFetchBatteryTelemetry,
  shouldFetchLocationHistoryFallback,
} from '../../api/pollingPolicy';
import { normalizeRobotPose } from '../../components/map/robotPose';
import { StaffRobotRealtimeStream } from '../../components/map/robotPoseStream';
import { formatRobotBatteryDisplay } from '../../components/map/robotBattery';
import { deliveryApi } from '../../api/modules/delivery.api';
import { scheduleApi } from '../../api/modules/schedule.api';
import { facilityApi } from '../../api/modules/facility.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { incidentApi } from '../../api/modules/incident.api';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { buildRestrictedMapMarker } from './restrictedIntrusionHelper';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import {
  RobotDto,
  RobotBatteryResponse,
  RobotBatteryPolicyStatus,
  DeliveryResponse,
  MapResponse,
  MapPresentationPublishedResponse,
  FloorResponse,
  EndpointResponse,
  RoomDto,
  ScheduleResponse,
  JobResponse,
  JobEventResponse,
  ZoneDto,
  IncidentResponse,
} from '../../api/types';
import { PatrolScheduleModal } from '../../components/patrol/PatrolScheduleModal';
import {
  OPEN_PATROL_JOB_STATUSES,
  formatBatteryPolicySummary,
} from './patrolScheduleHelper';
import { isPatrolJob } from './staffPatrolMissionHelper';
import { SOSCallModal } from '../../components/sos/SOSCallModal';
import { SOSStreamModal } from '../../components/sos/SOSStreamModal';
import { SosCompletionSheet } from '../../components/sos/SosCompletionSheet';
import { BackendHospitalMap } from '../../components/map/BackendHospitalMap';
import { BackendRobotMonitorModal } from '../../components/map/BackendRobotMonitorModal';
import {
  defaultReasonForRouteStatus,
  evaluateSosRouteAgainstMap,
  formatDestinationBasisLabel,
  formatDistanceFromCm,
  parseSosResponseRoute,
  resolveActiveMapAssetHash,
  SosRouteRequestGuard,
  SosRouteViewState,
} from '../../components/map/sosResponseRoute';
import {
  buildIncidentLocationSyncSignature,
  buildSosScopeKey,
  buildSosUserScopeKey,
  canActOnSosCompletion,
  getMapSosCompletionUiState,
  isTerminalIncidentStatus,
  pickAutoFocusedSosIncident,
  selectSosMapIncidentApiPlan,
  submitSosCloseRetry,
  submitSosCompleteDecision,
} from './sosDecision';
import {
  computeQueuePositions,
  formatJobStatusVi,
  formatServiceRequestStatusVi,
  resolveDeliveryRequestId,
  resolveMapJobEndpoints,
} from './deliveryQueueHelper';
import { MainTabParamList } from '../../types/navigation';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useSosContextStore } from '../../store/useSosContextStore';
import { JobClosePanel } from '../../components/delivery/JobClosePanel';
import { describeJobClose, needsCloseStatus } from './deliveryCancellation';
import { DeliverySosHandoverCard } from '../../components/delivery/DeliverySosHandoverCard';
import { useDeliverySosAlerts } from './useDeliverySosAlerts';
import { evaluateStaffSosDutyAccess } from './staffSosDuty';
import {
  BatteryCharging,
  Layers,
  LogOut,
  Settings,
  Video,
  Check,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  Clock,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  FileText,
  Pill,
  FlaskConical,
  Radio,
  RefreshCw,
  Calendar,
  Navigation,
  MapPin,
  Compass,
  Trash2,
  Send,
  UserCheck,
  Bot,
  ShieldAlert,
  X,
  Package,
} from 'lucide-react-native';

interface Room {
  id: string;
  name: string;
  row: number;
  col: number;
  bgColor?: string;
  color?: string;
  badge?: string;
  hasSOS?: boolean;
  isActive?: boolean;
}

const ROBOT_STATUS_LABELS: Record<RobotDto['status'], string> = {
  IDLE: 'Sẵn sàng nhận lệnh',
  BUSY: 'Đang di chuyển',
  OFFLINE: 'Ngoại tuyến',
  STARTING: 'Đang khởi động',
  EMERGENCY_STOP: 'Đã dừng khẩn cấp',
  ERROR: 'Robot báo lỗi',
  MAINTENANCE: 'Đang bảo trì',
  RETIRED: 'Ngừng hoạt động',
};

const LEGEND = [
  { color: '#10B981', label: 'Robot' },
  { color: '#3B82F6', label: 'Điểm đến' },
  { color: '#F59E0B', label: 'Đông người' },
  { color: '#EA580C', label: 'Chặn' },
  { color: '#EF4444', label: 'SOS' },
];

// ===== Helper chuyển đổi thông tin Job sang tên nhiệm vụ thân thiện =====
const getJobDisplayInfo = (
  job: JobResponse,
  epList: EndpointResponse[],
  delivery?: DeliveryResponse | null
) => {
  const input = job.inputJson || {};
  const {
    originName,
    destinationName,
    isEscort,
    isDelivery,
    itemTitle,
  } = resolveMapJobEndpoints(job, epList, delivery);

  let title = '';
  let category = '';
  let icon = '🚀';

  if (Array.isArray(input.checkpoints)) {
    icon = '🛡️';
    category = 'Tuần tra tự động';
    title = `Tuần tra ${input.checkpoints.length} điểm`;
  } else if (input.patrol_mission === true || input.patrol_mission === 'true' || typeof input.patrol_batch_id === 'string') {
    icon = '🛡️';
    category = 'Tuần tra khu vực';
    const stopIdx = Number(input.patrol_stop_index);
    const totalStops = Number(input.patrol_total_stops);
    const stopLabel = input.patrol_stop_label || destinationName;
    title =
      stopIdx > 0 && totalStops > 0
        ? `Tuần tra (${stopIdx}/${totalStops}): ${stopLabel}`
        : input.patrol_title || `Tuần tra đến ${stopLabel}`;
  } else if (isEscort) {
    icon = '🚶‍♂️';
    category = 'Dẫn đường bệnh nhân';
    title = `Dẫn đường đến ${destinationName}`;
  } else if (isDelivery) {
    icon = '📦';
    category = 'Vận chuyển y tế';
    title = itemTitle ? `${itemTitle} · Đến ${destinationName}` : `Vận chuyển đến ${destinationName}`;
  } else {
    icon = '🚀';
    category = 'Điều hướng robot';
    title = `Điều hướng đến ${destinationName}`;
  }

  // Mức độ ưu tiên
  let priorityLabel = 'Bình thường (P2)';
  if (job.priority >= 80) priorityLabel = 'Khẩn cấp (P1)';
  else if (job.priority < 40) priorityLabel = 'Thấp (P3)';

  return {
    icon,
    category,
    title,
    destinationName,
    originName,
    priorityLabel,
    isDelivery,
  };
};

export const MapScreen: React.FC = () => {
  const route = useRoute<RouteProp<MainTabParamList, 'Home'>>();
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList>>();
  const isFocused = useIsFocused();
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState);
    });
    return () => sub.remove();
  }, []);
  const [currentTime, setCurrentTime] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null);
  const [showRoomSheet, setShowRoomSheet] = useState(false);
  const [showQueueSheet, setShowQueueSheet] = useState(false);
  const [showTimelineSheet, setShowTimelineSheet] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showSOSCall, setShowSOSCall] = useState(false);
  const [showSOSStream, setShowSOSStream] = useState(false);
  const [showRobotMonitor, setShowRobotMonitor] = useState(false);
  const [showPatrolModal, setShowPatrolModal] = useState(false);
  const [patrolModalInitialTab, setPatrolModalInitialTab] = useState<'setup' | 'schedules' | 'live'>('setup');
  const [robotBatteryPolicy, setRobotBatteryPolicy] = useState<RobotBatteryPolicyStatus | null>(null);
  const [activeScheduleCount, setActiveScheduleCount] = useState<number>(0);
  const [isExpanded, setIsExpanded] = useState(true);

  // Animation values
  const sosAnim = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // Facility & Maps & Schedules state
  const [activeMap, setActiveMap] = useState<MapResponse | null>(null);
  const [activeFloor, setActiveFloor] = useState<FloorResponse | null>(null);
  const [availableMaps, setAvailableMaps] = useState<MapResponse[]>([]);
  const [mapImageMetadata, setMapImageMetadata] = useState<Record<string, any> | null>(null);
  const [mapPresentation, setMapPresentation] = useState<MapPresentationPublishedResponse | null>(null);
  const [backendFloors, setBackendFloors] = useState<FloorResponse[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointResponse[]>([]);
  const [backendZones, setBackendZones] = useState<ZoneDto[]>([]);
  const [backendRooms, setBackendRooms] = useState<RoomDto[]>([]);
  const [isLoadingFacility, setIsLoadingFacility] = useState(false);
  const [facilityError, setFacilityError] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);

  // Jobs & Dispatch state (Nhiệm vụ & Điều phối Robot)
  const [jobs, setJobs] = useState<JobResponse[]>([]);
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [selectedTimelineJob, setSelectedTimelineJob] = useState<JobResponse | null>(null);
  const [selectedTimelineDelivery, setSelectedTimelineDelivery] = useState<DeliveryResponse | null>(null);
  const [jobEvents, setJobEvents] = useState<JobEventResponse[]>([]);
  const [isLoadingJobEvents, setIsLoadingJobEvents] = useState(false);
  const [queueTab, setQueueTab] = useState<'jobs' | 'deliveries'>('jobs');
  const [isDispatching, setIsDispatching] = useState(false);
  const [dispatchMode, setDispatchMode] = useState<'NAV' | 'ESCORT'>('NAV');
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [cancellingRequestId, setCancellingRequestId] = useState<string | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const authToken = useAuthStore((state) => state.token);
  const currentUser = useAuthStore((state) => state.user);
  const currentAccountKey = currentUser?.accountId || currentUser?.username;
  const staffMe = useStaffProfileStore((state) => state.staffMe);
  const shifts = useStaffProfileStore((state) => state.shifts);
  const sosRooms = useSosDutyStore((state) => state.rooms);
  const canViewRobotCamera = useMemo(
    () =>
      evaluateStaffSosDutyAccess({
        user: currentUser,
        staffMe: staffMe?.account?.accountId === currentUser?.accountId ? staffMe : null,
        shifts: staffMe && staffMe.account?.accountId === currentUser?.accountId ? shifts : [],
        rooms: sosRooms,
      }).isSosDuty,
    [currentUser, staffMe, shifts, sosRooms]
  );

  useEffect(() => {
    if (!canViewRobotCamera && showRobotMonitor) {
      setShowRobotMonitor(false);
    }
  }, [canViewRobotCamera, showRobotMonitor]);
  const currentServerUrl = apiClient.getBaseUrl();
  const sosHandoverScope =
    canViewRobotCamera && authToken && currentUser?.accountId
      ? `${currentServerUrl}::${currentUser.accountId.toLowerCase()}`
      : '';
  const {
    activeJobIds: activeSosHandoverJobIds,
    refresh: refreshSosHandoverAlerts,
  } = useDeliverySosAlerts(
    sosHandoverScope,
    isFocused && appState === 'active',
    currentServerUrl,
    authToken,
    currentUser?.accountId
  );

  // Trạng thái tuyến đi bộ hỗ trợ SOS (từ phòng trực SOS -> vị trí SOS đã ghi nhận)
  const mapScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const mapCardRef = useRef<React.ComponentRef<typeof View>>(null);
  const [mapCardTop, setMapCardTop] = useState<number | null>(null);
  const [focusedSosIncidentId, setFocusedSosIncidentId] = useState<string | null>(null);
  const [focusedSosIncident, setFocusedSosIncident] = useState<IncidentResponse | null>(null);
  const [resolvedPendingCloseIncident, setResolvedPendingCloseIncident] =
    useState<IncidentResponse | null>(null);
  const [completionIncidentId, setCompletionIncidentId] = useState<string | null>(null);
  const [completeSosNote, setCompleteSosNote] = useState('');
  const [completeSosNoteError, setCompleteSosNoteError] = useState<string | null>(null);
  const [isCompletingSosOnMap, setIsCompletingSosOnMap] = useState(false);
  const [mapCompletionFeedback, setMapCompletionFeedback] = useState<string | null>(null);
  const [sosRouteState, setSosRouteState] = useState<SosRouteViewState>({ kind: 'IDLE' });
  const [sosRouteReloadTick, setSosRouteReloadTick] = useState(0);
  const sosRequestGuardRef = useRef(new SosRouteRequestGuard());
  const dismissedSosKeysRef = useRef<Set<string>>(new Set());
  const lastIncidentLocationSigRef = useRef<string>('');
  const focusedSosIncidentRef = useRef<IncidentResponse | null>(null);
  const inFlightMapSosDecisionRef = useRef<Set<string>>(new Set());

  const activeMapRef = useRef<MapResponse | null>(null);
  const availableMapsRef = useRef<MapResponse[]>([]);
  const mapPresentationRef = useRef<MapPresentationPublishedResponse | null>(null);
  const mapImageMetadataRef = useRef<Record<string, any> | null>(null);
  const accountKeyRef = useRef<string | undefined>(currentAccountKey);
  const serverUrlRef = useRef<string>(currentServerUrl);
  useEffect(() => {
    focusedSosIncidentRef.current = focusedSosIncident;
  }, [focusedSosIncident]);
  useEffect(() => {
    activeMapRef.current = activeMap;
  }, [activeMap]);
  useEffect(() => {
    availableMapsRef.current = availableMaps;
  }, [availableMaps]);
  useEffect(() => {
    mapPresentationRef.current = mapPresentation;
  }, [mapPresentation]);
  useEffect(() => {
    mapImageMetadataRef.current = mapImageMetadata;
  }, [mapImageMetadata]);
  useEffect(() => {
    accountKeyRef.current = currentAccountKey;
  }, [currentAccountKey]);
  useEffect(() => {
    serverUrlRef.current = currentServerUrl;
  }, [currentServerUrl]);

  const focusedSosScopeKey = focusedSosIncidentId
    ? buildSosScopeKey({
        serverUrl: currentServerUrl,
        accountId: currentAccountKey,
        incidentId: focusedSosIncidentId,
      })
    : '';
  const sosRouteInvalidationCounter = useSosContextStore((state) =>
    focusedSosScopeKey ? state.routeInvalidationCounterByScope[focusedSosScopeKey] || 0 : 0
  );
  const activeUserScopeKey = buildSosUserScopeKey({
    serverUrl: currentServerUrl,
    accountId: currentAccountKey,
  });
  const activeSosIncident = useSosContextStore(
    (state) => state.activeIncidentByUserScope[activeUserScopeKey] || null
  );
  const setActiveSosIncident = useSosContextStore((state) => state.setActiveSosIncident);
  const clearActiveSosIncident = useSosContextStore((state) => state.clearActiveSosIncident);
  const activeRestrictedZone = useSosContextStore(
    (state) => state.activeRestrictedByUserScope[activeUserScopeKey] || null
  );
  const setActiveRestrictedZone = useSosContextStore((state) => state.setActiveRestrictedZone);
  const clearActiveRestrictedZone = useSosContextStore((state) => state.clearActiveRestrictedZone);
  const clearCompletedCall = useSosContextStore((state) => state.clearCompletedCall);
  const invalidateRouteForIncident = useSosContextStore((state) => state.invalidateRouteForIncident);
  const [isResolvingRestrictedOnMap, setIsResolvingRestrictedOnMap] = useState(false);

  const handleSelectBackendEndpoint = useCallback((endpoint: EndpointResponse) => {
    setSelectedEndpointId(endpoint.endpointId);
    setSelectedRoom({
      id: endpoint.endpointId,
      name: endpoint.endpointName,
      row: 0,
      col: 0,
      badge: endpoint.endpointCode,
      color: '#2563EB',
    });
    setShowRoomSheet(true);
  }, []);

  const handleSelectBackendMap = useCallback(
    (map: MapResponse) => {
      setActiveMap(map);
      setActiveFloor(backendFloors.find((floor) => floor.floorId === map.floorId) || null);
      setSelectedEndpointId(null);
      setSelectedRoom(null);
      setShowRoomSheet(false);
      setShowMapPicker(false);
    },
    [backendFloors]
  );

  // Realtime clock
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const hh = now.getHours().toString().padStart(2, '0');
      const mm = now.getMinutes().toString().padStart(2, '0');
      const ss = now.getSeconds().toString().padStart(2, '0');
      setCurrentTime(`${hh}:${mm}:${ss}`);
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  // SOS pulse animation
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(sosAnim, { toValue: 1.35, duration: 800, useNativeDriver: true }),
        Animated.timing(sosAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [sosAnim]);

  // Blue active step pulse animation
  useEffect(() => {
    const activePulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.25, duration: 600, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
      ])
    );
    activePulse.start();
    return () => activePulse.stop();
  }, [pulseAnim]);

  const handleOpenRoomSheet = useCallback((room: Room) => {
    setSelectedRoom(room);
    setShowRoomSheet(true);
  }, []);

  const [robotData, setRobotData] = useState<RobotDto | null>(null);
  const [robotBattery, setRobotBattery] = useState<RobotBatteryResponse | null>(null);
  const [robotSnapshot, setRobotSnapshot] = useState<RobotSnapshotResponse | null>(null);
  const [robotPose, setRobotPose] = useState<RobotPoseDto | null>(null);
  const [isPoseLive, setIsPoseLive] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [poseEpoch, setPoseEpoch] = useState(0);
  const [isLoadingRobot, setIsLoadingRobot] = useState(false);
  const [deliveryRequests, setDeliveryRequests] = useState<DeliveryResponse[]>([]);
  const [isLoadingQueue, setIsLoadingQueue] = useState(false);
  const activeRobotIdRef = useRef<string | null>(null);
  const telemetryRequestSeqRef = useRef(0);
  const lastBatteryFetchRef = useRef<{ robotId: string; at: number } | null>(null);
  const lastSnapshotFetchRef = useRef<{ robotId: string; at: number } | null>(null);
  const lastHistoryFallbackRef = useRef<{ robotId: string; at: number } | null>(null);
  const realtimeStreamRef = useRef<StaffRobotRealtimeStream | null>(null);
  const wasTelemetryActiveRef = useRef(false);

  const fetchRobotPoseById = useCallback(
    async (robotId: string, options?: { forceBattery?: boolean }) => {
      activeRobotIdRef.current = robotId;
      const seq = ++telemetryRequestSeqRef.current;
      const requestStartedAtMs = Date.now();
      const shouldFetchBattery = shouldFetchBatteryTelemetry(
        lastBatteryFetchRef.current?.robotId === robotId ? lastBatteryFetchRef.current.at : null,
        requestStartedAtMs,
        Boolean(options?.forceBattery)
      );

      const snapshotPromise = robotApi.getRobotSnapshot(robotId);
      const batteryPromise = shouldFetchBattery
        ? robotApi.getRobotBattery(robotId)
        : Promise.resolve(null);

      const [snapshotResult, batteryResult] = await Promise.allSettled([
        snapshotPromise,
        batteryPromise,
      ]);

      if (activeRobotIdRef.current !== robotId || seq !== telemetryRequestSeqRef.current) return;

      if (shouldFetchBattery) {
        if (batteryResult.status === 'fulfilled' && batteryResult.value) {
          const bat = batteryResult.value;
          if (!bat.robotId || bat.robotId === robotId) {
            lastBatteryFetchRef.current = { robotId, at: Date.now() };
            setRobotBattery(bat);
          }
        } else if (batteryResult.status === 'rejected') {
          setRobotBattery((prev) => (prev?.robotId === robotId ? prev : null));
        }
      }

      const snapshotSucceeded = snapshotResult.status === 'fulfilled';
      if (snapshotSucceeded) {
        const snapshot = snapshotResult.value;
        lastSnapshotFetchRef.current = { robotId, at: Date.now() };

        const stream = realtimeStreamRef.current;
        if (stream) {
          const ordered = stream.applyHttpSnapshot(snapshot, requestStartedAtMs);
          if (!ordered) {
            return;
          }
          if (ordered.snapshot) {
            setRobotSnapshot(ordered.snapshot);
            if (ordered.snapshot.robot) {
              setRobotData(ordered.snapshot.robot);
            }
          }
          setPoseEpoch(ordered.poseEpoch);
          if (ordered.pose) {
            setRobotPose(ordered.pose);
            setIsPoseLive(ordered.isPoseLive);
            return;
          }
        } else {
          setRobotSnapshot(snapshot);
          if (snapshot?.robot) {
            setRobotData(snapshot.robot);
          }
          const pose = normalizeRobotPose(snapshot?.latestPose);
          if (pose) {
            setRobotPose(pose);
            setIsPoseLive(
              Boolean(snapshot?.mqttConnected && snapshot?.heartbeatFresh && pose.fresh !== false)
            );
            return;
          }
        }
      }

      const canRunHistoryFallback = shouldFetchLocationHistoryFallback(
        snapshotSucceeded,
        lastHistoryFallbackRef.current?.robotId === robotId
          ? lastHistoryFallbackRef.current.at
          : null,
        Date.now()
      );
      if (!canRunHistoryFallback) {
        if (snapshotSucceeded) {
          setIsPoseLive(false);
        }
        return;
      }

      try {
        lastHistoryFallbackRef.current = { robotId, at: Date.now() };
        const history = await robotApi.getRobotLocationHistory(robotId, 0, 1);
        if (activeRobotIdRef.current !== robotId || seq !== telemetryRequestSeqRef.current) return;
        const lastPose = normalizeRobotPose(history?.content?.[0]);
        if (lastPose) {
          setRobotPose(lastPose);
          setIsPoseLive(Boolean(lastPose.fresh));
        } else {
          setRobotPose(null);
          setIsPoseLive(false);
        }
      } catch {
        if (activeRobotIdRef.current !== robotId || seq !== telemetryRequestSeqRef.current) return;
        // An old pose must not keep appearing as a live location after a failed read.
        setIsPoseLive(false);
        setRobotPose((previous) => (previous?.robotId === robotId ? previous : null));
      }
    },
    []
  );

  const fetchRobot = useCallback(async () => {
    setIsLoadingRobot(true);
    try {
      const robots = await robotApi.getAllRobots();
      const selected =
        robots.find((robot) => robot.status === 'BUSY')
        || robots.find((robot) => robot.status === 'IDLE')
        || robots[0]
        || null;
      setRobotData(selected);
      activeRobotIdRef.current = selected?.robotId || null;
      setRobotBattery((prev) =>
        selected?.robotId && prev?.robotId === selected.robotId ? prev : null
      );
      if (selected?.robotId) {
        await fetchRobotPoseById(selected.robotId, { forceBattery: true });
      }
    } catch (err) {
      console.warn('Unable to refresh robots.');
    } finally {
      setIsLoadingRobot(false);
    }
  }, [fetchRobotPoseById]);

  const robotBatteryDisplay = useMemo(
    () => formatRobotBatteryDisplay(robotBattery, robotData),
    [robotBattery, robotData]
  );

  const isTelemetryViewActive = appState === 'active' && (isFocused || showRobotMonitor);

  // Luồng SSE realtime (`GET /api/v1/robots/{id}/stream`) — chỉ giữ mở khi đang xem Bản đồ / Giám sát
  // để nhận tọa độ & tuyến đường Nav2 tức thì mà không phải gọi `GET /snapshot` lặp lại mỗi 3-6 giây.
  useEffect(() => {
    const robotId = robotData?.robotId;
    if (!isTelemetryViewActive || !robotId || !authToken) {
      realtimeStreamRef.current?.stop();
      realtimeStreamRef.current = null;
      setSseConnected(false);
      return;
    }

    const stream = new StaffRobotRealtimeStream({
      robotId,
      getBaseUrl: () => apiClient.getBaseUrl(),
      getToken: () => apiClient.getToken() || authToken,
      onUnauthorized: () => apiClient.refreshSession(),
      onConnectionChange: (connected) => {
        if (realtimeStreamRef.current === stream) {
          setSseConnected(connected);
        }
      },
      onUpdate: (update) => {
        if (activeRobotIdRef.current !== robotId || realtimeStreamRef.current !== stream) {
          return;
        }
        if (update.source !== 'sse-pose' && update.snapshot) {
          setRobotSnapshot(update.snapshot);
          if (update.snapshot.robot) {
            setRobotData(update.snapshot.robot);
          }
        }
        if (update.pose) {
          setRobotPose(update.pose);
        }
        setIsPoseLive(update.isPoseLive);
        setPoseEpoch(update.poseEpoch);
      },
    });

    realtimeStreamRef.current = stream;
    stream.start();

    return () => {
      stream.stop();
      if (realtimeStreamRef.current === stream) {
        realtimeStreamRef.current = null;
      }
      setSseConnected(false);
    };
  }, [isTelemetryViewActive, robotData?.robotId, authToken]);

  // Khi SSE đang kết nối ổn định, chỉ làm mới riêng mức pin mỗi 45s thay vì kéo cả snapshot
  useEffect(() => {
    const robotId = robotData?.robotId;
    if (!sseConnected || !isTelemetryViewActive || !robotId) {
      return;
    }

    let cancelled = false;
    const refreshBatteryIfStale = async () => {
      const nowMs = Date.now();
      const shouldRefresh = shouldFetchBatteryTelemetry(
        lastBatteryFetchRef.current?.robotId === robotId ? lastBatteryFetchRef.current.at : null,
        nowMs,
        false,
        BATTERY_SSE_REFRESH_INTERVAL_MS
      );
      if (!shouldRefresh) return;

      try {
        const bat = await robotApi.getRobotBattery(robotId);
        if (cancelled || activeRobotIdRef.current !== robotId) return;
        if (bat && (!bat.robotId || bat.robotId === robotId)) {
          lastBatteryFetchRef.current = { robotId, at: Date.now() };
          setRobotBattery(bat);
        }
      } catch {
        // Giữ nguyên số pin gần nhất khi request phụ tạm lỗi
      }

      robotApi
        .getRobotBatteryPolicy(robotId)
        .then((policy) => {
          if (!cancelled && activeRobotIdRef.current === robotId && policy) {
            setRobotBatteryPolicy(policy);
          }
        })
        .catch(() => {});
    };

    void refreshBatteryIfStale();
    const timer = setInterval(() => {
      void refreshBatteryIfStale();
    }, BATTERY_SSE_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sseConnected, isTelemetryViewActive, robotData?.robotId]);

  const mapPollingPlan = getMapPollingPlan({
    isFocused,
    isMonitorOpen: showRobotMonitor,
    appState,
    robotStatus: robotData?.status,
    hasActiveJob: Boolean(
      robotSnapshot?.activeJobId ||
        jobs.some((job) => job.status === 'RUNNING' || job.status === 'QUEUED')
    ),
    sseConnected,
  });

  useEffect(() => {
    if (!mapPollingPlan.active || !robotData?.robotId) {
      wasTelemetryActiveRef.current = false;
      return;
    }

    // Khi quay lại tab Bản đồ hoặc dự phòng lúc SSE vừa ngắt -> làm mới ngay (tránh bắn trùng ngay sau fetchRobot)
    if (!wasTelemetryActiveRef.current) {
      wasTelemetryActiveRef.current = true;
      const lastSnap = lastSnapshotFetchRef.current;
      const recentlyFetched =
        lastSnap?.robotId === robotData.robotId && Date.now() - lastSnap.at < 1500;
      if (!recentlyFetched) {
        void fetchRobotPoseById(robotData.robotId, { forceBattery: true });
      }
    }

    const interval = setInterval(() => {
      void fetchRobotPoseById(robotData.robotId);
    }, mapPollingPlan.intervalMs);
    return () => clearInterval(interval);
  }, [
    robotData?.robotId,
    mapPollingPlan.active,
    mapPollingPlan.intervalMs,
    fetchRobotPoseById,
  ]);

  const fetchFacilityData = useCallback(async () => {
    setIsLoadingFacility(true);
    setFacilityError(null);
    try {
      const [maps, floors, endpointList, zones, rooms] = await Promise.all([
        facilityApi.getAllMaps(),
        facilityApi.getAllFloors(),
        facilityApi.getAllEndpoints(),
        facilityApi.getAllZones(),
        facilityApi.getAllRooms(),
      ]);
      const activeMaps = maps.filter(map => map.status === 'ACTIVE');
      if (activeMaps.length > 0) {
        setAvailableMaps(activeMaps);
        const primaryMap =
          activeMaps.find(
            (map) =>
              map.status === 'ACTIVE' &&
              ((map.mapName || '').toLowerCase().includes('truong') ||
                (map.mapName || '').toLowerCase().includes('final'))
          ) ||
          activeMaps[0];
        setActiveMap(primaryMap);
      } else {
        setAvailableMaps([]);
        setActiveMap(null);
      }
      if (floors.length > 0) {
        setBackendFloors(floors);
      } else {
        setBackendFloors([]);
        setActiveFloor(null);
      }
      setEndpoints(endpointList);
      setBackendZones(zones);
      setBackendRooms(rooms);
    } catch (err: any) {
      setFacilityError(userMessage(err, 'Không thể tải dữ liệu bản đồ. Vui lòng thử lại.'));
    } finally {
      setIsLoadingFacility(false);
    }
  }, []);

  useEffect(() => {
    if (!activeMap) return;
    setActiveFloor(
      backendFloors.find((floor) => floor.floorId === activeMap.floorId) ||
      backendFloors[0] ||
      null
    );
  }, [activeMap, backendFloors]);

  useEffect(() => {
    let mounted = true;
    if (!activeMap) {
      setMapImageMetadata(null);
      setMapPresentation(null);
      return;
    }
    facilityApi
      .getMapImageMetadata(activeMap.mapId)
      .then((metadata) => {
        if (mounted) setMapImageMetadata(metadata);
      })
      .catch(() => {
        if (mounted) setMapImageMetadata(null);
      });
    facilityApi
      .getMapPublishedPresentation(activeMap.mapId)
      .then((pres) => {
        if (mounted) setMapPresentation(pres);
      })
      .catch(() => {
        if (mounted) setMapPresentation(null);
      });
    return () => {
      mounted = false;
    };
  }, [activeMap]);

  const loadSosRouteForIncident = useCallback(async (incidentId: string) => {
    const serverAtStart = apiClient.getBaseUrl();
    const accountAtStart = accountKeyRef.current;
    const scopeKey = buildSosScopeKey({
      serverUrl: serverAtStart,
      accountId: accountAtStart,
      incidentId,
    });
    const invalidationAtStart =
      useSosContextStore.getState().routeInvalidationCounterByScope[scopeKey] || 0;

    const token = sosRequestGuardRef.current.begin({
      serverUrl: serverAtStart,
      accountId: accountAtStart,
      incidentId,
    });

    const isStillValid = () => {
      if (
        !sosRequestGuardRef.current.isCurrent(token, {
          serverUrl: apiClient.getBaseUrl(),
          accountId: accountKeyRef.current,
          incidentId,
        })
      ) {
        return false;
      }
      const latestInv =
        useSosContextStore.getState().routeInvalidationCounterByScope[scopeKey] || 0;
      return latestInv === invalidationAtStart;
    };

    setSosRouteState({ kind: 'LOADING', incidentId });

    try {
      const liveIncident = await incidentApi.getIncidentDetail(incidentId).catch(() => null);
      if (!isStillValid()) return;

      if (liveIncident) {
        setFocusedSosIncident(liveIncident);
        if (String(liveIncident.status || '').toUpperCase() !== 'RESOLVED') {
          setResolvedPendingCloseIncident((cur) =>
            cur?.incidentId === liveIncident.incidentId ? null : cur
          );
        }
        const nextSig = buildIncidentLocationSyncSignature(liveIncident);
        if (nextSig) lastIncidentLocationSigRef.current = nextSig;
        setActiveSosIncident(
          {
            incidentId: liveIncident.incidentId,
            incidentType: liveIncident.incidentType,
            status: liveIncident.status,
            mapId: liveIncident.mapId,
          },
          serverAtStart,
          accountAtStart
        );
      }

      const storedActive = useSosContextStore
        .getState()
        .getActiveSosIncident(serverAtStart, accountAtStart);
      const apiPlan = selectSosMapIncidentApiPlan({
        incidentId,
        incident:
          liveIncident ||
          (storedActive?.incidentId === incidentId
            ? {
                incidentId,
                incidentType: storedActive.incidentType || undefined,
                status: (storedActive.status as any) || undefined,
              }
            : null),
        fallbackKind: storedActive?.incidentId === incidentId ? storedActive.alertKind : null,
      });

      if (apiPlan.action === 'CLEAR_TERMINAL') {
        clearActiveSosIncident(incidentId, serverAtStart, accountAtStart);
        if (
          liveIncident?.status === 'RESOLVED' &&
          canActOnSosCompletion(liveIncident, currentUser).stage === 'RETRY_CLOSE_ONLY'
        ) {
          setResolvedPendingCloseIncident(liveIncident);
        } else {
          setResolvedPendingCloseIncident((cur) =>
            cur?.incidentId === incidentId ? null : cur
          );
        }
        setFocusedSosIncident((cur) => (cur?.incidentId === incidentId ? null : cur));
        setFocusedSosIncidentId((cur) => (cur === incidentId ? null : cur));
        setSosRouteState({ kind: 'IDLE' });
        return;
      }

      if (apiPlan.action === 'AWAITING_SOS_CONFIRMATION') {
        setSosRouteState({
          kind: 'UNAVAILABLE',
          incidentId,
          rawStatus: 'AWAITING_CONFIRMATION',
          reason: apiPlan.reason,
          mapId: liveIncident?.mapId ?? null,
          fallbackLocations: null,
        });
        return;
      }

      const response =
        apiPlan.action === 'FETCH_FALL_LOCATION_PREVIEW'
          ? await incidentApi.getIncidentLocation(incidentId)
          : await incidentApi.getSosResponseRoute(incidentId).catch(async (routeErr) => {
              const saved = await incidentApi.getSavedSosResponseRoute(incidentId).catch(() => null);
              if (saved) return saved;
              throw routeErr;
            });
      if (!isStillValid()) return;

      const parsed = parseSosResponseRoute(incidentId, response);
      const effectiveRoute = parsed.route || parsed.fallbackLocations || null;
      if (!effectiveRoute) {
        setSosRouteState({
          kind: 'UNAVAILABLE',
          incidentId,
          rawStatus: parsed.status,
          reason: parsed.reason || defaultReasonForRouteStatus(parsed.status),
          mapId: parsed.mapId ?? null,
          fallbackLocations: null,
        });
        return;
      }

      const targetMapId = effectiveRoute.mapId || activeMapRef.current?.mapId || '';
      let targetMap: MapResponse | null =
        (targetMapId
          ? availableMapsRef.current.find((m) => m.mapId === targetMapId) ||
            (activeMapRef.current?.mapId === targetMapId ? activeMapRef.current : null)
          : activeMapRef.current) || null;

      if (!targetMap && targetMapId) {
        const [detail, allMaps] = await Promise.all([
          facilityApi.getMapDetail(targetMapId).catch(() => null),
          facilityApi.getAllMaps().catch(() => []),
        ]);
        if (!isStillValid()) return;
        if (allMaps.length > 0) {
          setAvailableMaps(allMaps);
        }
        targetMap = detail || allMaps.find((m) => m.mapId === targetMapId) || null;
      }

      if (!targetMap) {
        setSosRouteState({
          kind: 'UNAVAILABLE',
          incidentId,
          rawStatus: 'MAP_NOT_FOUND',
          reason: 'Không tìm thấy bản đồ tương ứng với tuyến SOS trên máy chủ.',
          mapId: targetMapId || null,
          fallbackLocations: null,
        });
        return;
      }

      let candidateMeta =
        activeMapRef.current?.mapId === targetMap.mapId ? mapImageMetadataRef.current : null;
      let candidatePres =
        activeMapRef.current?.mapId === targetMap.mapId ? mapPresentationRef.current : null;

      if (
        !candidatePres ||
        (candidatePres.source?.mapId && candidatePres.source.mapId !== targetMap.mapId)
      ) {
        const [meta, pres] = await Promise.all([
          facilityApi.getMapImageMetadata(targetMap.mapId).catch(() => null),
          facilityApi.getMapPublishedPresentation(targetMap.mapId).catch(() => null),
        ]);
        if (!isStillValid()) return;
        candidateMeta = meta;
        candidatePres = pres;
      }

      const expectedHash = (effectiveRoute.mapAssetHash || '').trim();
      const actualHash = resolveActiveMapAssetHash(targetMap, candidatePres);

      if (expectedHash && expectedHash !== actualHash) {
        const [refreshedDetail, refreshedMaps, refreshedMeta, refreshedPres] = await Promise.all([
          facilityApi.getMapDetail(targetMap.mapId).catch(() => null),
          facilityApi.getAllMaps().catch(() => []),
          facilityApi.getMapImageMetadata(targetMap.mapId).catch(() => null),
          facilityApi.getMapPublishedPresentation(targetMap.mapId).catch(() => null),
        ]);
        if (!isStillValid()) return;

        if (refreshedMaps.length > 0) {
          setAvailableMaps(refreshedMaps);
        }
        const finalMap =
          refreshedDetail ||
          refreshedMaps.find((m) => m.mapId === targetMap!.mapId) ||
          targetMap;

        setActiveMap(finalMap);
        setMapImageMetadata(refreshedMeta);
        setMapPresentation(refreshedPres);

        const postRefreshState = evaluateSosRouteAgainstMap({
          incidentId,
          response,
          activeMap: finalMap,
          presentation: refreshedPres,
        });
        setSosRouteState(postRefreshState);
        return;
      }

      if (activeMapRef.current?.mapId !== targetMap.mapId) {
        setActiveMap(targetMap);
        setMapImageMetadata(candidateMeta);
        setMapPresentation(candidatePres);
      }

      if (!parsed.route) {
        setSosRouteState({
          kind: 'UNAVAILABLE',
          incidentId,
          rawStatus: parsed.status,
          reason: parsed.reason || defaultReasonForRouteStatus(parsed.status),
          mapId: parsed.mapId ?? null,
          fallbackLocations: parsed.fallbackLocations || null,
        });
        return;
      }

      setSosRouteState({
        kind: 'AVAILABLE',
        incidentId,
        route: parsed.route,
        rawStatus: parsed.status,
        reason: parsed.reason,
      });
    } catch (err: any) {
      if (!isStillValid()) return;
      setSosRouteState({
        kind: 'ERROR',
        incidentId,
        message: userMessage(err, 'Không thể tải tuyến đường đến SOS. Vui lòng thử lại.'),
      });
    }
  }, [setActiveSosIncident, clearActiveSosIncident, currentUser]);

  // Xóa tuyến & hủy request cũ khi đổi tài khoản hoặc server
  const lastAuthScopeRef = useRef<string>(`${currentServerUrl}::${currentAccountKey || ''}`);
  useEffect(() => {
    const nextScope = `${currentServerUrl}::${currentAccountKey || ''}`;
    if (lastAuthScopeRef.current !== nextScope) {
      lastAuthScopeRef.current = nextScope;
      sosRequestGuardRef.current.invalidate();
      dismissedSosKeysRef.current.clear();
      inFlightMapSosDecisionRef.current.clear();
      lastIncidentLocationSigRef.current = '';
      setFocusedSosIncidentId(null);
      setFocusedSosIncident(null);
      setResolvedPendingCloseIncident(null);
      setCompletionIncidentId(null);
      setIsCompletingSosOnMap(false);
      setCompleteSosNote('');
      setCompleteSosNoteError(null);
      setMapCompletionFeedback(null);
      setSosRouteState({ kind: 'IDLE' });
    }
  }, [currentServerUrl, currentAccountKey]);

  // Xóa tuyến ngay nếu sự cố bị đánh dấu Báo nhầm (FALSE_ALARM) hoặc đã kết thúc
  useEffect(() => {
    if (sosRouteInvalidationCounter > 0 && focusedSosIncidentId) {
      sosRequestGuardRef.current.invalidate();
      lastIncidentLocationSigRef.current = '';
      setFocusedSosIncidentId(null);
      setFocusedSosIncident(null);
      setSosRouteState({ kind: 'IDLE' });
    }
  }, [sosRouteInvalidationCounter, focusedSosIncidentId]);

  // Nhận điều hướng từ nút "Xem đường đến SOS" / "Xem vị trí trên bản đồ" bên AlertScreen
  useEffect(() => {
    const incId = route.params?.focusSosIncidentId;
    if (incId) {
      clearActiveRestrictedZone(null, serverUrlRef.current, accountKeyRef.current);
      const prefix = `${incId.trim().toLowerCase()}::`;
      for (const k of Array.from(dismissedSosKeysRef.current)) {
        if (k.startsWith(prefix)) {
          dismissedSosKeysRef.current.delete(k);
        }
      }
      lastIncidentLocationSigRef.current = '';
      setFocusedSosIncidentId(incId);
      setSosRouteReloadTick((t) => t + 1);
    }
  }, [route.params?.focusSosIncidentId, route.params?.sosRequestNonce, clearActiveRestrictedZone]);

  // Nhận điều hướng từ cảnh báo vùng cấm (AlertScreen / IncidentScreen) để đồng bộ vị trí ghim mới nhất
  useEffect(() => {
    const alertId = route.params?.focusRestrictedAlertId;
    if (!alertId || !authToken || !canViewRobotCamera) return;
    const server = serverUrlRef.current;
    const account = accountKeyRef.current;
    const isSelected = () => server === serverUrlRef.current && account === accountKeyRef.current &&
      useSosContextStore.getState().getActiveRestrictedZone(server, account)?.alertId === alertId;
    if (!isSelected()) return;
    setShowRobotMonitor(false);
    let cancelled = false;
    void alertApi
      .getAlertDetail(alertId)
      .then((detail) => {
        if (cancelled || !isSelected() || !detail || detail.alertId !== alertId || !isRestrictedIntrusion(detail)) {
          return;
        }
        setActiveRestrictedZone(
          buildRestrictedMapMarker(detail),
          serverUrlRef.current,
          accountKeyRef.current
        );
      })
      .catch(() => {
        // Giữ nguyên ghim vùng cấm đã nạp trong store nếu không đủ quyền lấy lại detail (ví dụ 403)
      });
    return () => {
      cancelled = true;
    };
  }, [
    route.params?.focusRestrictedAlertId,
    route.params?.restrictedRequestNonce,
    authToken,
    canViewRobotCamera,
    setActiveRestrictedZone,
  ]);

  // Tự chuyển sang đúng bản đồ của vùng cấm đang ghim
  useEffect(() => {
    if (!canViewRobotCamera || !activeRestrictedZone?.mapId) return;
    if (activeMap?.mapId === activeRestrictedZone.mapId) return;
    const targetMap = availableMaps.find((m) => m.mapId === activeRestrictedZone.mapId);
    if (targetMap) {
      handleSelectBackendMap(targetMap);
    }
  }, [
    canViewRobotCamera,
    activeRestrictedZone?.alertId,
    activeRestrictedZone?.mapId,
    activeMap?.mapId,
    availableMaps,
    handleSelectBackendMap,
  ]);

  const handleResolveRestrictedOnMap = useCallback(async () => {
    if (!activeRestrictedZone || isResolvingRestrictedOnMap) return;
    setIsResolvingRestrictedOnMap(true);
    try {
      if (activeRestrictedZone.status === 'OPEN') {
        await alertApi.acknowledgeAlert(activeRestrictedZone.alertId);
      }
      const resolved = await alertApi.resolveAlert(activeRestrictedZone.alertId);
      setActiveRestrictedZone(
        buildRestrictedMapMarker(resolved),
        currentServerUrl,
        currentAccountKey
      );
      Alert.alert(
        'Đã hoàn tất xử lý',
        'Cảnh báo vùng cấm đã được giải quyết và lưu vào lịch sử.'
      );
    } catch (err) {
      Alert.alert(
        'Chưa thể cập nhật',
        userMessage(err, 'Không thể hoàn tất cảnh báo vùng cấm.')
      );
    } finally {
      setIsResolvingRestrictedOnMap(false);
    }
  }, [
    activeRestrictedZone,
    isResolvingRestrictedOnMap,
    setActiveRestrictedZone,
    currentServerUrl,
    currentAccountKey,
  ]);

  // Tự động đồng bộ sự cố nghi té ngã OPEN / SOS IN_PROGRESS khi mở Bản đồ và bắt cập nhật RGB-D muộn
  useEffect(() => {
    if (!isFocused || !authToken || !canViewRobotCamera) return;
    let cancelled = false;
    const isAdminActor = (currentUser?.role || '').toUpperCase().replace(/^ROLE_/, '') === 'ADMIN';

    const syncSosIncidents = async () => {
      try {
        const [openFallsPage, recentIncidentsPage] = await Promise.all([
          incidentApi.getOpenSuspectedFallIncidents(10).catch(() => null),
          incidentApi.getIncidents({ page: 0, size: 20 }).catch(() => null),
        ]);
        if (cancelled) return;

        const mergedMap = new Map<string, IncidentResponse>();
        for (const inc of recentIncidentsPage?.content || []) {
          if (inc?.incidentId) mergedMap.set(inc.incidentId, inc);
        }
        for (const inc of openFallsPage?.content || []) {
          if (inc?.incidentId && !mergedMap.has(inc.incidentId)) {
            mergedMap.set(inc.incidentId, inc);
          }
        }
        const merged = Array.from(mergedMap.values());
        const srv = apiClient.getBaseUrl();
        const acct = accountKeyRef.current;

        if (focusedSosIncidentId) {
          const matched = mergedMap.get(focusedSosIncidentId);
          if (matched) {
            if (isTerminalIncidentStatus(matched.status)) {
              clearActiveSosIncident(matched.incidentId, srv, acct);
              if (
                matched.status === 'RESOLVED' &&
                canActOnSosCompletion(matched, currentUser).stage === 'RETRY_CLOSE_ONLY'
              ) {
                setResolvedPendingCloseIncident(matched);
              } else {
                setResolvedPendingCloseIncident((cur) =>
                  cur?.incidentId === matched.incidentId ? null : cur
                );
              }
              lastIncidentLocationSigRef.current = '';
              setFocusedSosIncident((cur) =>
                cur?.incidentId === matched.incidentId ? null : cur
              );
              setFocusedSosIncidentId((cur) => (cur === matched.incidentId ? null : cur));
              setSosRouteState({ kind: 'IDLE' });
              return;
            }
            setFocusedSosIncident(matched);
            const nextSig = buildIncidentLocationSyncSignature(matched);
            if (
              lastIncidentLocationSigRef.current &&
              lastIncidentLocationSigRef.current !== nextSig
            ) {
              lastIncidentLocationSigRef.current = nextSig;
              setActiveSosIncident(
                {
                  incidentId: matched.incidentId,
                  incidentType: matched.incidentType,
                  status: matched.status,
                  mapId: matched.mapId,
                },
                srv,
                acct
              );
              setSosRouteReloadTick((t) => t + 1);
            } else if (!lastIncidentLocationSigRef.current && nextSig) {
              lastIncidentLocationSigRef.current = nextSig;
            }
          } else if (!focusedSosIncidentRef.current) {
            const detail = await incidentApi
              .getIncidentDetail(focusedSosIncidentId)
              .catch(() => null);
            if (!cancelled && detail && !isTerminalIncidentStatus(detail.status)) {
              setFocusedSosIncident(detail);
            }
          }
          return;
        }

        const candidate = pickAutoFocusedSosIncident({
          incidents: merged,
          actorAccountId: currentUser?.accountId,
          isAdmin: isAdminActor,
          dismissedKeys: dismissedSosKeysRef.current,
        });
        if (candidate) {
          lastIncidentLocationSigRef.current = buildIncidentLocationSyncSignature(candidate);
          setFocusedSosIncident(candidate);
          setActiveSosIncident(
            {
              incidentId: candidate.incidentId,
              incidentType: candidate.incidentType,
              alertKind: String(candidate.incidentType || '').toUpperCase().includes('FALL')
                ? 'AUTO_FALL'
                : 'BUTTON_SOS',
              status: candidate.status,
              mapId: candidate.mapId,
              confirmedAt: candidate.confirmedAt
                ? Date.parse(candidate.confirmedAt) || undefined
                : undefined,
            },
            srv,
            acct
          );
          setFocusedSosIncidentId(candidate.incidentId);
        }
      } catch {
        // Bỏ qua nếu polling sự cố tạm gián đoạn
      }
    };

    void syncSosIncidents();
    const interval = setInterval(() => {
      void syncSosIncidents();
    }, 6000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    isFocused,
    authToken,
    canViewRobotCamera,
    currentUser,
    focusedSosIncidentId,
    setActiveSosIncident,
    clearActiveSosIncident,
  ]);

  // Khi Staff bấm trực tiếp tab Bản đồ sau khi đã xác nhận SOS/Té ngã ở AlertScreen,
  // tự đồng bộ sự cố đang xử lý của chính Staff đó và tải tuyến/ghim tương ứng.
  const prevMapFocusedRef = useRef<boolean>(false);
  const lastActiveSyncSigRef = useRef<string>('');
  useEffect(() => {
    const justFocused = isFocused && !prevMapFocusedRef.current;
    prevMapFocusedRef.current = isFocused;

    const activeId = activeSosIncident?.incidentId || '';
    const activeSig = activeId
      ? `${activeId}::${activeSosIncident?.status || ''}::${activeSosIncident?.confirmedAt || 0}`
      : '';

    if (isFocused && activeId) {
      if (focusedSosIncidentId !== activeId) {
        setFocusedSosIncidentId(activeId);
      }
      if (justFocused || lastActiveSyncSigRef.current !== activeSig) {
        lastActiveSyncSigRef.current = activeSig;
        setSosRouteReloadTick((t) => t + 1);
      }
    } else if (!activeId) {
      lastActiveSyncSigRef.current = '';
      if (justFocused && focusedSosIncidentId) {
        setSosRouteReloadTick((t) => t + 1);
      }
    }
  }, [
    isFocused,
    activeSosIncident?.incidentId,
    activeSosIncident?.status,
    activeSosIncident?.confirmedAt,
    focusedSosIncidentId,
  ]);

  useEffect(() => {
    if (activeRestrictedZone) {
      // A late SOS response must not change the map while a zone pin is selected.
      sosRequestGuardRef.current.invalidate();
      return;
    }
    if (!focusedSosIncidentId) return;
    void loadSosRouteForIncident(focusedSosIncidentId);
  }, [focusedSosIncidentId, sosRouteReloadTick, loadSosRouteForIncident, activeRestrictedZone]);

  const handleCloseSosRoute = useCallback(() => {
    sosRequestGuardRef.current.invalidate();
    if (focusedSosIncidentId) {
      const idLower = focusedSosIncidentId.trim().toLowerCase();
      const activeStatus = String(
        activeSosIncident?.incidentId === focusedSosIncidentId ? activeSosIncident?.status || '' : ''
      )
        .trim()
        .toUpperCase();
      const isPreviewBanner =
        sosRouteState.kind === 'AVAILABLE' && Boolean(sosRouteState.route.isPreviewOnly);
      if (isPreviewBanner || (activeStatus && activeStatus !== 'IN_PROGRESS')) {
        dismissedSosKeysRef.current.add(`${idLower}::OPEN`);
        dismissedSosKeysRef.current.add(`${idLower}::ACKNOWLEDGED`);
      } else {
        dismissedSosKeysRef.current.add(`${idLower}::${activeStatus || 'IN_PROGRESS'}`);
      }
      clearActiveSosIncident(focusedSosIncidentId, currentServerUrl, currentAccountKey);
    }
    lastIncidentLocationSigRef.current = '';
    setFocusedSosIncidentId(null);
    setFocusedSosIncident(null);
    setSosRouteState({ kind: 'IDLE' });
  }, [
    focusedSosIncidentId,
    activeSosIncident?.incidentId,
    activeSosIncident?.status,
    sosRouteState,
    clearActiveSosIncident,
    currentServerUrl,
    currentAccountKey,
  ]);

  const mapCompletionUi = useMemo(
    () =>
      getMapSosCompletionUiState({
        incident: focusedSosIncident?.incidentId === focusedSosIncidentId ? focusedSosIncident : null,
        actor: currentUser,
        fallbackAlertKind:
          activeSosIncident?.incidentId === focusedSosIncidentId
            ? activeSosIncident?.alertKind
            : null,
      }),
    [
      focusedSosIncident,
      currentUser,
      activeSosIncident?.incidentId,
      activeSosIncident?.alertKind,
      focusedSosIncidentId,
    ]
  );

  // Open the requested pin or walking route above the fold, without resetting scroll on every poll.
  const mapFocusKey = activeRestrictedZone?.alertId ||
    (sosRouteState.kind !== 'IDLE' && sosRouteState.kind !== 'LOADING' ? focusedSosIncidentId : null);
  useEffect(() => {
    if (!isFocused || !mapFocusKey) return;
    const frame = requestAnimationFrame(() => {
      const card = mapCardRef.current;
      if (Platform.OS === 'web' && card instanceof HTMLElement) {
        card.scrollIntoView({ block: 'start' });
      } else if (mapCardTop != null) {
        mapScrollRef.current?.scrollTo({ y: Math.max(0, mapCardTop - 8), animated: false });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isFocused, mapFocusKey, mapCardTop, route.params?.sosRequestNonce, route.params?.restrictedRequestNonce]);

  const showCompleteSosSheet = Boolean(
    !activeRestrictedZone && completionIncidentId && completionIncidentId === focusedSosIncidentId &&
    mapCompletionUi.visible && !mapCompletionUi.isRetryCloseOnly && isFocused && canViewRobotCamera
  );
  useEffect(() => {
    if (!showCompleteSosSheet) {
      setCompletionIncidentId(null);
      setCompleteSosNote('');
      setCompleteSosNoteError(null);
    }
  }, [showCompleteSosSheet]);

  const completeOnMap = async (incident: IncidentResponse, retryOnly: boolean) => {
    const incidentId = incident.incidentId;
    if (isCompletingSosOnMap || inFlightMapSosDecisionRef.current.has(incidentId)) return;
    if (!retryOnly && (!showCompleteSosSheet || incidentId !== completionIncidentId)) return;
    const srv = currentServerUrl;
    const acct = currentAccountKey;
    const isCurrent = () => apiClient.getBaseUrl() === srv && accountKeyRef.current === acct;
    const request = {
      incidentId,
      currentIncident: incident,
      actor: currentUser,
      isCurrent,
      inFlightIncidentIds: inFlightMapSosDecisionRef.current,
      closeIncident: (id: string) => incidentApi.closeIncident(id),
      refreshIncident: (id: string) => incidentApi.getIncidentDetail(id),
      clearRouteForIncident: (id: string) => invalidateRouteForIncident(id, srv, acct),
      clearCompletedCall: (id: string) => clearCompletedCall(id, srv, acct),
    };
    setCompleteSosNoteError(null);
    setIsCompletingSosOnMap(true);
    const res = retryOnly
      ? await submitSosCloseRetry(request)
      : await submitSosCompleteDecision({
          ...request,
          resolutionNote: completeSosNote,
          resolveIncident: (id, note) => incidentApi.resolveIncident(id, note),
        });
    if (!isCurrent()) return;
    setIsCompletingSosOnMap(false);
    if (res.outcomeKind === 'IN_FLIGHT') return;

    if (res.closed || res.outcomeKind === 'FALSE_ALARM' || res.incident?.status === 'RESOLVED') {
      clearActiveSosIncident(incidentId, srv, acct);
      setCompletionIncidentId(null);
      if (focusedSosIncidentRef.current?.incidentId === incidentId) {
        sosRequestGuardRef.current.invalidate();
        lastIncidentLocationSigRef.current = '';
        setFocusedSosIncident(null);
        setFocusedSosIncidentId(cur => cur === incidentId ? null : cur);
        setSosRouteState({ kind: 'IDLE' });
      }
      if (res.incident?.status === 'RESOLVED' && canActOnSosCompletion(res.incident, currentUser).canClose) {
        setResolvedPendingCloseIncident(res.incident);
        const message = userMessage(res.error, 'Sự cố đã được giải quyết. Chỉ cần thử lại bước đóng.');
        setMapCompletionFeedback(message);
        Alert.alert('Sự cố đang chờ đóng', message);
      } else {
        setResolvedPendingCloseIncident(cur => cur?.incidentId === incidentId ? null : cur);
        setMapCompletionFeedback(null);
        if (res.closed) {
          Alert.alert(res.outcomeKind === 'ALREADY_CLOSED' ? 'Sự cố đã được đóng trước đó' : 'Đã đóng sự cố');
        } else if (res.outcomeKind === 'FALSE_ALARM') {
          Alert.alert('Sự cố đã được đánh dấu báo nhầm');
        } else {
          Alert.alert('Quyền xử lý đã thay đổi', 'Vui lòng kiểm tra lại nhân viên phụ trách.');
        }
      }
      return;
    }

    const message = userMessage(res.error, 'Chưa thể kết thúc sự cố. Vui lòng thử lại.');
    if (retryOnly) {
      setResolvedPendingCloseIncident(null);
      setMapCompletionFeedback(message);
      Alert.alert('Chưa đóng được sự cố', message);
      return;
    }
    if (res.incident && focusedSosIncidentRef.current?.incidentId === incidentId) {
      setFocusedSosIncident(res.incident);
      if (!canActOnSosCompletion(res.incident, currentUser).canResolve) {
        Alert.alert('Sự cố đã thay đổi', message);
        return;
      }
    }
    setCompleteSosNoteError(message);
  };

  const handleOpenCompleteSosOnMap = () => {
    if (!canViewRobotCamera || !focusedSosIncident || !mapCompletionUi.visible || isCompletingSosOnMap) return;
    if (mapCompletionUi.isRetryCloseOnly) {
      void completeOnMap(focusedSosIncident, true);
      return;
    }
    setCompleteSosNote(focusedSosIncident.resolutionNote || '');
    setCompleteSosNoteError(null);
    setCompletionIncidentId(focusedSosIncident.incidentId);
  };

  const fetchDeliveryQueue = useCallback(async () => {
    setIsLoadingQueue(true);
    try {
      const result = await deliveryApi.getAllDeliveryRequests();
      setDeliveryRequests(result);
    } catch (err) {
      console.warn('Unable to refresh delivery queue.');
    } finally {
      setIsLoadingQueue(false);
    }
  }, []);

  const refreshPatrolSchedulesCount = useCallback(async () => {
    if (!authToken) return;
    try {
      const page = await scheduleApi.getSchedules({ status: 'ACTIVE', page: 0, size: 50 });
      setActiveScheduleCount(page.totalElements ?? (page.content || []).length);
    } catch {
      // Không chặn màn hình bản đồ khi request lịch tạm lỗi
    }
  }, [authToken]);

  useEffect(() => {
    if (!isFocused || !authToken || !robotData?.robotId) return;
    void refreshPatrolSchedulesCount();
    robotApi
      .getRobotBatteryPolicy(robotData.robotId)
      .then((policy) => {
        if (policy) setRobotBatteryPolicy(policy);
      })
      .catch(() => {});
  }, [isFocused, authToken, robotData?.robotId, refreshPatrolSchedulesCount]);

  const fetchJobs = useCallback(async () => {
    setIsLoadingJobs(true);
    try {
      const result = await dispatchApi.getAllJobs();
      setJobs(result);
    } catch (err) {
      console.warn('Unable to refresh jobs.');
    } finally {
      setIsLoadingJobs(false);
    }
  }, []);

  const openTimeline = useCallback(async (
    job: JobResponse | null,
    delivery: DeliveryResponse | null = null
  ) => {
    setSelectedTimelineJob(job);
    setSelectedTimelineDelivery(delivery);
    setJobEvents([]);
    setShowTimelineSheet(true);
    if (!job) return;

    setIsLoadingJobEvents(true);
    try {
      const events = await facilityApi.getJobEvents(job.jobId);
      setJobEvents(events || []);
    } catch (err) {
      console.warn('Unable to refresh job events.');
    } finally {
      setIsLoadingJobEvents(false);
    }
  }, []);

  const handleDispatchRobot = async () => {
    if (!selectedRoom) return;
    setIsDispatching(true);
    try {
      if (!activeMap) {
        throw new Error('Chưa có bản đồ để điều robot.');
      }
      const mapId = activeMap.mapId;
      const targetEp =
        endpoints.find((e) => e.endpointId === selectedEndpointId) ||
        endpoints.find((e) => e.mapId === mapId) ||
        endpoints[0];
      if (!targetEp) {
        throw new Error('Map được chọn chưa có endpoint điều hướng.');
      }
      const epId = targetEp.endpointId;

      if (dispatchMode === 'ESCORT') {
        await dispatchApi.dispatchEscortToJob({
            mapId,
            endpointId: epId,
            patientReference: `Bệnh nhân đến ${selectedRoom.name}`,
            note: `Dẫn đường bệnh nhân đến ${selectedRoom.name} từ Staff App`,
            walkingSpeedMps: 0.2,
            priority: 60,
          });
      } else {
        await dispatchApi.dispatchNavigationToJob({
            mapId,
            endpointId: epId,
            note: `Điều robot đến ${selectedRoom.name} từ Staff App`,
            passengerCount: 1,
            priority: 50,
          });
      }

      setShowRoomSheet(false);
      Alert.alert(
        'Đã điều phối Robot! 🚀',
        `${robotData?.robotName || 'Robot'} đang di chuyển đến ${selectedRoom.name}.`
      );
      await fetchJobs();
    } catch (err: any) {
      Alert.alert('Không thể gửi robot', userMessage(err, 'Vui lòng kiểm tra kết nối và thử lại.'));
    } finally {
      setIsDispatching(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    Alert.alert('Xác nhận hủy', 'Bạn có chắc chắn muốn hủy nhiệm vụ này của robot?', [
      { text: 'Quay lại', style: 'cancel' },
      {
        text: 'HỦY NHIỆM VỤ',
        style: 'destructive',
        onPress: async () => {
          setCancellingJobId(jobId);
          try {
            const state = await dispatchApi.cancelJob(jobId, 'Nhân viên y tế hủy từ Staff App');
            const info = describeJobClose(state);
            Alert.alert(info.title, info.detail);
            await fetchJobs();
          } catch (err: any) {
            Alert.alert('Không thể hủy nhiệm vụ', userMessage(err, 'Vui lòng thử lại.'));
          } finally {
            setCancellingJobId(null);
          }
        },
      },
    ]);
  };

  const handleCancelServiceRequest = useCallback(
    (serviceRequestId: string) => {
      if (!serviceRequestId || cancellingRequestId) return;
      Alert.alert('Hủy đơn chờ', 'Bạn có chắc muốn hủy đơn vận chuyển đang chờ trong hàng đợi?', [
        { text: 'Quay lại', style: 'cancel' },
        {
          text: 'HỦY ĐƠN',
          style: 'destructive',
          onPress: async () => {
            setCancellingRequestId(serviceRequestId);
            try {
              await dispatchApi.cancelServiceRequest(
                serviceRequestId,
                'Nhân viên y tế hủy đơn chờ từ Bản đồ'
              );
              Alert.alert('Thành công', 'Đã hủy đơn vận chuyển trong hàng đợi.');
              await Promise.all([fetchDeliveryQueue(), fetchJobs()]);
            } catch (err: any) {
            Alert.alert('Không thể hủy đơn vận chuyển', userMessage(err, 'Vui lòng thử lại.'));
            } finally {
              setCancellingRequestId(null);
            }
          },
        },
      ]);
    },
    [cancellingRequestId, fetchDeliveryQueue, fetchJobs]
  );

  useEffect(() => {
    fetchRobot();
    fetchFacilityData();
    fetchJobs();
  }, [fetchRobot, fetchFacilityData, fetchJobs]);

  const queuePollInFlightRef = useRef(false);
  useEffect(() => {
    if (!showQueueSheet || !isFocused || appState !== 'active') return;
    const syncQueueOnce = async () => {
      if (queuePollInFlightRef.current) return;
      queuePollInFlightRef.current = true;
      try {
        await Promise.all([fetchDeliveryQueue(), fetchJobs()]);
      } finally {
        queuePollInFlightRef.current = false;
      }
    };
    void syncQueueOnce();
    const timer = setInterval(() => {
      void syncQueueOnce();
    }, 10_000);
    return () => clearInterval(timer);
  }, [showQueueSheet, isFocused, appState, fetchDeliveryQueue, fetchJobs]);

  const activeMapEndpoints = activeMap
    ? endpoints.filter((endpoint) => endpoint.mapId === activeMap.mapId)
    : [];
  const activeMapRooms = activeMap
    ? backendRooms.filter(room => room.active !== false && room.operational !== false
      && (!room.floorId || room.floorId === activeMap.floorId)
      && activeMapEndpoints.some(point => point.roomId === room.roomId && point.active !== false))
    : [];
  const deliveriesByRequestId = useMemo(() => {
    const map: Record<string, DeliveryResponse> = {};
    for (const req of deliveryRequests) {
      const reqId = resolveDeliveryRequestId(req);
      if (reqId) map[reqId.toLowerCase()] = req;
    }
    return map;
  }, [deliveryRequests]);

  const queuePositions = useMemo(() => computeQueuePositions(jobs), [jobs]);

  const sortedQueueJobs = useMemo(() => {
    const weight = (job: JobResponse) => {
      if (job.status === 'RUNNING') return 0;
      if (job.status === 'ACCEPTED') return 1;
      if (job.status === 'SUSPENDING' || job.status === 'SUSPENDED') return 2;
      if (job.status === 'QUEUED') return 3;
      if (job.status === 'RECOVERY_REQUIRED') return 4;
      return 5;
    };
    return [...jobs].sort((a, b) => {
      const wDiff = weight(a) - weight(b);
      if (wDiff !== 0) return wDiff;
      if (a.status === 'QUEUED' && b.status === 'QUEUED') {
        const qa = queuePositions[a.jobId] ?? 9999;
        const qb = queuePositions[b.jobId] ?? 9999;
        if (qa !== qb) return qa - qb;
      }
      const ta = Date.parse(a.startedAt || a.queuedAt || a.endedAt || '') || 0;
      const tb = Date.parse(b.startedAt || b.queuedAt || b.endedAt || '') || 0;
      return tb - ta;
    });
  }, [jobs, queuePositions]);

  const queueCounts = useMemo(() => {
    const running = jobs.filter((j) => ['RUNNING', 'ACCEPTED', 'SUSPENDING', 'SUSPENDED'].includes(j.status)).length;
    const queuedJobs = jobs.filter((j) => j.status === 'QUEUED' && !j.cancelRequestedAt).length;
    return { running, queuedJobs };
  }, [jobs]);

  const timelineDelivery =
    selectedTimelineDelivery ||
    (selectedTimelineJob?.serviceRequestId
      ? deliveriesByRequestId[selectedTimelineJob.serviceRequestId.toLowerCase()] || null
      : null);
  const timelineDisplay = selectedTimelineJob
    ? getJobDisplayInfo(selectedTimelineJob, endpoints, timelineDelivery)
    : null;
  const timelineTitle =
    timelineDelivery?.items?.[0]?.itemName ||
    timelineDelivery?.request?.requestNote ||
    timelineDelivery?.request?.title ||
    timelineDisplay?.title ||
    'Chi tiết nhiệm vụ';
  const timelineStatusBadge = selectedTimelineJob
    ? formatJobStatusVi(selectedTimelineJob.status, {
        cancelRequestedAt: selectedTimelineJob.cancelRequestedAt,
        queuePosition: queuePositions[selectedTimelineJob.jobId],
      })
    : formatServiceRequestStatusVi(timelineDelivery?.request?.status);
  const timelineStatus = timelineStatusBadge.label;
  const timelineOrigin = timelineDelivery?.pickupEndpointId
    ? endpoints.find((endpoint) => endpoint.endpointId === timelineDelivery.pickupEndpointId)?.endpointName
    : timelineDisplay?.originName;
  const timelineDestination = (timelineDelivery?.resolvedDeliveryEndpointId || timelineDelivery?.deliveryEndpointId)
    ? endpoints.find(
        (endpoint) =>
          endpoint.endpointId ===
          (timelineDelivery?.resolvedDeliveryEndpointId || timelineDelivery?.deliveryEndpointId)
      )?.endpointName
    : timelineDisplay?.destinationName;
  const timelineNote = timelineDelivery?.deliveryNote
    || selectedTimelineJob?.inputJson?.note
    || selectedTimelineJob?.failureReason;
  const activeRobotJob = jobs.find((job) => job.status === 'RUNNING')
    || jobs.find((job) => job.status === 'ACCEPTED')
    || jobs.find((job) => job.status === 'SUSPENDING' || job.status === 'SUSPENDED')
    || sortedQueueJobs.find((job) => job.status === 'QUEUED')
    || null;
  const activeRobotJobDelivery = activeRobotJob?.serviceRequestId
    ? deliveriesByRequestId[activeRobotJob.serviceRequestId.toLowerCase()] || null
    : null;
  const hasOpenPatrolJob = jobs.some(
    (j) =>
      (Array.isArray(j.inputJson?.checkpoints) || isPatrolJob(j)) &&
      OPEN_PATROL_JOB_STATUSES.has(String(j.status || ''))
  );
  const batteryPolicySummary = formatBatteryPolicySummary(
    robotBatteryPolicy?.robotId === robotData?.robotId ? robotBatteryPolicy : null
  );
  const showHeroLowBatteryStrip = batteryPolicySummary.isAlert;
  const activeMapResolvedHash = resolveActiveMapAssetHash(activeMap, mapPresentation);
  const candidateSosRoute =
    sosRouteState.kind === 'AVAILABLE'
      ? sosRouteState.route
      : sosRouteState.kind === 'UNAVAILABLE'
      ? sosRouteState.fallbackLocations || null
      : null;
  const renderableSosRoute =
    !activeRestrictedZone && candidateSosRoute &&
    activeMap &&
    (!candidateSosRoute.mapId || candidateSosRoute.mapId === activeMap.mapId) &&
    (!candidateSosRoute.mapAssetHash ||
      candidateSosRoute.mapAssetHash === activeMapResolvedHash)
      ? candidateSosRoute
      : null;

  return (
    <View style={styles.container}>
      <StaffHeader title="Bản đồ" subtitle={activeMap?.mapName || activeFloor?.floorName || 'Bản đồ bệnh viện'} />
      <ScrollView
        ref={mapScrollRef}
        style={styles.mainScroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={styles.robotIcon}><Bot size={22} color={Colors.primary} /></View>
            <View style={styles.robotIdentity}>
              <Text style={styles.heroTitle} numberOfLines={2}>
                {userMessage(robotData?.robotName || robotData?.robotCode, 'Robot')}
              </Text>
              <Text style={styles.heroMetaText} numberOfLines={3}>
                {activeRobotJob
                  ? userMessage(getJobDisplayInfo(activeRobotJob, endpoints, activeRobotJobDelivery).title, 'Đang thực hiện nhiệm vụ')
                  : robotData ? ROBOT_STATUS_LABELS[robotData.status] : 'Chưa có trạng thái'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.heroBatteryBadge}
              onPress={() => {
                setPatrolModalInitialTab('live');
                setShowPatrolModal(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Xem trạng thái pin và trạm sạc tự động, ${robotBatteryDisplay.badgeText}`}
              activeOpacity={0.8}
            >
              <BatteryCharging size={16} color={Colors.primary} />
              <Text style={styles.heroBatteryText}>
                {robotBatteryDisplay.normalized.percent !== null && robotBatteryDisplay.normalized.fresh !== false
                  ? robotBatteryDisplay.percentText : robotBatteryDisplay.badgeText}
                {batteryPolicySummary.isReturningToCharger ? ' · Về sạc' : ' · Trạm sạc'}
              </Text>
            </TouchableOpacity>
          </View>

          {showHeroLowBatteryStrip && (
            <TouchableOpacity
              style={styles.heroBatteryAlertStrip}
              onPress={() => {
                setPatrolModalInitialTab('live');
                setShowPatrolModal(true);
              }}
              activeOpacity={0.85}
            >
              <AlertTriangle size={15} color={Colors.warningText} />
              <Text style={styles.heroBatteryAlertText} numberOfLines={2}>
                {batteryPolicySummary.headline} · Chạm xem trạm sạc
              </Text>
            </TouchableOpacity>
          )}

          <View style={styles.heroActionsRow}>
            {/* 1. Hàng đợi */}
            <TouchableOpacity
              style={styles.heroActionCol}
              accessibilityRole="button"
              onPress={() => setShowQueueSheet(true)}
              activeOpacity={0.8}
            >
              <View style={styles.heroActionBtn}>
                <FileText size={17} color={Colors.primary} strokeWidth={2} />
              </View>
              <Text style={styles.heroActionLabel}>Hàng đợi</Text>
            </TouchableOpacity>

            {/* 2. Tuần tra & Đặt lịch */}
            <TouchableOpacity
              style={styles.heroActionCol}
              accessibilityRole="button"
              onPress={() => {
                setPatrolModalInitialTab(hasOpenPatrolJob ? 'live' : 'setup');
                setShowPatrolModal(true);
              }}
              activeOpacity={0.8}
            >
              <View style={styles.heroActionBtn}>
                <Compass size={17} color={Colors.primary} strokeWidth={2} />
                {(hasOpenPatrolJob || activeScheduleCount > 0) && (
                  <View
                    style={[
                      styles.heroActionBadgeDot,
                      { backgroundColor: hasOpenPatrolJob ? '#22C55E' : '#38BDF8' },
                    ]}
                  />
                )}
              </View>
              <Text style={styles.heroActionLabel}>Tuần tra</Text>
            </TouchableOpacity>

            {/* 3. Camera & Đàm thoại (chỉ hiện với Staff trực SOS / Admin) */}
            {canViewRobotCamera && !activeRestrictedZone && (
              <TouchableOpacity
                style={styles.heroActionCol}
                accessibilityRole="button"
                onPress={() => setShowRobotMonitor(true)}
                activeOpacity={0.8}
              >
                <View style={styles.heroActionBtn}>
                  <Video size={17} color={Colors.primary} strokeWidth={2} />
                </View>
                <Text style={styles.heroActionLabel}>Camera</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.heroActionCol, styles.emergencyAction]}
              accessibilityRole="button"
              onPress={() => setShowConfirmModal(true)}
              activeOpacity={0.8}
            >
              <AlertTriangle size={17} color={Colors.danger} />
              <Text style={[styles.heroActionLabel, { color: Colors.danger }]}>Dừng khẩn</Text>
            </TouchableOpacity>
          </View>
        </View>

        {canViewRobotCamera && isFocused && appState === 'active' && activeSosHandoverJobIds.length > 0 && (
          <View style={{ gap: 12, marginBottom: 14 }}>
            {activeSosHandoverJobIds.map((hJobId) => (
              <DeliverySosHandoverCard
                key={`${sosHandoverScope}:map:${hJobId}`}
                jobId={hJobId}
                robotNames={robotData?.robotId ? { [robotData.robotId]: robotData.robotCode || robotData.robotName } : undefined}
                responderAccountId={currentUser?.accountId}
                onRecovered={() => {
                  void refreshSosHandoverAlerts();
                }}
              />
            ))}
          </View>
        )}

        <View ref={mapCardRef} style={styles.mapCard} onLayout={event => setMapCardTop(event.nativeEvent.layout.y)}>
          <View style={styles.mapCardHeaderRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.mapCardTitle}>Sơ đồ bệnh viện</Text>
              <Text style={styles.mapCardSubtitle} numberOfLines={1}>
                {activeMap ? `${activeMap.mapName} · ${activeMapRooms.length} phòng` : 'Bản đồ bệnh viện'}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              {availableMaps.length > 1 && (
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.mapHeaderPill}
                  onPress={() => setShowMapPicker(true)}
                  activeOpacity={0.75}
                >
                  <Layers size={14} color={Colors.primary} />
                  <Text style={styles.mapHeaderPillText}>Đổi bản đồ</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Tuyến đi bộ hỗ trợ SOS (độc lập với điều phối robot) */}
          {!activeRestrictedZone && sosRouteState.kind !== 'IDLE' && (
            <View
              style={[
                styles.sosRouteCard,
                sosRouteState.kind === 'AVAILABLE'
                  ? styles.sosRouteCardAvailable
                  : sosRouteState.kind === 'ERROR'
                  ? styles.sosRouteCardError
                  : styles.sosRouteCardWarning,
              ]}
            >
              {sosRouteState.kind === 'LOADING' ? (
                <View style={styles.sosRouteLoadingRow}>
                  <ActivityIndicator size="small" color="#EA580C" />
                  <Text style={styles.sosRouteTitle}>Đang tải vị trí & tuyến đi bộ SOS...</Text>
                </View>
              ) : sosRouteState.kind === 'AVAILABLE' ? (
                <>
                  <View style={styles.sosRouteHeaderRow}>
                    <Text style={styles.sosRouteTitle}>
                      {sosRouteState.route.isPreviewOnly
                        ? '📍 Vị trí nghi té ngã đã ghi nhận (Chưa xác nhận)'
                        : `Đường đi bộ · ${formatDistanceFromCm(sosRouteState.route.distanceCm)}`}
                    </Text>
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Đóng tuyến SOS" hitSlop={10} onPress={handleCloseSosRoute}>
                      <X size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>
                  {!sosRouteState.route.isPreviewOnly && sosRouteState.route.origin ? (
                    <Text style={styles.sosRouteMeta}>
                      {sosRouteState.route.origin.label} → {sosRouteState.route.destination.label}
                    </Text>
                  ) : null}
                  {(sosRouteState.route.destinationBasis ||
                    sosRouteState.route.patientLocation ||
                    sosRouteState.route.estimatedPatientLocation ||
                    typeof sosRouteState.route.cameraRangeM === 'number' ||
                    typeof sosRouteState.route.estimatedRangeM === 'number' ||
                    sosRouteState.route.destinationCapturedAt) && (
                    <Text style={styles.sosRouteMeta}>
                      Cơ sở chọn đích:{' '}
                      {formatDestinationBasisLabel(
                        !sosRouteState.route.patientLocation &&
                          sosRouteState.route.estimatedPatientLocation &&
                          String(sosRouteState.route.destinationBasis || '').toUpperCase() ===
                            'ROBOT_VIEWPOINT'
                          ? 'PATIENT_RGBD_ESTIMATE'
                          : sosRouteState.route.destinationBasis
                      )}
                      {typeof sosRouteState.route.cameraRangeM === 'number'
                        ? ` · Độ sâu: ${sosRouteState.route.cameraRangeM.toFixed(2)} m`
                        : typeof sosRouteState.route.estimatedRangeM === 'number'
                        ? ` · Độ sâu ước tính: ${sosRouteState.route.estimatedRangeM.toFixed(2)} m`
                        : ''}
                      {sosRouteState.route.destinationCapturedAt &&
                      !Number.isNaN(new Date(sosRouteState.route.destinationCapturedAt).getTime())
                        ? ` · Lúc ${new Date(
                            sosRouteState.route.destinationCapturedAt
                          ).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}`
                        : ''}
                    </Text>
                  )}
                  {(sosRouteState.route.patientLocation ||
                    sosRouteState.route.estimatedPatientLocation) && (
                    <Text style={styles.sosRouteMeta}>
                      {sosRouteState.route.patientLocation
                        ? `Vị trí người té (RGB-D): X ${sosRouteState.route.patientLocation.x.toFixed(2)} m · Y ${sosRouteState.route.patientLocation.y.toFixed(2)} m`
                        : `Vị trí người té (ước tính${
                            sosRouteState.route.estimateMethod
                              ? ` · ${sosRouteState.route.estimateMethod}`
                              : ''
                          }): X ${sosRouteState.route.estimatedPatientLocation!.x.toFixed(2)} m · Y ${sosRouteState.route.estimatedPatientLocation!.y.toFixed(2)} m`}
                    </Text>
                  )}
                  {sosRouteState.route.robotApproach ? (
                    <Text style={styles.sosRouteSubHint}>
                      Điểm tiếp cận đề xuất:{' '}
                      {sosRouteState.route.robotApproach.endpointName ||
                        sosRouteState.route.robotApproach.endpointCode ||
                        'Điểm gần bệnh nhân'}
                      {typeof sosRouteState.route.robotApproach.distanceToPatientCm === 'number'
                        ? ` (cách ~${(
                            sosRouteState.route.robotApproach.distanceToPatientCm / 100
                          ).toFixed(2)} m)`
                        : ''}
                    </Text>
                  ) : null}
                  {sosRouteState.route.isPreviewOnly ? (
                    <Text style={styles.sosRouteSubHint}>
                      Mở camera robot và chọn “Xác nhận sự cố” để xem đường đi bộ từ phòng trực SOS.
                    </Text>
                  ) : null}
                  {activeMap && sosRouteState.route.mapId && sosRouteState.route.mapId !== activeMap.mapId ? (
                    <Text style={styles.sosRouteWarnNote}>
                      Bạn đang xem bản đồ khác. Bấm Tải lại để quay về bản đồ chứa sự cố SOS.
                    </Text>
                  ) : null}
                  <View style={styles.sosRouteActions}>
                    {!sosRouteState.route.isPreviewOnly && mapCompletionUi.visible ? (
                      <TouchableOpacity
                        style={[
                          styles.sosRouteCompleteBtn,
                          isCompletingSosOnMap && { opacity: 0.65 },
                        ]}
                        onPress={handleOpenCompleteSosOnMap}
                        disabled={isCompletingSosOnMap}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                      >
                        {isCompletingSosOnMap ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <CheckCircle2 size={13} color="#FFFFFF" />
                            <Text style={styles.sosRouteCompleteText}>
                              {mapCompletionUi.buttonLabel}
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.sosRouteRetryBtn}
                      onPress={() => setSosRouteReloadTick((t) => t + 1)}
                    >
                      <RefreshCw size={12} color="#C2410C" />
                      <Text style={styles.sosRouteRetryText}>Tải lại tuyến</Text>
                    </TouchableOpacity>
                  </View>
                  {!sosRouteState.route.isPreviewOnly &&
                  !mapCompletionUi.visible &&
                  mapCompletionUi.disabledReason ? (
                    <Text style={styles.sosRouteSubHint}>{mapCompletionUi.disabledReason}</Text>
                  ) : null}
                </>
              ) : (
                <>
                  <View style={styles.sosRouteHeaderRow}>
                    <Text
                      style={[
                        styles.sosRouteTitle,
                        sosRouteState.kind === 'ERROR' ? { color: '#991B1B' } : { color: '#92400E' },
                      ]}
                    >
                      {sosRouteState.kind === 'ERROR'
                        ? 'Lỗi tải tuyến đường SOS'
                        : sosRouteState.kind === 'HASH_MISMATCH'
                        ? 'Phiên bản ảnh bản đồ không khớp'
                        : sosRouteState.fallbackLocations
                        ? 'Đã ghi nhận vị trí · Chưa có đường đi'
                        : 'Chưa có tuyến đi bộ'}
                    </Text>
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Đóng tuyến SOS" hitSlop={10} onPress={handleCloseSosRoute}>
                      <X size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.sosRouteMeta}>
                    {sosRouteState.kind === 'ERROR' || sosRouteState.kind === 'HASH_MISMATCH'
                      ? userMessage(sosRouteState.message, 'Vui lòng thử tải lại tuyến đường.')
                      : userMessage(sosRouteState.reason, 'Chưa thể tính tuyến đường từ dữ liệu hiện có.')}
                  </Text>
                  {sosRouteState.kind === 'UNAVAILABLE' && sosRouteState.fallbackLocations ? (
                    <>
                      <Text style={styles.sosRouteMeta}>
                        Cơ sở vị trí:{' '}
                        {formatDestinationBasisLabel(sosRouteState.fallbackLocations.destinationBasis)}
                        {typeof sosRouteState.fallbackLocations.cameraRangeM === 'number'
                          ? ` · Độ sâu: ${sosRouteState.fallbackLocations.cameraRangeM.toFixed(2)} m`
                          : typeof sosRouteState.fallbackLocations.estimatedRangeM === 'number'
                          ? ` · Độ sâu ước tính: ${sosRouteState.fallbackLocations.estimatedRangeM.toFixed(2)} m`
                          : ''}
                      </Text>
                      {(sosRouteState.fallbackLocations.patientLocation ||
                        sosRouteState.fallbackLocations.estimatedPatientLocation) && (
                        <Text style={styles.sosRouteMeta}>
                          {sosRouteState.fallbackLocations.patientLocation
                            ? `Vị trí người té (RGB-D): X ${sosRouteState.fallbackLocations.patientLocation.x.toFixed(2)} m · Y ${sosRouteState.fallbackLocations.patientLocation.y.toFixed(2)} m`
                            : `Vị trí người té (ước tính${
                                sosRouteState.fallbackLocations.estimateMethod
                                  ? ` · ${sosRouteState.fallbackLocations.estimateMethod}`
                                  : ''
                              }): X ${sosRouteState.fallbackLocations.estimatedPatientLocation!.x.toFixed(2)} m · Y ${sosRouteState.fallbackLocations.estimatedPatientLocation!.y.toFixed(2)} m`}
                        </Text>
                      )}
                    </>
                  ) : null}
                  <Text style={styles.sosRouteSubHint}>
                    Bạn có thể tải lại khi có thông tin vị trí mới.
                  </Text>
                  <View style={styles.sosRouteActions}>
                    {mapCompletionUi.visible ? (
                      <TouchableOpacity
                        style={[
                          styles.sosRouteCompleteBtn,
                          isCompletingSosOnMap && { opacity: 0.65 },
                        ]}
                        onPress={handleOpenCompleteSosOnMap}
                        disabled={isCompletingSosOnMap}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                      >
                        {isCompletingSosOnMap ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <CheckCircle2 size={13} color="#FFFFFF" />
                            <Text style={styles.sosRouteCompleteText}>
                              {mapCompletionUi.buttonLabel}
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.sosRouteRetryBtn}
                      onPress={() => setSosRouteReloadTick((t) => t + 1)}
                    >
                      <RefreshCw size={12} color="#B45309" />
                      <Text style={styles.sosRouteRetryText}>Thử tải lại</Text>
                    </TouchableOpacity>
                  </View>
                  {!mapCompletionUi.visible && mapCompletionUi.disabledReason ? (
                    <Text style={styles.sosRouteSubHint}>{mapCompletionUi.disabledReason}</Text>
                  ) : null}
                </>
              )}
            </View>
          )}

          {canViewRobotCamera && !activeRestrictedZone && sosRouteState.kind === 'IDLE' && resolvedPendingCloseIncident ? (
            <View style={styles.sosPendingCloseCard}>
              <View style={styles.sosRouteHeaderRow}>
                <Text style={styles.sosPendingCloseTitle}>
                  Đã giải quyết sự cố · Chờ đóng hoàn tất
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Ẩn thông báo chờ đóng sự cố"
                  hitSlop={10}
                  onPress={() => {
                    setResolvedPendingCloseIncident(null);
                    setMapCompletionFeedback(null);
                  }}
                >
                  <X size={16} color="#64748B" />
                </TouchableOpacity>
              </View>
              {mapCompletionFeedback ? (
                <Text style={styles.sosRouteMeta}>{mapCompletionFeedback}</Text>
              ) : null}
              <View style={styles.sosRouteActions}>
                <TouchableOpacity
                  style={[
                    styles.sosRouteCompleteBtn,
                    isCompletingSosOnMap && { opacity: 0.65 },
                  ]}
                  onPress={() => void completeOnMap(resolvedPendingCloseIncident, true)}
                  disabled={isCompletingSosOnMap}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                >
                  {isCompletingSosOnMap ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <CheckCircle2 size={13} color="#FFFFFF" />
                      <Text style={styles.sosRouteCompleteText}>
                        {getMapSosCompletionUiState({
                          incident: resolvedPendingCloseIncident,
                          actor: currentUser,
                        }).buttonLabel || 'Đóng hoàn tất sự cố (Thử lại)'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {/* Thẻ cảnh báo vùng cấm đang ghim trên bản đồ */}
          {canViewRobotCamera && activeRestrictedZone ? (
            <View
              style={[
                styles.sosRouteCard,
                activeRestrictedZone.isFalseAlarm
                  ? styles.sosRouteCardWarning
                  : styles.sosRouteCardError,
              ]}
            >
              <View style={styles.sosRouteHeaderRow}>
                <ShieldAlert
                  size={16}
                  color={activeRestrictedZone.isFalseAlarm ? '#B45309' : '#DC2626'}
                />
                <Text
                  style={[
                    styles.sosRouteTitle,
                    { color: activeRestrictedZone.isFalseAlarm ? '#92400E' : '#991B1B' },
                  ]}
                  numberOfLines={2}
                >
                  Xâm nhập vùng cấm · {activeRestrictedZone.zoneName}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Đóng ghim vùng cấm"
                  hitSlop={10}
                  onPress={() =>
                    clearActiveRestrictedZone(
                      activeRestrictedZone.alertId,
                      currentServerUrl,
                      currentAccountKey
                    )
                  }
                >
                  <X size={16} color="#64748B" />
                </TouchableOpacity>
              </View>
              <Text style={styles.sosRouteMeta}>
                Trạng thái: {activeRestrictedZone.statusLabel}
              </Text>
              <Text style={styles.sosRouteMeta}>
                {activeRestrictedZone.xM !== null && activeRestrictedZone.yM !== null
                  ? `Tọa độ: X ${activeRestrictedZone.xM.toFixed(2)}m · Y ${activeRestrictedZone.yM.toFixed(2)}m${
                      activeRestrictedZone.rangeM !== null
                        ? ` · Cách camera ${activeRestrictedZone.rangeM.toFixed(2)}m`
                        : ''
                    }`
                  : 'Đang đánh dấu theo tâm vùng cấm trên bản đồ.'}
              </Text>
              {activeRestrictedZone.reviewReason ? (
                <Text style={styles.sosRouteSubHint}>
                  Lý do: {activeRestrictedZone.reviewReason}
                </Text>
              ) : null}
              <View style={styles.sosRouteActions}>
                {activeRestrictedZone.status === 'OPEN' ||
                activeRestrictedZone.status === 'ACKNOWLEDGED' ? (
                  <TouchableOpacity
                    style={[
                      styles.sosRouteCompleteBtn,
                      isResolvingRestrictedOnMap && { opacity: 0.65 },
                    ]}
                    onPress={() => void handleResolveRestrictedOnMap()}
                    disabled={isResolvingRestrictedOnMap}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    {isResolvingRestrictedOnMap ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <CheckCircle2 size={13} color="#FFFFFF" />
                        <Text style={styles.sosRouteCompleteText}>Hoàn tất xử lý</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.sosRouteRetryBtn}
                  onPress={() =>
                    clearActiveRestrictedZone(
                      activeRestrictedZone.alertId,
                      currentServerUrl,
                      currentAccountKey
                    )
                  }
                  activeOpacity={0.85}
                  accessibilityRole="button"
                >
                  <Text style={[styles.sosRouteRetryText, { color: '#475569' }]}>
                    Đóng ghim
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {/* Map Viewer */}
          <View style={styles.mapInnerContainer}>
            {activeMap ? (
              <BackendHospitalMap
                map={activeMap}
                metadata={mapImageMetadata}
                presentation={mapPresentation}
                endpoints={activeMapEndpoints}
                zones={backendZones}
                token={authToken}
                selectedEndpointId={selectedEndpointId}
                onSelectEndpoint={handleSelectBackendEndpoint}
                robotPose={robotPose}
                isPoseLive={isPoseLive}
                poseEpoch={poseEpoch}
                plannedPath={activeRestrictedZone || renderableSosRoute ? null : robotSnapshot?.navigationPlan?.points || null}
                sosRoute={renderableSosRoute}
                restrictedMarker={canViewRobotCamera ? activeRestrictedZone : null}
              />
            ) : isLoadingFacility ? (
              <View style={styles.backendMapState}>
                <ActivityIndicator size="small" color={Colors.hero} />
                <Text style={styles.backendMapStateText}>Đang tải bản đồ…</Text>
              </View>
            ) : (
              <View style={styles.backendMapState}>
                <Text style={styles.backendMapStateText}>
                  {facilityError || 'Chưa có bản đồ khả dụng.'}
                </Text>
                <TouchableOpacity onPress={fetchFacilityData} style={styles.mapPickerChevron}>
                  <RefreshCw size={15} color={Colors.hero} />
                </TouchableOpacity>
              </View>
            )}
          </View>

          <View style={styles.mapCardFooter}>
            <MapPin size={15} color={Colors.primary} />
            <Text style={styles.mapCardFooterText}>
              {activeRestrictedZone ? 'Vị trí ghi nhận khi có cảnh báo vùng cấm.'
                : renderableSosRoute ? 'Đường đi bộ dành cho nhân viên trực SOS.'
                : 'Chạm vào phòng hoặc điểm đến để điều robot.'}
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* ========================================================
          MODAL 1: HÀNG ĐỢI NHIỆM VỤ (Hình 4) — Hỗ trợ kéo tay đóng & chạm ra ngoài đóng
      ======================================================== */}
      <SwipeableOverlaySheet
        visible={showQueueSheet}
        onClose={() => setShowQueueSheet(false)}
        dismissEnabled={!cancellingJobId && !cancellingRequestId}
        variant="bottom"
        backdropColor="rgba(0, 0, 0, 0.45)"
        showHandle
        handleColor="#CBD5E1"
        sheetStyle={[styles.sheetContainer, { maxHeight: '82%', paddingTop: 4 }]}
      >
        {({ onScroll, headerPanHandlers, requestDismiss }) => (
          <>
            <View
              {...headerPanHandlers}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.queueSheetTitle}>Hàng đợi robot</Text>
                <Text style={styles.queueSheetSubtitle}>
                  {queueCounts.running} đang chạy · {queueCounts.queuedJobs} đang chờ
                </Text>
              </View>
              {isLoadingQueue || isLoadingJobs ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : (
                <TouchableOpacity
                  onPress={() => {
                    fetchDeliveryQueue();
                    fetchJobs();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Tải lại hàng đợi"
                  style={styles.queueRefreshBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <RefreshCw size={15} color={Colors.primaryDark} />
                </TouchableOpacity>
              )}
            </View>

            {/* Tab Switcher: Nhiệm vụ Robot vs Đơn vận chuyển */}
            <View {...headerPanHandlers} style={styles.queueTabRow}>
              <TouchableOpacity
                style={[styles.queueTabBtn, queueTab === 'jobs' && styles.queueTabBtnActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: queueTab === 'jobs' }}
                onPress={() => setQueueTab('jobs')}
                activeOpacity={0.8}
              >
                <Text style={[styles.queueTabText, queueTab === 'jobs' && styles.queueTabTextActive]}>
                  Nhiệm vụ Robot ({sortedQueueJobs.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.queueTabBtn, queueTab === 'deliveries' && styles.queueTabBtnActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: queueTab === 'deliveries' }}
                onPress={() => setQueueTab('deliveries')}
                activeOpacity={0.8}
              >
                <Text style={[styles.queueTabText, queueTab === 'deliveries' && styles.queueTabTextActive]}>
                  Đơn vận chuyển ({deliveryRequests.length})
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ marginVertical: 4 }}
              bounces={false}
              onScroll={onScroll}
              scrollEventThrottle={16}
            >
              {queueTab === 'jobs' ? (
                /* TAB 1: NHIỆM VỤ ROBOT (JOBS REALTIME TỪ BACKEND) */
                <View style={styles.queueList}>
                  {sortedQueueJobs.length > 0 ? (
                    sortedQueueJobs.map((job) => {
                      const canCancelJob =
                        ['QUEUED', 'ACCEPTED', 'RUNNING', 'SUSPENDING', 'SUSPENDED'].includes(job.status) &&
                        !needsCloseStatus(job);
                      const isCancelling = cancellingJobId === job.jobId;
                      const statusBadge = formatJobStatusVi(job.status, {
                        cancelRequestedAt: job.cancelRequestedAt,
                        queuePosition: queuePositions[job.jobId],
                      });
                      const matchedDelivery = job.serviceRequestId
                        ? deliveriesByRequestId[job.serviceRequestId.toLowerCase()] || null
                        : null;
                      const display = getJobDisplayInfo(job, endpoints, matchedDelivery);

                      return (
                        <TouchableOpacity
                          key={job.jobId}
                          style={styles.jobCard}
                          onPress={() => openTimeline(job, matchedDelivery)}
                          activeOpacity={0.8}
                        >
                          <View style={styles.jobCardTop}>
                            <View style={{ flex: 1, marginRight: 8 }}>
                              <Text style={styles.jobTitleText} numberOfLines={3}>
                                {display.icon} {display.title}
                              </Text>
                              <Text style={styles.jobSubtitleText}>
                                {display.category}
                              </Text>
                            </View>
                            <View style={[styles.jobBadge, { backgroundColor: statusBadge.bg }]}>
                              <Text style={[styles.jobBadgeText, { color: statusBadge.color }]}>{statusBadge.label}</Text>
                            </View>
                          </View>

                          <View style={styles.jobDetailBox}>
                            <View style={styles.jobDetailRow}>
                              <MapPin size={12} color={Colors.primary} />
                              <Text style={styles.jobDetailText} numberOfLines={3}>
                                Đích đến: <Text style={{ fontWeight: '700', color: Colors.textPrimary }}>{display.destinationName}</Text>
                                {display.originName ? ` (Từ: ${display.originName})` : ''}
                              </Text>
                            </View>
                            <View style={styles.jobDetailRow}>
                              <Clock size={12} color={Colors.textMuted} />
                              <Text style={styles.jobDetailText}>
                                Khởi tạo: {job.queuedAt ? new Date(job.queuedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa tạo'}
                                {' · '}Ưu tiên: <Text style={{ fontWeight: '600', color: Colors.textPrimary }}>{display.priorityLabel}</Text>
                              </Text>
                            </View>
                          </View>

                          {canCancelJob && (
                            <TouchableOpacity
                              style={styles.jobCancelBtn}
                              onPress={() => handleCancelJob(job.jobId)}
                              activeOpacity={0.8}
                              disabled={isCancelling}
                            >
                              {isCancelling ? (
                                <ActivityIndicator size="small" color="#EF4444" />
                              ) : (
                                <>
                                  <Trash2 size={13} color="#EF4444" />
                                  <Text style={styles.jobCancelText}>Hủy nhiệm vụ này</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </TouchableOpacity>
                      );
                    })
                  ) : (
                    <View style={styles.sampleDataBanner}>
                      <Text style={styles.sampleDataText}>
                        (Hiện chưa có nhiệm vụ nào trong hàng đợi · Chọn phòng trên sơ đồ để điều robot)
                      </Text>
                    </View>
                  )}
                </View>
              ) : (
                /* TAB 2: ĐƠN VẬN CHUYỂN */
                <View style={styles.queueList}>
                  {deliveryRequests.length === 0 && (
                    <View style={styles.sampleDataBanner}>
                      <Text style={styles.sampleDataText}>
                        Chưa có đơn vận chuyển trên máy chủ.
                      </Text>
                    </View>
                  )}
                  {deliveryRequests.map((req, idx) => {
                    const reqId = resolveDeliveryRequestId(req);
                    const linkedJob = reqId
                      ? jobs.find(
                          (job) =>
                            job.serviceRequestId &&
                            job.serviceRequestId.toLowerCase() === reqId.toLowerCase()
                        ) || null
                      : null;
                    const reqStatusBadge = linkedJob
                      ? formatJobStatusVi(linkedJob.status, {
                          cancelRequestedAt: linkedJob.cancelRequestedAt,
                          queuePosition: queuePositions[linkedJob.jobId],
                        })
                      : formatServiceRequestStatusVi(req.request?.status);
                    const pickupEpName = req.pickupEndpointId
                      ? endpoints.find((e) => e.endpointId === req.pickupEndpointId)?.endpointName
                      : undefined;
                    const deliveryEpId = req.resolvedDeliveryEndpointId || req.deliveryEndpointId;
                    const deliveryEpName = deliveryEpId
                      ? endpoints.find((e) => e.endpointId === deliveryEpId)?.endpointName
                      : undefined;
                    const itemTitle =
                      req.items?.[0]?.itemName ||
                      req.request?.requestNote ||
                      req.request?.title ||
                      'Đơn vận chuyển';
                    const canCancelPendingReq =
                      !linkedJob &&
                      Boolean(reqId) &&
                      ['SUBMITTED', 'QUEUED'].includes(String(req.request?.status || '').toUpperCase()) &&
                      !req.request?.cancelledAt;
                    const isCancellingReq = Boolean(reqId && cancellingRequestId === reqId);

                    return (
                      <TouchableOpacity
                        key={reqId || `delivery-${idx}`}
                        style={styles.queueCard}
                        onPress={() => {
                          setShowQueueSheet(false);
                          openTimeline(linkedJob, req);
                        }}
                        activeOpacity={0.75}
                      >
                        <View style={[styles.queueNumberBadge, { backgroundColor: Colors.actionSurface }]}>
                          <Text style={styles.queueNumberText}>{idx + 1}</Text>
                        </View>
                        <View style={styles.queueCardContent}>
                          <View style={styles.deliveryQueueHeaderRow}>
                            <Text style={[styles.queueItemTitle, { flex: 1 }]} numberOfLines={1}>
                              📦 {userMessage(itemTitle, 'Đơn vận chuyển')}
                            </Text>
                            <View style={[styles.jobBadge, { backgroundColor: reqStatusBadge.bg }]}>
                              <Text style={[styles.jobBadgeText, { color: reqStatusBadge.color }]}>
                                {reqStatusBadge.label}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.queueItemSubtitle} numberOfLines={2}>
                            {pickupEpName || deliveryEpName
                              ? `${pickupEpName || 'Điểm lấy'} → ${deliveryEpName || req.recipientName || 'Điểm giao'}`
                              : `Đến: ${req.recipientName || 'Nhân viên trực'}`}
                            {req.recipientName ? ` · Nhận: ${req.recipientName}` : ''}
                          </Text>
                          {canCancelPendingReq && reqId && (
                            <TouchableOpacity
                              style={[styles.jobCancelBtn, { marginTop: 6 }]}
                              onPress={() => handleCancelServiceRequest(reqId)}
                              activeOpacity={0.8}
                              disabled={isCancellingReq}
                            >
                              {isCancellingReq ? (
                                <ActivityIndicator size="small" color="#EF4444" />
                              ) : (
                                <>
                                  <Trash2 size={13} color="#EF4444" />
                                  <Text style={styles.jobCancelText}>Hủy đơn chờ</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </View>
                        <ArrowRight size={16} color={Colors.primary} />
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            <TouchableOpacity
              style={styles.sheetCloseButton}
              onPress={requestDismiss}
              activeOpacity={0.8}
            >
              <Text style={styles.sheetCloseButtonText}>Đóng</Text>
            </TouchableOpacity>
          </>
        )}
      </SwipeableOverlaySheet>

      {/* ========================================================
          MODAL 2: TIẾN TRÌNH & CHI TIẾT NHIỆM VỤ (Hình 2 & 3)
      ======================================================== */}
      <SwipeableOverlaySheet
        visible={showTimelineSheet}
        onClose={() => setShowTimelineSheet(false)}
        variant="bottom"
        backdropColor="rgba(0, 0, 0, 0.45)"
        showHandle
        handleColor="#CBD5E1"
        sheetStyle={[styles.sheetContainer, { maxHeight: '88%', paddingTop: 4 }]}
      >
        {({ onScroll, requestDismiss }) => (
          <ScrollView
            showsVerticalScrollIndicator={false}
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
              {/* Task Header Box */}
              <View style={styles.taskDetailHeader}>
                <View style={[styles.taskDetailIconBox, { backgroundColor: '#EDF5FA' }]}>
                  {timelineDisplay?.isDelivery ? (
                    <Package size={24} color={Colors.primaryDark} />
                  ) : (
                    <Navigation size={24} color={Colors.primaryDark} />
                  )}
                </View>
                <View style={styles.taskDetailInfo}>
                  <Text style={styles.taskDetailTitle}>
                    {userMessage(timelineTitle, 'Chi tiết nhiệm vụ')}
                  </Text>
                  <Text style={styles.taskDetailSubtitle}>Trạng thái: {timelineStatus}</Text>
                </View>
              </View>

              {/* Thông tin thực tế từ job/delivery */}
              <View style={styles.badgesRow}>
                <View style={[styles.badgeBlue, { backgroundColor: timelineStatusBadge.bg }]}>
                  <Text style={[styles.badgeBlueText, { color: timelineStatusBadge.color }]}>{timelineStatus}</Text>
                </View>
                {selectedTimelineJob && (
                  <View style={styles.badgeTeal}>
                    <Text style={styles.badgeTealText}>Ưu tiên {selectedTimelineJob.priority}</Text>
                  </View>
                )}
                {timelineDelivery?.requiresConfirmation && (
                  <View style={[styles.badgeRed, { backgroundColor: '#EDF5FA' }]}>
                    <Text style={[styles.badgeRedText, { color: Colors.primaryDark }]}>Cần xác nhận giao nhận</Text>
                  </View>
                )}
              </View>

              {showTimelineSheet && isFocused && appState === 'active' && selectedTimelineJob &&
                currentUser?.accountId && needsCloseStatus(selectedTimelineJob) && (
                <JobClosePanel key={selectedTimelineJob.jobId} jobId={selectedTimelineJob.jobId}
                  accountId={currentUser.accountId} onClosed={() => { void fetchJobs(); }} />
              )}

              {/* Route Card */}
              <View style={styles.routeCard}>
                <View style={styles.routeItem}>
                  <Text style={styles.routeLabel}>TỪ</Text>
                  <Text style={styles.routeName}>{timelineOrigin || 'Không có dữ liệu'}</Text>
                </View>
                <ArrowRight size={18} color={Colors.textSecondary} style={{ marginHorizontal: 8 }} />
                <View style={styles.routeItem}>
                  <Text style={styles.routeLabel}>ĐẾN</Text>
                  <Text style={styles.routeName}>{timelineDestination || 'Không có dữ liệu'}</Text>
                </View>
              </View>

              <Text style={styles.timelineSectionTitle}>Lịch sử nhiệm vụ</Text>
              <View style={styles.timelineList}>
                {isLoadingJobEvents ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : jobEvents.length === 0 ? (
                  <Text style={styles.sampleDataText}>
                    {selectedTimelineJob
                      ? 'Chưa có sự kiện cho nhiệm vụ này.'
                      : 'Đơn vận chuyển này chưa được liên kết với một job robot.'}
                  </Text>
                ) : jobEvents.map((event, index) => {
                  const isLast = index === jobEvents.length - 1;
                  const isInProgress = isLast && selectedTimelineJob?.status === 'RUNNING';

                  return (
                    <View key={event.jobEventId} style={styles.timelineItem}>
                      {/* Left icon / connector */}
                      <View style={styles.timelineLeftColumn}>
                        {!isInProgress && (
                          <View style={styles.timelineCheckCircle}>
                            <Check size={12} color="#FFFFFF" strokeWidth={3} />
                          </View>
                        )}
                        {isInProgress && (
                          <Animated.View
                            style={[
                              styles.timelineActiveCircle,
                              { transform: [{ scale: pulseAnim }] },
                            ]}
                          >
                            <View style={styles.timelineActiveInner} />
                          </Animated.View>
                        )}
                        {!isLast && (
                          <View
                            style={[
                              styles.timelineLine,
                              styles.timelineLineCompleted,
                            ]}
                          />
                        )}
                      </View>

                      {/* Right content */}
                      <View style={styles.timelineRightContent}>
                        <Text
                          style={[
                            styles.timelineLabel,
                            !isInProgress && styles.timelineLabelCompleted,
                            isInProgress && styles.timelineLabelActive,
                          ]}
                        >
                          {event.eventType}{event.newStatus ? ` · ${event.newStatus}` : ''}
                        </Text>
                        <Text style={styles.timelineSubtext}>
                          {event.occurredAt ? new Date(event.occurredAt).toLocaleString('vi-VN') : event.producerType}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>

              {timelineNote ? (
                <View style={styles.noteBox}>
                  <Text style={styles.noteBoxLabel}>Ghi chú nhiệm vụ</Text>
                  <Text style={styles.noteBoxContent}>{timelineNote}</Text>
                </View>
              ) : null}

              {/* Close Button */}
              <TouchableOpacity
                style={styles.sheetCloseButton}
                onPress={requestDismiss}
                activeOpacity={0.8}
              >
                <Text style={styles.sheetCloseButtonText}>Đóng</Text>
              </TouchableOpacity>
          </ScrollView>
        )}
      </SwipeableOverlaySheet>

      {/* ========================================================
          MODAL 3: XÁC NHẬN TẠM DỪNG (Hình 1)
      ======================================================== */}
      <SwipeableOverlaySheet
        visible={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        variant="bottom"
        backdropColor="rgba(0, 0, 0, 0.6)"
        showHandle
        handleColor="#E2E8F0"
        sheetStyle={styles.confirmBox}
      >
        {({ requestDismiss }) => (
          <>
            <View style={styles.warningIconCircle}>
              <AlertTriangle size={32} color={Colors.danger} strokeWidth={2.5} />
            </View>
            <Text style={styles.confirmTitle}>Dừng khẩn cấp robot</Text>
            <Text style={styles.confirmSubtitle}>Hãy nhấn nút dừng khẩn trên thân robot. Ứng dụng chưa hỗ trợ gửi lệnh dừng từ xa.</Text>

            <View style={styles.confirmBtnRow}>
              <TouchableOpacity
                style={styles.confirmAcceptBtn}
                accessibilityRole="button"
                onPress={requestDismiss}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmAcceptText}>Đã hiểu</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </SwipeableOverlaySheet>

      {/* ========================================================
          MODAL 4: ĐIỀU ROBOT ĐẾN PHÒNG (Room Selection)
      ======================================================== */}
      <SwipeableOverlaySheet
        visible={showRoomSheet}
        onClose={() => setShowRoomSheet(false)}
        dismissEnabled={!isDispatching}
        variant="bottom"
        backdropColor="rgba(0, 0, 0, 0.45)"
        showHandle
        handleColor="#CBD5E1"
        sheetStyle={[styles.sheetContainer, { paddingTop: 4 }]}
      >
        {({ headerPanHandlers, requestDismiss }) => (
          <>
            <View {...headerPanHandlers}>
              <Text style={styles.sheetRoomName}>{selectedRoom?.name}</Text>
              <Text style={styles.sheetLabel}>
                {['Điểm đích', selectedRoom?.badge, activeFloor?.floorName].filter(Boolean).join(' · ')}
              </Text>
            </View>

            {/* Chế độ điều robot (Navigation vs Escort) */}
            <View style={styles.dispatchModeRow}>
              <TouchableOpacity
                style={[styles.dispatchModeBtn, dispatchMode === 'NAV' && styles.dispatchModeBtnActive]}
                onPress={() => setDispatchMode('NAV')}
                activeOpacity={0.8}
              >
                <Navigation size={14} color={dispatchMode === 'NAV' ? Colors.primary : Colors.textSecondary} />
                <Text style={[styles.dispatchModeText, dispatchMode === 'NAV' && styles.dispatchModeTextActive]}>
                  Tự hành
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.dispatchModeBtn, dispatchMode === 'ESCORT' && styles.dispatchModeBtnActive]}
                onPress={() => setDispatchMode('ESCORT')}
                activeOpacity={0.8}
              >
                <UserCheck size={14} color={dispatchMode === 'ESCORT' ? Colors.primary : Colors.textSecondary} />
                <Text style={[styles.dispatchModeText, dispatchMode === 'ESCORT' && styles.dispatchModeTextActive]}>
                  Dẫn đường bệnh nhân
                </Text>
              </TouchableOpacity>
            </View>

            {/* Thông số vị trí đích */}
            <View style={styles.dispatchMetaBox}>
              <Text style={styles.dispatchMetaTitle}>{userMessage(robotData?.robotName || robotData?.robotCode, 'Robot')}</Text>
              <Text style={styles.dispatchMetaText}>
                Bản đồ: {activeMap?.mapName || 'Bản đồ bệnh viện'}
              </Text>
              <Text style={[styles.dispatchMetaText, { color: Colors.textMuted, fontSize: 11, marginTop: 2 }]}>
                {dispatchMode === 'ESCORT'
                  ? 'Robot sẽ di chuyển tốc độ an toàn (0.2 m/s) và hướng dẫn bệnh nhân tới phòng.'
                  : 'Robot sẽ tự tìm đường tối ưu để tới phòng.'}
              </Text>
            </View>

            <View style={styles.sheetButtons}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={requestDismiss}
                disabled={isDispatching}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sendBtn}
                onPress={handleDispatchRobot}
                disabled={isDispatching}
                activeOpacity={0.8}
              >
                {isDispatching ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.sendBtnText}>
                    {dispatchMode === 'ESCORT' ? 'Dẫn đường ngay' : 'Gửi robot'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </>
        )}
      </SwipeableOverlaySheet>

      {/* ========================================================
          MODAL 5: CUỘC GỌI & STREAM SOS KHẨN CẤP
      ======================================================== */}
      <SOSCallModal
        visible={showSOSCall}
        robotName={robotData?.robotName || 'Robot chưa xác định'}
        location={selectedRoom?.name || 'Chưa có vị trí'}
        onAccept={() => {
          setShowSOSCall(false);
          setShowSOSStream(true);
        }}
        onDecline={() => setShowSOSCall(false)}
      />

      <SOSStreamModal
        visible={showSOSStream}
        robotId={robotData?.robotId}
        battery={robotBattery}
        robotName={robotData?.robotName || 'Robot chưa xác định'}
        location={selectedRoom?.name || 'Chưa có vị trí'}
        onClose={() => setShowSOSStream(false)}
      />

      {/* ========================================================
          DROPDOWN CHỌN MAP TỪ BACKEND
      ======================================================== */}
      <SwipeableOverlaySheet
        visible={showMapPicker}
        onClose={() => setShowMapPicker(false)}
        variant="bottom"
        backdropColor="rgba(0, 0, 0, 0.45)"
        showHandle
        handleColor="#CBD5E1"
        sheetStyle={[
          styles.sheetContainer,
          { maxHeight: '78%', paddingTop: 4 },
        ]}
      >
        {({ onScroll, headerPanHandlers, requestDismiss }) => (
          <>
            <View {...headerPanHandlers} style={styles.mapPickerModalHeader}>
              <View>
                <Text style={styles.queueSheetTitle}>Chọn bản đồ</Text>
              </View>
              <TouchableOpacity onPress={requestDismiss} accessibilityRole="button" accessibilityLabel="Đóng danh sách bản đồ" hitSlop={10}>
                <X size={20} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.mapPickerHelp}>
              {availableMaps.length} bản đồ khả dụng
            </Text>

            <ScrollView
              style={styles.mapPickerList}
              showsVerticalScrollIndicator={false}
              bounces={false}
              onScroll={onScroll}
              scrollEventThrottle={16}
            >
              {availableMaps.map((map) => {
                const selected = map.mapId === activeMap?.mapId;
                const floor = backendFloors.find((item) => item.floorId === map.floorId);
                return (
                  <TouchableOpacity
                    key={map.mapId}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={[styles.mapPickerItem, selected && styles.mapPickerItemSelected]}
                    onPress={() => handleSelectBackendMap(map)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.mapPickerItemMain}>
                      <View style={styles.mapPickerItemTitleRow}>
                        <Text style={[styles.mapPickerItemName, selected && styles.mapPickerItemNameSelected]} numberOfLines={1}>
                          {map.mapName}
                        </Text>
                        <View
                          style={[
                            styles.mapStatusPill,
                            map.status === 'ACTIVE' ? styles.mapStatusPillActive : styles.mapStatusPillInactive,
                          ]}
                        >
                          <Text style={styles.mapStatusPillText}>
                            {map.status === 'ACTIVE' ? 'Đang hoạt động' : 'Tạm ngưng'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.mapPickerItemMeta}>
                        {floor?.floorName || 'Bản đồ bệnh viện'}
                      </Text>
                    </View>
                    {selected && <Check size={20} color={Colors.primary} strokeWidth={3} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </>
        )}
      </SwipeableOverlaySheet>

      {/* ========================================================
          MODAL 7: MÀN HÌNH CẢM ỨNG GẮN TRÊN ROBOT (ROBOT INTERFACE KIOSK)
      ======================================================== */}
      <BackendRobotMonitorModal
        visible={canViewRobotCamera && !activeRestrictedZone && showRobotMonitor}
        onClose={() => setShowRobotMonitor(false)}
        robot={robotData}
        battery={robotBattery}
        map={activeMap}
        metadata={mapImageMetadata}
        endpoints={activeMapEndpoints}
        zones={backendZones}
        token={authToken}
        activeJob={activeRobotJob}
        activeJobId={robotSnapshot?.activeJobId || activeRobotJob?.jobId || null}
        robotPose={robotPose}
        isPoseLive={isPoseLive}
        plannedPath={robotSnapshot?.navigationPlan?.points || null}
      />

      {/* ========================================================
          MODAL 8: TUẦN TRA, ĐẶT LỊCH, SSE JOB & CHÍNH SÁCH PIN
      ======================================================== */}
      <PatrolScheduleModal
        visible={showPatrolModal}
        onClose={() => setShowPatrolModal(false)}
        initialTab={patrolModalInitialTab}
        activeMap={activeMap}
        availableMaps={availableMaps}
        endpoints={endpoints}
        rooms={backendRooms}
        primaryRobot={robotData}
        primaryRobotSnapshot={robotSnapshot}
        primaryRobotBattery={robotBattery}
        primaryBatteryPolicy={robotBatteryPolicy}
        authToken={authToken}
        userRole={currentUser?.role}
        accountScopeKey={`${currentServerUrl}::${currentAccountKey || 'anonymous'}`}
        onPatrolStateChanged={() => {
          void fetchJobs();
          void refreshPatrolSchedulesCount();
        }}
        onOpenStaffPatrol={() => {
          setShowPatrolModal(false);
          navigation.navigate('Explore', {
            openPatrol: true,
            patrolMode: hasOpenPatrolJob ? 'monitor' : 'create',
            focusJobNonce: Date.now(),
          });
        }}
      />

      <SosCompletionSheet
        visible={showCompleteSosSheet}
        title={mapCompletionUi.sheetTitle || 'Xác nhận kết thúc sự cố'}
        subtitle={mapCompletionUi.sheetSubtitle}
        placeholder={mapCompletionUi.defaultNotePlaceholder || 'Nhập ghi chú xử lý'}
        submitLabel={mapCompletionUi.buttonLabel || 'Xác nhận kết thúc sự cố'}
        quickNotes={mapCompletionUi.quickNotes}
        note={completeSosNote}
        error={completeSosNoteError}
        isSubmitting={isCompletingSosOnMap}
        onChangeNote={(txt) => {
          setCompleteSosNote(txt);
          if (completeSosNoteError) setCompleteSosNoteError(null);
        }}
        onClose={() => {
          if (!isCompletingSosOnMap) setCompletionIncidentId(null);
        }}
        onSubmit={() => {
          if (focusedSosIncident) void completeOnMap(focusedSosIncident, false);
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  mainScroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 12 },
  heroCard: {
    backgroundColor: Colors.surface, borderRadius: 15, borderWidth: 1,
    borderColor: Colors.border, padding: 13, gap: 12,
  },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  robotIcon: {
    width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.primaryLight,
    alignItems: 'center', justifyContent: 'center',
  },
  robotIdentity: { flex: 1, minWidth: 80, gap: 2 },
  heroTitle: { fontSize: 17, fontWeight: '700', color: Colors.textPrimary },
  heroMetaText: { fontSize: 12, lineHeight: 17, color: Colors.textSecondary },
  heroBatteryBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10,
    backgroundColor: Colors.primaryLight, paddingHorizontal: 8, minHeight: 44,
    maxWidth: '100%',
  },
  heroBatteryText: { fontSize: 11, fontWeight: '700', color: Colors.primary, flexShrink: 1 },
  heroActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  heroActionCol: {
    flexGrow: 1, flexBasis: 54, minHeight: 44, paddingHorizontal: 4, paddingVertical: 5,
    alignItems: 'center', justifyContent: 'center', gap: 3,
    borderRadius: 9, borderWidth: 1, borderColor: Colors.border,
  },
  heroActionBtn: { justifyContent: 'center', alignItems: 'center' },
  heroActionBadgeDot: {
    position: 'absolute', top: -2, right: -4, width: 7, height: 7, borderRadius: 4,
    borderWidth: 1, borderColor: Colors.surface,
  },
  emergencyAction: { borderColor: '#F0D5DC', backgroundColor: Colors.dangerSurface },
  heroBatteryAlertStrip: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.warningSurface,
    borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8,
  },
  heroBatteryAlertText: { flex: 1, fontSize: 12, lineHeight: 17, color: Colors.warningText },
  heroActionLabel: { textAlign: 'center', fontSize: 12, color: Colors.textPrimary, fontWeight: '600' },
  mapCard: {
    backgroundColor: Colors.surface, borderRadius: 15, padding: 11,
    borderWidth: 1, borderColor: Colors.border, gap: 10,
  },
  mapCardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  mapCardTitle: { fontSize: 17, fontWeight: '700', color: Colors.textPrimary, letterSpacing: -0.2 },
  mapCardSubtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  mapHeaderPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, borderColor: Colors.border,
    borderRadius: 9, borderWidth: 1, paddingHorizontal: 8,
  },
  mapHeaderPillText: { fontSize: 12, fontWeight: '600', color: Colors.primary },
  mapInnerContainer: { borderRadius: 10, overflow: 'hidden', backgroundColor: Colors.surfaceMuted },
  mapCardFooter: { flexDirection: 'row', gap: 7, alignItems: 'center', paddingVertical: 3 },
  mapCardFooterText: { flex: 1, fontSize: 12, color: Colors.textSecondary, lineHeight: 17 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brandSmall: { fontSize: 10, fontWeight: '700', color: Colors.textSecondary, letterSpacing: 0.5 },
  badgeOnDuty: {
    backgroundColor: '#D1FAE5',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeOnDutyText: { fontSize: 9, fontWeight: '700', color: Colors.emerald },
  staffName: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: Colors.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  logoutText: { fontSize: 12, fontWeight: '600', color: Colors.primary },

  // Sub Header
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  subHeaderLeft: { flex: 1 },
  digitalTwinLabel: { fontSize: 10, fontWeight: '600', color: Colors.primary, letterSpacing: 0.5 },
  clockText: { fontSize: 11, fontWeight: '700', color: Colors.textSecondary, marginTop: 1 },
  subHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sosButton: {
    backgroundColor: '#EF4444',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  sosButtonText: { fontSize: 12, fontWeight: '800', color: '#FFF' },
  cameraButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },

  // Map
  mapContainer: { padding: Spacing.sm },
  grid: { gap: 4 },
  gridRow: { flexDirection: 'row', gap: 4, height: 68 },
  room: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 4,
  },
  roomActive: {
    backgroundColor: '#CCFBF1',
    borderWidth: 2,
    borderColor: Colors.tealDark,
  },
  hallwayCol: { flex: 0.5, backgroundColor: '#EEF6FB' },
  hallwayCenter: { justifyContent: 'center', alignItems: 'center' },
  hallwayRow: {
    height: 28,
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FCD34D',
    flexDirection: 'row',
    paddingHorizontal: 8,
  },
  hallwayLabel: { fontSize: 9, fontWeight: '700', color: '#92400E', letterSpacing: 0.5 },
  roomName: { fontSize: 11, fontWeight: '600', color: Colors.textPrimary, textAlign: 'center' },
  entranceLabel: { fontSize: 8, color: Colors.textSecondary, textAlign: 'center' },
  staffOrangeBlock: {
    width: 22,
    height: 14,
    borderRadius: 4,
    backgroundColor: '#EA580C',
    marginLeft: 'auto',
  },

  // Robot Icon in Map
  robotTriangleWrapper: { alignItems: 'center', justifyContent: 'center' },
  robotPulseRing: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(16,185,129,0.25)',
  },
  robotTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 9,
    borderRightWidth: 9,
    borderBottomWidth: 16,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: Colors.emerald,
  },
  robotTargetDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#3B82F6',
    position: 'absolute',
    top: 6,
    right: 6,
  },

  // SOS Dot
  sosDotOuter: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(239,68,68,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosDotInner: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosDotText: { fontSize: 8, fontWeight: '800', color: '#FFF' },

  // Legend
  legend: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    paddingVertical: 8,
    flexWrap: 'wrap',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 10, color: Colors.textSecondary },

  // Dashboard (Hình 5)
  dashboardContainer: {
    backgroundColor: Colors.surface,
    marginHorizontal: Spacing.sm,
    marginBottom: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'hidden',
    ...Shadows.card,
  },
  dashboardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    backgroundColor: Colors.surfaceSubtle,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  statusTitle: { fontSize: 13, fontWeight: '800', color: Colors.textPrimary, letterSpacing: 0.5 },
  statusRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  batteryText: { fontSize: 13, fontWeight: '700', color: '#10B981' },
  dashboardBody: { padding: Spacing.md },

  // Info Cards Grid
  infoCardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: Spacing.md,
  },
  infoCard: {
    width: '48.5%',
    backgroundColor: '#F0F7FF',
    borderRadius: BorderRadius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E0EDFA',
  },
  infoCardLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textSecondary,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  infoCardValue: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary },

  // Action Rows
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  actionBtnLight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E0F2FE',
    borderRadius: BorderRadius.md,
    height: 40,
    gap: 4,
  },
  actionBtnLightText: { fontSize: 12, fontWeight: '600', color: Colors.primary },
  actionBtnOrange: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF3C7',
    borderRadius: BorderRadius.md,
    height: 40,
    gap: 4,
  },
  actionBtnOrangeText: { fontSize: 12, fontWeight: '600', color: '#D97706' },
  actionBtnRed: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEE2E2',
    borderRadius: BorderRadius.md,
    height: 40,
    gap: 4,
  },
  actionBtnRedText: { fontSize: 12, fontWeight: '600', color: '#EF4444' },

  manualControlBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E0F2FE',
    borderRadius: BorderRadius.md,
    height: 42,
    gap: 6,
  },
  manualControlText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  progressBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#D1FAE5',
    borderRadius: BorderRadius.md,
    height: 42,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  progressBtnText: { fontSize: 13, fontWeight: '700', color: Colors.tealDark },

  // Modal / Bottom Sheet General
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: Spacing.lg,
    paddingBottom: 36,
    ...Shadows.hero,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D4D4D8',
    alignSelf: 'center',
    marginBottom: 16,
  },
  sheetCloseButton: {
    height: 50,
    borderRadius: 16,
    backgroundColor: Colors.actionSurface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.md,
    ...Shadows.button,
  },
  sheetCloseButtonText: { fontSize: 15, fontWeight: '600', color: '#FFFFFF' },

  // Modal 1: Queue (Hình 4)
  queueSheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  sampleDataBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 12,
  },
  sampleDataText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },
  queueList: { gap: 10 },
  queueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0F7FF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E0EDFA',
    gap: 12,
  },
  queueNumberBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueNumberText: { fontSize: 13, fontWeight: '700', color: '#FFF' },
  queueCardContent: { flex: 1 },
  queueItemTitle: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary, marginBottom: 2 },
  queueItemSubtitle: { fontSize: 12, color: Colors.textSecondary },

  // Modal 2: Task Detail & Timeline (Hình 2 & 3)
  taskDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  taskDetailIconBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskDetailInfo: { flex: 1 },
  taskDetailTitle: { fontSize: 18, fontWeight: '700', color: Colors.textPrimary },
  taskDetailSubtitle: { fontSize: 12, color: Colors.textSecondary },

  badgesRow: { flexDirection: 'row', gap: 6, marginBottom: 14, flexWrap: 'wrap' },
  badgeRed: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeRedText: { fontSize: 11, fontWeight: '600', color: '#EF4444' },
  badgeTeal: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeTealText: { fontSize: 11, fontWeight: '600', color: Colors.tealDark },
  badgeBlue: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeBlueText: { fontSize: 11, fontWeight: '600', color: Colors.primary },

  routeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F0F7FF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E0EDFA',
    marginBottom: 16,
  },
  routeItem: { flex: 1 },
  routeLabel: { fontSize: 10, fontWeight: '700', color: Colors.textMuted },
  routeName: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary, marginTop: 2 },

  timelineSectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  timelineList: { paddingLeft: 6, marginBottom: 16 },
  timelineItem: { flexDirection: 'row', minHeight: 38 },
  timelineLeftColumn: { width: 26, alignItems: 'center' },
  timelineCheckCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineActiveCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#3B82F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineActiveInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  timelineUpcomingCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#E2E8F0',
  },
  timelineLine: {
    width: 2,
    flex: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 2,
  },
  timelineLineCompleted: { backgroundColor: Colors.emerald },
  timelineRightContent: { flex: 1, paddingLeft: 12, paddingBottom: 10 },
  timelineLabel: { fontSize: 13, color: Colors.textMuted },
  timelineLabelCompleted: { color: Colors.emerald, fontWeight: '600' },
  timelineLabelActive: { color: '#3B82F6', fontWeight: '700' },
  timelineSubtext: { fontSize: 11, color: '#3B82F6', marginTop: 2 },

  staffActionSectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  staffActionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  staffActionBtnOrange: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    height: 42,
    gap: 6,
  },
  staffActionTextOrange: { fontSize: 12, fontWeight: '600', color: '#D97706' },
  staffActionBtnTeal: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    height: 42,
    gap: 6,
  },
  staffActionTextTeal: { fontSize: 12, fontWeight: '600', color: Colors.tealDark },
  staffActionBtnBlue: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    height: 42,
    gap: 6,
  },
  staffActionTextBlue: { fontSize: 12, fontWeight: '600', color: Colors.primary },

  noteBox: {
    backgroundColor: '#F0F7FF',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E0EDFA',
    marginBottom: 8,
  },
  noteBoxLabel: { fontSize: 10, fontWeight: '700', color: Colors.textMuted },
  noteBoxContent: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary, marginTop: 2 },

  // Modal 3: Confirmation (Hình 1)
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  confirmBox: {
    width: '100%', backgroundColor: Colors.surface,
    borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingTop: 6,
    alignItems: 'center',
    ...Shadows.floating,
  },
  warningIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.dangerSurface,
    borderWidth: 1,
    borderColor: '#EACBD3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  confirmTitle: { fontSize: 18, fontWeight: '700', color: Colors.textPrimary, marginBottom: 6 },
  confirmSubtitle: { fontSize: 14, lineHeight: 21, color: Colors.textSecondary, marginBottom: 20, textAlign: 'center' },
  confirmBtnRow: { flexDirection: 'row', gap: 12, width: '100%' },
  confirmAcceptBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmAcceptText: { fontSize: 14, fontWeight: '700', color: '#FFF' },

  // Modal 4: Room dispatch
  sheetLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    marginBottom: 14,
  },
  sheetRoomName: { fontSize: 22, fontWeight: '700', color: Colors.textPrimary, marginBottom: 4 },
  sheetButtons: { flexDirection: 'row', gap: 12 },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 14, fontWeight: '600', color: Colors.teal },
  sendBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnText: { fontSize: 14, fontWeight: '700', color: '#FFF' },
  roomSosAlertBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  roomSosAlertTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  roomSosAlertSubtitle: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 10,
    lineHeight: 16,
  },
  roomSosCallBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomSosCallBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Modal 6: Schedules & Modal 7: Telemetry Styles
  actionBtnTealSchedule: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0FDF4',
    borderRadius: BorderRadius.md,
    height: 38,
    gap: 4,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  actionBtnTealText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.tealDark,
  },
  robotMapTag: {
    position: 'absolute',
    bottom: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  robotMapTagText: {
    fontSize: 8,
    fontWeight: '700',
    color: '#38BDF8',
    letterSpacing: 0.3,
  },

  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sheetCategoryLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  scheduleCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  scheduleCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  scheduleIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  scheduleCode: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 1,
  },
  scheduleStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  scheduleStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  badgeGreen: {
    backgroundColor: '#D1FAE5',
  },
  badgeOrange: {
    backgroundColor: '#FEF3C7',
  },
  textGreen: {
    color: '#059669',
  },
  textOrange: {
    color: '#D97706',
  },
  scheduleMetaGrid: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 10,
  },
  scheduleMetaItem: {
    flex: 1,
  },
  scheduleMetaLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  scheduleMetaVal: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  scheduleToggleBtn: {
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  scheduleBtnPause: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  scheduleBtnResume: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  scheduleToggleBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },

  telemetryRobotCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  telemetryRobotLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  telemetryRobotAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  telemetryRobotName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  telemetryRobotCode: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  locationDetailSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  locationSectionTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  telemetryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  telemetryGridItem: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
  },
  telemetryLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  telemetryValue: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  coordsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  coordBox: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  coordLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.primary,
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  coordVal: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  waypointItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    marginBottom: 6,
  },
  waypointName: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  waypointCoords: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 1,
  },

  // Modal 4 Dispatch Mode Styles
  dispatchModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  dispatchModeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  dispatchModeBtnActive: {
    backgroundColor: Colors.primaryLight,
    borderColor: '#86BEC4',
  },
  dispatchModeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  dispatchModeTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  dispatchMetaBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  dispatchMetaTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    marginBottom: 4,
  },
  dispatchMetaText: {
    fontSize: 12,
    color: Colors.textPrimary,
  },

  // Modal 1 Queue Tabs & Jobs Styles
  queueTabRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  queueTabBtn: {
    flex: 1, minHeight: 44, justifyContent: 'center',
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 8,
  },
  queueTabBtnActive: {
    backgroundColor: '#FFFFFF',
    ...Shadows.button,
  },
  queueTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  queueTabTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  jobCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 8,
  },
  jobCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  jobTitleText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 2,
  },
  jobSubtitleText: {
    fontSize: 11,
    color: Colors.textMuted,
    fontWeight: '500',
  },
  jobBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  jobBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  jobDetailBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    gap: 4,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 8,
  },
  jobDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  jobDetailText: {
    fontSize: 11,
    color: Colors.textSecondary,
    flex: 1,
  },
  jobMeta: {
    fontSize: 11,
    color: Colors.textMuted,
    marginBottom: 8,
  },
  jobCancelBtn: {
    minHeight: 44,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#FEE2E2',
  },
  jobCancelText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#EF4444',
  },
  queueSheetSubtitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  queueRefreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#EDF5FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliveryQueueHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  // --- HOSPITAL SVG MAP & ROBOT INTERFACE STYLES ---
  viewModeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  viewModeInfo: {
    flex: 1,
    marginRight: 8,
  },
  viewModeTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.textSecondary,
    letterSpacing: 0.3,
  },
  viewModeSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  openRobotKioskBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: Colors.actionSurface,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  openRobotKioskText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  svgMapCard: {
    margin: 12,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  mapStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDotLive: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  mapStatusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  robotCoordLiveText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#94A3B8',
    fontVariant: ['tabular-nums'],
  },
  mapPickerTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  mapPickerTriggerInfo: {
    flex: 1,
    minWidth: 0,
  },
  mapPickerTriggerLabel: {
    color: '#67E8F9',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  mapPickerTriggerName: {
    marginTop: 2,
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '800',
  },
  mapPickerTriggerId: {
    marginTop: 2,
    color: '#94A3B8',
    fontSize: 9,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  mapPickerChevron: {
    width: 34,
    height: 34,
    marginLeft: 8,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1E293B',
  },
  mapPickerModal: {
    width: '92%',
    maxWidth: 520,
    maxHeight: '78%',
    borderRadius: 18,
    padding: 16,
    backgroundColor: '#FFFFFF',
  },
  mapPickerModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  mapPickerHelp: {
    marginTop: 8,
    marginBottom: 12,
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  mapPickerList: {
    flexGrow: 0,
  },
  mapPickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  mapPickerItemSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#EFF6FF',
  },
  mapPickerItemMain: {
    flex: 1,
    minWidth: 0,
  },
  mapPickerItemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mapPickerItemName: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  mapPickerItemNameSelected: {
    color: Colors.primary,
  },
  mapPickerItemMeta: {
    marginTop: 4,
    color: Colors.textSecondary,
    fontSize: 10,
  },
  mapPickerItemId: {
    marginTop: 3,
    color: Colors.textMuted,
    fontSize: 9,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  mapStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
  },
  mapStatusPillActive: {
    backgroundColor: '#DCFCE7',
  },
  mapStatusPillInactive: {
    backgroundColor: '#E2E8F0',
  },
  mapStatusPillText: {
    color: '#334155',
    fontSize: 8,
    fontWeight: '800',
  },
  emptyMapDataText: {
    paddingVertical: 12,
    color: Colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  backendMapState: {
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0F172A',
  },
  backendMapStateText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  backendMapErrorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#B45309',
  },
  backendMapErrorText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  zoneDetailsBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  zoneDepartmentText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 2,
  },
  zoneCoordsText: {
    fontSize: 11,
    color: Colors.primary,
    fontWeight: '600',
    marginBottom: 2,
  },
  zoneDescText: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  sosRouteCard: {
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    gap: 4,
  },
  sosRouteCardAvailable: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
  },
  sosRouteCardWarning: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  sosRouteCardError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  sosRouteLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sosRouteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sosRouteTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: '#9A3412',
  },
  sosRouteMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    lineHeight: 17,
  },
  sosRouteWarnNote: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
  },
  sosRouteSubHint: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 15,
  },
  sosRouteActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  sosRouteCompleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#059669',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  sosRouteCompleteText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sosPendingCloseCard: {
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  sosPendingCloseTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  sosRouteRetryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  sosRouteRetryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#C2410C',
  },
});

