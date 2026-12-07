import { StaffPatrolSelectionError, verifyStaffPatrolAccess, verifyStaffPatrolAttempt } from '../../screens/main/staffPatrolAccess';
import { usePatrolMaps } from './usePatrolMaps';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Alert } from '../common/AppAlert';
import {
  AlertCircle,
  AlertTriangle,
  Battery,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  Lock,
  Map as MapIcon,
  MapPin,
  Navigation,
  Pause,
  PauseCircle,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  StopCircle,
  Workflow,
  X,
} from 'lucide-react-native';
import { Colors, BorderRadius, Shadows } from '../../constants/theme';
import { SwipeableOverlaySheet } from '../common/SwipeableOverlaySheet';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { facilityApi } from '../../api/modules/facility.api';
import { patrolApi, patrolRouteCatalogError } from '../../api/modules/patrol.api';
import { scheduleApi } from '../../api/modules/schedule.api';
import {
  robotApi,
  RobotPoseDto,
  RobotSnapshotResponse,
} from '../../api/modules/robot.api';
import {
  EndpointGroupMemberResponse,
  EndpointGroupResponse,
  EndpointResponse,
  JobDetailResponse,
  JobResponse,
  MapPresentationPublishedResponse,
  MapResponse,
  PatrolTemplateResult,
  PublishedPatrolRoute,
  PublishedWorkflowSummaryResponse,
  RobotBatteryPolicyStatus,
  RobotBatteryResponse,
  RobotChargerDto,
  RobotDto,
  RoomDto,
  ScheduleResponse,
  ServiceRequestResponse,
  WorkflowDetailResponse,
  ZoneDto,
} from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { canStaffSosRequestChargerReturn } from '../../screens/main/staffSosDuty';
import {
  BackendHospitalMap,
  MapPlanPoint,
  MapRobotPose,
  PatrolMapWaypoint,
} from '../map/BackendHospitalMap';
import { formatRobotBatteryDisplay } from '../map/robotBattery';
import { normalizeRobotPose } from '../map/robotPose';
import { StaffRobotRealtimeStream } from '../map/robotPoseStream';
import { JobRealtimeStream, pickNewerJobDetail } from './jobStateStream';
import {
  DAILY_CRON_PRESETS,
  IMMEDIATE_PATROL_POLL_INTERVAL_MS,
  IMMEDIATE_PATROL_POLL_WINDOW_MS,
  INTERVAL_PRESETS_SEC,
  ONCE_OFFSET_PRESETS_MIN,
  PATROL_PRIORITY_PRESETS,
  PatrolCheckpointDraft,
  PatrolRunDraft,
  PatrolSubmissionAttempt,
  PatrolTimingMode,
  PendingImmediatePatrolWatch,
  checkStaffPatrolRetry,
  continuePatrolSubmission,
  evaluatePatrolImmediateReadiness,
  filterPatrolEndpoints,
  filterPatrolRoomPairGroups,
  findSpawnedPatrolJobForSchedule,
  formatBatteryPolicySummary,
  dailyPatrolCron,
  formatPatrolStart,
  parsePatrolStart,
  formatScheduleRecurrenceVi,
  generatePatrolIdempotencyUuid,
  listPublishedTemplateCounts,
  prepareAdminFlowPatrolAttempt,
  preparePatrolAttempt,
  resolvePatrolTemplateWorkflowId,
  summarizePatrolHolds,
  validatePatrolDraft,
  validateStaffAdminFlowSelection,
} from '../../screens/main/patrolScheduleHelper';
import {
  loadPatrolAttempt,
  savePatrolAttempt,
} from '../../screens/main/patrolAttemptStorage';
import {
  AdminPatrolFlowItem,
  aggregatePatrolMissions,
  buildAdminPatrolFlowCatalog,
  buildStaffPatrolCheckpointCatalog,
  cancelPatrolMission,
  listOtherMapAdminPatrolWorkflows,
  selectStaffPatrolMaps,
  PatrolMissionSummary,
  PausedPatrolBatchState,
  pausePatrolMission,
  resumePatrolMission,
} from '../../screens/main/staffPatrolMissionHelper';
import {
  loadPausedPatrolBatches,
  savePausedPatrolBatches,
} from '../../screens/main/staffPatrolStateStorage';

export interface StaffPatrolWorkspaceProps {
  activeMap: MapResponse | null;
  availableMaps: MapResponse[];
  onSelectMap?: (map: MapResponse) => void;
  allEndpoints: EndpointResponse[];
  rooms: RoomDto[];
  allJobs: JobResponse[];
  isScreenFocused: boolean;
  initialSubView?: 'monitor' | 'create' | 'schedules';
  onMissionCreated?: (batchId: string) => void;
  onRefreshParentJobs?: () => Promise<void> | void;
  onOpenFullMap?: () => void;
  onPatrolListMutated?: () => void;
}

type PatrolSubView = 'monitor' | 'create' | 'schedules';
type PatrolFilterTab = 'all' | 'active' | 'done';

function makeCheckpointSlot(index: number): PatrolCheckpointDraft {
  return {
    key: `ws_cp_${index}_${Math.random().toString(36).slice(2, 8)}`,
    targetType: 'endpoint',
    endpointId: '',
    endpointGroupId: '',
  };
}

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return 'Chưa ghi nhận';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Chưa ghi nhận';
  return new Date(ms).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatRobotStatusLabel(robot?: RobotDto | null): {
  label: string;
  color: string;
  bg: string;
} {
  const st = robot?.status;
  switch (st) {
    case 'IDLE':
      return { label: 'Sẵn sàng', color: '#047857', bg: '#D1FAE5' };
    case 'BUSY':
      return { label: 'Đang làm nhiệm vụ', color: '#0369A1', bg: '#E0F2FE' };
    case 'STARTING':
      return { label: 'Đang khởi động', color: '#B45309', bg: '#FEF3C7' };
    case 'MAINTENANCE':
      return { label: 'Bảo trì', color: '#B45309', bg: '#FEF3C7' };
    case 'OFFLINE':
      return { label: 'Ngoại tuyến', color: '#475569', bg: '#F1F5F9' };
    case 'RETIRED':
      return { label: 'Ngừng hoạt động', color: '#475569', bg: '#F1F5F9' };
    case 'ERROR':
    case 'EMERGENCY_STOP':
      return { label: 'Cần kiểm tra', color: '#B91C1C', bg: '#FEE2E2' };
    default:
      return { label: 'Đang cập nhật', color: '#475569', bg: '#F1F5F9' };
  }
}

export const StaffPatrolWorkspace: React.FC<StaffPatrolWorkspaceProps> = ({
  activeMap: parentMap,
  availableMaps: parentMaps,
  onSelectMap,
  allEndpoints,
  rooms,
  allJobs,
  isScreenFocused,
  initialSubView = 'monitor',
  onMissionCreated,
  onRefreshParentJobs,
  onOpenFullMap,
  onPatrolListMutated,
}) => {
  const token = useAuthStore((s) => s.token);
  const currentUser = useAuthStore((s) => s.user);
  const staffMe = useStaffProfileStore((s) => s.staffMe);
  const staffShifts = useStaffProfileStore((s) => s.shifts);
  const sosRooms = useSosDutyStore((s) => s.rooms);
  const patrolScopeKey = useMemo(
    () => `${apiClient.getBaseUrl()}::${currentUser?.accountId || currentUser?.username || 'staff'}`,
    [currentUser?.accountId, currentUser?.username]
  );

  const [subView, setSubView] = useState<PatrolSubView>(initialSubView);
  const [filterTab, setFilterTab] = useState<PatrolFilterTab>('all');
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const manuallyCollapsedIdRef = useRef<string | null>(null);
  const [focusedEndpointId, setFocusedEndpointId] = useState<string | null>(null);
  const [pausedBatchesById, setPausedBatchesById] = useState<
    Record<string, PausedPatrolBatchState>
  >({});
  const [busyControlMissionId, setBusyControlMissionId] = useState<string | null>(null);

  // Facility extras, Patrol templates (/admin/patrol-workflows/templates) & Published workflows
  const [endpointGroups, setEndpointGroups] = useState<EndpointGroupResponse[]>([]);
  const [groupMembers, setGroupMembers] = useState<EndpointGroupMemberResponse[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<PublishedPatrolRoute[]>([]);
  const [adminTemplates, setAdminTemplates] = useState<PatrolTemplateResult[]>([]);
  const [publishedWorkflows, setPublishedWorkflows] = useState<PublishedWorkflowSummaryResponse[]>([]);
  const [workflowDetailsById, setWorkflowDetailsById] = useState<
    Record<string, WorkflowDetailResponse>
  >({});
  const [adminSchedules, setAdminSchedules] = useState<ScheduleResponse[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [savedRoutesError, setSavedRoutesError] = useState('');
  const [scheduleListError, setScheduleListError] = useState('');
  const [isLoadingFlows, setIsLoadingFlows] = useState(false);

  const [mapMetadata, setMapMetadata] = useState<Record<string, any> | null>(null);
  const [mapPresentation, setMapPresentation] =
    useState<MapPresentationPublishedResponse | null>(null);

  // Patrol requests & realtime job details
  const [patrolRequests, setPatrolRequests] = useState<ServiceRequestResponse[]>([]);
  const [jobDetailsById, setJobDetailsById] = useState<Record<string, JobDetailResponse>>({});
  const [isRefreshingPatrol, setIsRefreshingPatrol] = useState(false);

  // Robot & Live Pose telemetry
  const [robots, setRobots] = useState<RobotDto[]>([]);
  const [robotBattery, setRobotBattery] = useState<RobotBatteryResponse | null>(null);
  const [robotBatteryPolicy, setRobotBatteryPolicy] = useState<RobotBatteryPolicyStatus | null>(
    null
  );
  const [robotChargers, setRobotChargers] = useState<RobotChargerDto[]>([]);
  const [returningToCharger, setReturningToCharger] = useState(false);
  const chargerRequestInFlight = useRef(false);
  const [robotSnapshot, setRobotSnapshot] = useState<RobotSnapshotResponse | null>(null);
  const [livePose, setLivePose] = useState<RobotPoseDto | null>(null);
  const [isPoseLive, setIsPoseLive] = useState(false);
  const [poseEpoch, setPoseEpoch] = useState(0);
  const [isSseConnected, setIsSseConnected] = useState(false);

  // Cấu hình tuyến tuần tra & Đặt lịch hẹn cho Staff
  const defaultFuture = useMemo(() => new Date(Date.now() + 15 * 60_000), []);
  const [selectedRobotId, setSelectedRobotId] = useState<string>('');
  const [checkpointCount, setCheckpointCount] = useState<number>(3);
  const [checkpoints, setCheckpoints] = useState<PatrolCheckpointDraft[]>(() =>
    Array.from({ length: 3 }, (_, idx) => makeCheckpointSlot(idx))
  );
  const [repeatCount, setRepeatCount] = useState<number>(1);
  const [maxSpeedMps, setMaxSpeedMps] = useState<number>(0.25);
  const [patrolPriority, setPatrolPriority] = useState<number>(5);
  const [timing, setTiming] = useState<PatrolTimingMode>('NOW');
  const [startDate, setStartDate] = useState(() => formatPatrolStart(defaultFuture).split(' ')[0]);
  const [startTime, setStartTime] = useState(() => formatPatrolStart(defaultFuture).split(' ')[1]);
  const [intervalMinutesText, setIntervalMinutesText] = useState<string>('60');
  const [dailyTime, setDailyTime] = useState('07:00');
  const [cronExpression, setCronExpression] = useState<string>('0 0 7 * * *');
  const [scheduleName, setScheduleName] = useState<string>('');
  const [pickerCheckpointKey, setPickerCheckpointKey] = useState<string | null>(null);
  const [selectedPresetFlowId, setSelectedPresetFlowId] = useState<string | null>(null);
  const [showStaffRouteDetails, setShowStaffRouteDetails] = useState(false);
  const [showMapPreviewInCreate, setShowMapPreviewInCreate] = useState(false);

  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const submitLock = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgressText, setSubmitProgressText] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<PatrolSubmissionAttempt | null>(null);
  const [awaitingImmediateWatch, setAwaitingImmediateWatch] =
    useState<PendingImmediatePatrolWatch | null>(null);
  const [busyScheduleId, setBusyScheduleId] = useState<string | null>(null);
  const [cancellingMissionId, setCancellingMissionId] = useState<string | null>(null);

  // Hộp thoại nhập lý do {"reason":"..."} khi Tạm dừng (/suspend) hoặc Tiếp tục (/resume)
  const [reasonDialog, setReasonDialog] = useState<{
    action: 'pause' | 'resume';
    mission: PatrolMissionSummary;
  } | null>(null);
  const [controlReason, setControlReason] = useState<string>('');

  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppState(next));
    return () => sub.remove();
  }, []);

  const isActiveScreen = isScreenFocused && appState === 'active';
  const isAdmin = String(currentUser?.role || '').toUpperCase().replace(/^ROLE_/, '') === 'ADMIN';
  const staffSetup = !isAdmin && subView === 'create';
  const { maps: allServerMaps, error: mapError, refreshMaps } =
    usePatrolMaps(patrolScopeKey, isActiveScreen && staffSetup);
  const staffMaps = useMemo(() => selectStaffPatrolMaps(allServerMaps, parentMap?.mapId),
    [allServerMaps, parentMap?.mapId]);
  const availableMaps = staffSetup ? staffMaps.maps : parentMaps;
  const activeMap = staffSetup ? staffMaps.selected : parentMap;
  const canReturnToCharger = Boolean(token) && canStaffSosRequestChargerReturn({
    user: currentUser,
    staffMe,
    shifts: staffShifts,
    rooms: sosRooms,
  });

  useEffect(() => {
    if (!isActiveScreen || !token || !currentUser?.accountId || isAdmin) return;
    void useStaffProfileStore.getState().ensureLoaded();
    void useSosDutyStore.getState().ensureRoomsLoaded();
  }, [isActiveScreen, token, currentUser?.accountId, isAdmin]);

  useEffect(() => {
    let active = true;
    setAwaitingImmediateWatch(null);
    loadPatrolAttempt(patrolScopeKey).then((saved) => {
      if (active) setPendingAttempt(saved);
    });
    return () => {
      active = false;
    };
  }, [patrolScopeKey]);

  const persistPatrolAttemptState = useCallback(
    async (next: PatrolSubmissionAttempt | null) => {
      setPendingAttempt(next);
      await savePatrolAttempt(patrolScopeKey, next);
    },
    [patrolScopeKey]
  );

  // Nạp workflow đã xuất bản (ADMIN/STAFF), lịch hẹn & danh mục cơ sở (chỉ gọi /admin/... khi là ADMIN)
  const catalogRequest = useRef(0);
  const loadAdminFlowsAndFacility = useCallback(async () => {
    const request = ++catalogRequest.current;
    setIsLoadingFlows(true);
    setCatalogError('');
    setSavedRoutesError('');
    setScheduleListError('');
    try {
      const [tplRes, groupsRes, membersRes, zonesRes, robotsRes, wfRes, schRes, routeRes] =
        await Promise.allSettled([
          isAdmin ? patrolApi.listAdminPatrolTemplates() : Promise.resolve([] as PatrolTemplateResult[]),
          facilityApi.getAllEndpointGroups(),
          facilityApi.getAllEndpointGroupMembers(),
          facilityApi.getAllZones(),
          robotApi.getAllRobots(),
          patrolApi.getPublishedPatrolWorkflows(),
          scheduleApi.getAllSchedules(undefined, false),
          patrolApi.getPublishedPatrolRoutes(isAdmin),
          refreshMaps(),
          !isAdmin && useAuthStore.getState().fetchMe(),
        ]);

      if (request !== catalogRequest.current) return;
      if (tplRes.status === 'fulfilled') setAdminTemplates(tplRes.value || []);
      if (groupsRes.status === 'fulfilled') setEndpointGroups(groupsRes.value);
      if (membersRes.status === 'fulfilled') setGroupMembers(membersRes.value);
      if (zonesRes.status === 'fulfilled') setZones(zonesRes.value);
      if (robotsRes.status === 'fulfilled') setRobots(robotsRes.value);
      if (schRes.status === 'fulfilled') setAdminSchedules(schRes.value);
      else setScheduleListError('Chưa tải được danh sách lịch. Vui lòng thử lại.');

      if (routeRes.status === 'fulfilled') {
        const workflows = wfRes.status === 'fulfilled' ? new Set(wfRes.value.map((wf) => wf.workflowId)) : null;
        setSavedRoutes(isAdmin ? routeRes.value.filter((route) => workflows?.has(route.workflowId)) : routeRes.value);
      } else {
        setSavedRoutes([]);
        setSavedRoutesError(patrolRouteCatalogError(routeRes.reason));
      }

      if (wfRes.status === 'fulfilled') {
        const wfList = wfRes.value || [];
        setPublishedWorkflows(wfList);

        if (wfList.length > 0) {
          const detailResults = await Promise.allSettled(
            wfList.map((w) => patrolApi.getPublishedWorkflowDetail(w.workflowId))
          );
          if (request !== catalogRequest.current) return;
          const nextDetails: Record<string, WorkflowDetailResponse> = {};
          detailResults.forEach((res, idx) => {
            if (res.status === 'fulfilled' && res.value) {
              nextDetails[wfList[idx].workflowId] = res.value;
            }
          });
          setWorkflowDetailsById(nextDetails);
          if (detailResults.some((result) => result.status === 'rejected')) {
            setCatalogError((current) => current || 'Một số tuyến chưa tải được. Vui lòng tải lại danh sách.');
          }
        } else {
          setWorkflowDetailsById({});
        }
      } else {
        setPublishedWorkflows([]);
        setWorkflowDetailsById({});
        setCatalogError('Chưa tải được tuyến tuần tra. Vui lòng thử lại.');
      }
    } finally {
      if (request === catalogRequest.current) setIsLoadingFlows(false);
    }
  }, [isAdmin, refreshMaps]);

  useEffect(() => {
    if (!isActiveScreen) return;
    void loadAdminFlowsAndFacility();
    return () => { catalogRequest.current++; };
  }, [loadAdminFlowsAndFacility, subView, isActiveScreen, isAdmin]);

  // Load map metadata & published vector presentation whenever activeMap changes
  const displayMapId = activeMap?.mapId || null;
  useEffect(() => {
    if (!displayMapId) {
      setMapMetadata(null);
      setMapPresentation(null);
      return;
    }
    let cancelled = false;
    void Promise.allSettled([
      facilityApi.getMapImageMetadata(displayMapId),
      facilityApi.getMapPublishedPresentation(displayMapId),
    ]).then(([metaRes, presRes]) => {
      if (cancelled) return;
      setMapMetadata(metaRes.status === 'fulfilled' ? metaRes.value : null);
      setMapPresentation(presRes.status === 'fulfilled' ? presRes.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [displayMapId]);

  // Build checkpoint catalog on activeMap
  const checkpointCatalog = useMemo(
    () =>
      buildStaffPatrolCheckpointCatalog({
        activeMap,
        endpoints: allEndpoints,
        rooms,
        endpointGroups,
        groupMembers,
      }),
    [activeMap, allEndpoints, rooms, endpointGroups, groupMembers]
  );

  // Build Admin-created Patrol Flow catalog (Staff chỉ được chọn từ danh sách này)
  const adminFlows = useMemo(
    () =>
      buildAdminPatrolFlowCatalog({
        activeMap,
        publishedWorkflows,
        workflowDetailsById,
        schedules: isAdmin ? adminSchedules : [],
        savedRoutes,
        staffView: !isAdmin,
        checkpointCatalog,
        endpoints: allEndpoints,
      }),
    [
      activeMap,
      publishedWorkflows,
      workflowDetailsById,
      adminSchedules,
      savedRoutes,
      isAdmin,
      checkpointCatalog,
      allEndpoints,
    ]
  );

  const selectedStaffFlow: AdminPatrolFlowItem | null = useMemo(
    () => adminFlows.find((flow) => flow.flowId === selectedPresetFlowId) ?? null,
    [adminFlows, selectedPresetFlowId]
  );

  const otherMapAdminWorkflows = useMemo(
    () =>
      listOtherMapAdminPatrolWorkflows({
        activeMap,
        publishedWorkflows,
        workflowDetailsById,
        maps: availableMaps,
      }),
    [activeMap, publishedWorkflows, workflowDetailsById, availableMaps]
  );

  const physicalRobots = useMemo(
    () =>
      robots.filter(
        (r) => r.status !== 'RETIRED' && String(r.model || '').toUpperCase() !== 'VIRTUAL_AI'
      ),
    [robots]
  );

  useEffect(() => {
    if (selectedRobotId && physicalRobots.some((r) => r.robotId === selectedRobotId)) return;
    const onMap = activeMap?.mapId
      ? physicalRobots.find((r) => r.currentMapId === activeMap.mapId)
      : undefined;
    const fallback = onMap || physicalRobots[0];
    if (fallback?.robotId) {
      setSelectedRobotId(fallback.robotId);
    }
  }, [physicalRobots, selectedRobotId, activeMap?.mapId]);

  const patrolRobotIds = currentUser?.patrolScheduleRobotIds;
  const dispatchRobots = useMemo(
    () => isAdmin ? physicalRobots : physicalRobots.filter((robot) => patrolRobotIds?.includes(robot.robotId)),
    [isAdmin, physicalRobots, patrolRobotIds]
  );

  const publishedCounts = useMemo(
    () => listPublishedTemplateCounts(publishedWorkflows, adminTemplates),
    [publishedWorkflows, adminTemplates]
  );

  const availableCheckpointCounts = useMemo(() => {
    if (isAdmin) return [3, 4, 5, 6, 8, 10];
    return publishedCounts.length > 0 ? publishedCounts : [3, 4];
  }, [isAdmin, publishedCounts]);

  const eligibleEndpoints = useMemo(
    () => filterPatrolEndpoints(allEndpoints, activeMap?.mapId),
    [allEndpoints, activeMap?.mapId]
  );

  const eligibleRoomGroups = useMemo(
    () =>
      filterPatrolRoomPairGroups(
        endpointGroups,
        groupMembers,
        allEndpoints,
        rooms,
        activeMap?.mapId
      ),
    [endpointGroups, groupMembers, allEndpoints, rooms, activeMap?.mapId]
  );

  const activeSchedules = useMemo(() => {
    const patrolIds = new Set(publishedWorkflows.map((wf) => wf.workflowId));
    return adminSchedules.filter((s) => s.status !== 'RETIRED' && patrolIds.has(s.workflowId));
  }, [adminSchedules, publishedWorkflows]);

  const lastMapIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = activeMap?.mapId || null;
    if (lastMapIdRef.current && lastMapIdRef.current !== nextId) {
      setCheckpoints((prev) =>
        prev.map((cp) => ({
          ...cp,
          endpointId: '',
          endpointGroupId: '',
        }))
      );
      setSelectedPresetFlowId(null);
      setShowStaffRouteDetails(false);
      setShowMapPreviewInCreate(false);
      setFormErrors([]);
      setSubmitError(null);
      setSubmitNotice(null);
    }
    lastMapIdRef.current = nextId;
  }, [activeMap?.mapId]);

  // Fetch patrol navigation requests & robot status (dùng ref cho callback cha để tránh vòng lặp render -> re-fetch liên tục)
  const onRefreshParentJobsRef = useRef(onRefreshParentJobs);
  useEffect(() => {
    onRefreshParentJobsRef.current = onRefreshParentJobs;
  }, [onRefreshParentJobs]);
  const patrolFetchInFlightRef = useRef(false);

  const loadPatrolData = useCallback(async (silent = false) => {
    if (patrolFetchInFlightRef.current) return;
    patrolFetchInFlightRef.current = true;
    if (!silent) setIsRefreshingPatrol(true);
    try {
      const [reqRes, robotsRes] = await Promise.allSettled([
        dispatchApi.getServiceRequests({ requestType: 'NAVIGATION', page: 0, size: 40 }),
        robotApi.getAllRobots(),
      ]);
      if (reqRes.status === 'fulfilled' && reqRes.value?.content) {
        setPatrolRequests(reqRes.value.content);
      }
      if (robotsRes.status === 'fulfilled' && robotsRes.value) {
        setRobots(robotsRes.value);
      }
      await onRefreshParentJobsRef.current?.();
    } finally {
      patrolFetchInFlightRef.current = false;
      if (!silent) setIsRefreshingPatrol(false);
    }
  }, []);

  useEffect(() => {
    if (!isActiveScreen) return;
    void loadPatrolData(true);
  }, [isActiveScreen, loadPatrolData]);

  useEffect(() => {
    let active = true;
    void loadPausedPatrolBatches(patrolScopeKey).then((savedPaused) => {
      if (!active) return;
      setPausedBatchesById(savedPaused);
    });
    return () => {
      active = false;
    };
  }, [patrolScopeKey]);

  // Aggregate patrol missions
  const patrolMissions = useMemo(
    () =>
      aggregatePatrolMissions({
        jobs: allJobs,
        serviceRequests: patrolRequests,
        jobDetailsById,
        workflowDetailsById,
        endpoints: allEndpoints,
        rooms,
        endpointGroups,
        groupMembers,
        savedRoutes,
        pausedBatchesById,
      }),
    [
      allJobs,
      patrolRequests,
      jobDetailsById,
      workflowDetailsById,
      allEndpoints,
      rooms,
      endpointGroups,
      groupMembers,
      savedRoutes,
      pausedBatchesById,
    ]
  );

  const activeMissions = useMemo(
    () =>
      patrolMissions.filter(
        (m) =>
          m.overallStatus === 'RUNNING' ||
          m.overallStatus === 'PAUSED' ||
          m.overallStatus === 'QUEUED' ||
          m.overallStatus === 'ATTENTION'
      ),
    [patrolMissions]
  );

  const endedMissions = useMemo(
    () => patrolMissions.filter((m) => m.overallStatus === 'COMPLETED' || m.overallStatus === 'CANCELLED'),
    [patrolMissions]
  );

  const activeCount = activeMissions.length;
  const filteredMissions = filterTab === 'active'
    ? activeMissions
    : filterTab === 'done' ? endedMissions : patrolMissions;

  const effectiveSelectedMissionId = useMemo(() => {
    if (selectedMissionId && patrolMissions.some((m) => m.missionId === selectedMissionId)) {
      return selectedMissionId;
    }
    const preferred = activeMissions[0] || filteredMissions[0] || null;
    if (preferred && manuallyCollapsedIdRef.current !== preferred.missionId) {
      return preferred.missionId;
    }
    return null;
  }, [selectedMissionId, patrolMissions, activeMissions, filteredMissions]);

  const selectedMission: PatrolMissionSummary | null = useMemo(() => {
    if (effectiveSelectedMissionId) {
      const found = patrolMissions.find((m) => m.missionId === effectiveSelectedMissionId);
      if (found) return found;
    }
    return filteredMissions[0] || patrolMissions[0] || null;
  }, [effectiveSelectedMissionId, patrolMissions, filteredMissions]);

  const trackedRobot: RobotDto | null = useMemo(() => {
    if (selectedMission?.robotId) {
      const byMission = robots.find((r) => r.robotId === selectedMission.robotId);
      if (byMission) return byMission;
    }
    if (activeMap?.mapId) {
      const onMap = robots.find((r) => r.currentMapId === activeMap.mapId && r.status !== 'RETIRED');
      if (onMap) return onMap;
    }
    return robots.find((r) => r.status !== 'RETIRED') || robots[0] || null;
  }, [selectedMission?.robotId, activeMap?.mapId, robots]);

  useEffect(() => {
    if (!awaitingImmediateWatch) return;
    const spawned = findSpawnedPatrolJobForSchedule(allJobs, awaitingImmediateWatch);
    if (!spawned) return;
    const mId = `job:${spawned.jobId}`;
    manuallyCollapsedIdRef.current = null;
    setSelectedMissionId(mId);
    setSubmitNotice('Lượt tuần tra đã khởi chạy! Đang theo dõi trực tiếp.');
    setAwaitingImmediateWatch(null);
    onMissionCreated?.(mId);
  }, [allJobs, awaitingImmediateWatch, onMissionCreated]);

  useEffect(() => {
    if (!isActiveScreen) return;
    if (awaitingImmediateWatch) {
      const remainingMs = awaitingImmediateWatch.expiresAtMs - Date.now();
      if (remainingMs <= 0) {
        setAwaitingImmediateWatch(null);
        return;
      }
      const burstTimer = setInterval(() => {
        void loadPatrolData(true);
      }, IMMEDIATE_PATROL_POLL_INTERVAL_MS);
      const expireTimer = setTimeout(() => {
        setAwaitingImmediateWatch(null);
      }, remainingMs);
      return () => {
        clearInterval(burstTimer);
        clearTimeout(expireTimer);
      };
    }
    // Tiến trình đang chạy đã có JobRealtimeStream (SSE) nên chỉ đồng bộ danh sách thưa nhẹ để giảm tải DB
    const intervalMs = activeCount > 0 ? 10_000 : 25_000;
    const timer = setInterval(() => {
      void loadPatrolData(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isActiveScreen, activeCount, awaitingImmediateWatch, loadPatrolData]);

  // Stream realtime state for active job
  const activeJobIdToStream = selectedMission?.jobId || selectedMission?.activeStop?.jobId || null;
  const shouldPollActivePatrolDetail = Boolean(
    isActiveScreen &&
      activeJobIdToStream &&
      (selectedMission?.overallStatus === 'RUNNING' ||
        selectedMission?.overallStatus === 'PAUSED' ||
        selectedMission?.overallStatus === 'QUEUED')
  );

  useEffect(() => {
    if (!isActiveScreen || !activeJobIdToStream) return;
    let cancelled = false;

    const syncDetail = async () => {
      try {
        const detail = await patrolApi.getPatrolJobDetail(activeJobIdToStream);
        if (cancelled) return;
        setJobDetailsById((prev) => {
          const merged = pickNewerJobDetail(prev[activeJobIdToStream], detail);
          return merged ? { ...prev, [activeJobIdToStream]: merged } : prev;
        });
      } catch {}
    };

    void syncDetail();

    const stream = new JobRealtimeStream({
      jobId: activeJobIdToStream,
      getBaseUrl: () => apiClient.getBaseUrl(),
      getToken: () => apiClient.getToken() || useAuthStore.getState().token,
      onUnauthorized: () => apiClient.refreshSession(),
      onJobState: (detail) => {
        if (cancelled) return;
        setJobDetailsById((prev) => {
          const merged = pickNewerJobDetail(prev[activeJobIdToStream], detail);
          return merged ? { ...prev, [activeJobIdToStream]: merged } : prev;
        });
        if (
          detail.job.status === 'SUCCEEDED' ||
          detail.job.status === 'CANCELLED' ||
          detail.job.status === 'FAILED'
        ) {
          void loadPatrolData(true);
        }
      },
      onResyncNeeded: () => {
        void syncDetail();
      },
    });

    stream.start();
    return () => {
      cancelled = true;
      stream.dispose();
    };
  }, [isActiveScreen, activeJobIdToStream, loadPatrolData]);

  // Periodic REST sync while active so checkpoint transitions (0/3 -> 3/3) update within 3.5s even if SSE buffers
  useEffect(() => {
    if (!shouldPollActivePatrolDetail || !activeJobIdToStream) return;
    let cancelled = false;

    const timer = setInterval(async () => {
      try {
        const detail = await patrolApi.getPatrolJobDetail(activeJobIdToStream);
        if (cancelled) return;
        setJobDetailsById((prev) => {
          const merged = pickNewerJobDetail(prev[activeJobIdToStream], detail);
          return merged ? { ...prev, [activeJobIdToStream]: merged } : prev;
        });
        if (
          detail.job.status === 'SUCCEEDED' ||
          detail.job.status === 'CANCELLED' ||
          detail.job.status === 'FAILED'
        ) {
          void loadPatrolData(true);
        }
      } catch {}
    }, 3_500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [shouldPollActivePatrolDetail, activeJobIdToStream, loadPatrolData]);

  // Stream realtime Robot Pose & Snapshot via SSE + HTTP fallback for live map
  useEffect(() => {
    const robotId = trackedRobot?.robotId;
    if (!isActiveScreen || !robotId) {
      setIsSseConnected(false);
      return;
    }

    let cancelled = false;
    const stream = new StaffRobotRealtimeStream({
      robotId,
      getBaseUrl: () => apiClient.getBaseUrl(),
      getToken: () => apiClient.getToken() || useAuthStore.getState().token,
      onUnauthorized: () => apiClient.refreshSession(),
      onConnectionChange: (connected) => {
        if (!cancelled) setIsSseConnected(connected);
      },
      onUpdate: (update) => {
        if (cancelled) return;
        if (update.snapshot) setRobotSnapshot(update.snapshot);
        if (update.pose) setLivePose(update.pose);
        setIsPoseLive(update.isPoseLive);
        setPoseEpoch(update.poseEpoch);
      },
    });

    const pullSnapshotAndBattery = async (includeChargers = false) => {
      const startedAt = Date.now();
      const [snapRes, batRes, polRes, chgRes] = await Promise.allSettled([
        robotApi.getRobotSnapshot(robotId),
        robotApi.getRobotBattery(robotId),
        robotApi.getRobotBatteryPolicy(robotId),
        includeChargers ? robotApi.getRobotChargers(robotId) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      if (batRes.status === 'fulfilled') {
        setRobotBattery(batRes.value);
      }
      if (polRes.status === 'fulfilled') {
        setRobotBatteryPolicy(polRes.value);
      }
      if (chgRes.status === 'fulfilled' && Array.isArray(chgRes.value)) {
        setRobotChargers(chgRes.value);
      }
      if (snapRes.status === 'fulfilled' && snapRes.value) {
        const applied = stream.applyHttpSnapshot(snapRes.value, startedAt);
        if (applied) {
          if (applied.snapshot) setRobotSnapshot(applied.snapshot);
          if (applied.pose) setLivePose(applied.pose);
          setIsPoseLive(applied.isPoseLive);
          setPoseEpoch(applied.poseEpoch);
        } else if (!snapRes.value.latestPose) {
          const hist = await robotApi.getRobotLocationHistory(robotId, 0, 1).catch(() => null);
          if (!cancelled && hist?.content?.[0]) {
            setLivePose(hist.content[0]);
            setIsPoseLive(false);
          }
        }
      }
    };

    void pullSnapshotAndBattery(true);
    stream.start();

    const fallbackPoll = setInterval(() => {
      if (!stream.isConnected()) {
        void pullSnapshotAndBattery(false);
      } else {
        void robotApi
          .getRobotBatteryPolicy(robotId)
          .then((pol) => {
            if (!cancelled) setRobotBatteryPolicy(pol);
          })
          .catch(() => {});
      }
    }, 10000);

    return () => {
      cancelled = true;
      clearInterval(fallbackPoll);
      stream.stop();
    };
  }, [isActiveScreen, trackedRobot?.robotId]);

  const renderedRobotPose: MapRobotPose | null = useMemo(() => {
    const normalized = normalizeRobotPose(livePose);
    if (!normalized) return null;
    if (activeMap?.mapId && normalized.mapId && normalized.mapId !== activeMap.mapId) {
      return null;
    }
    return {
      robotId: normalized.robotId,
      mapId: normalized.mapId,
      xM: normalized.xM,
      yM: normalized.yM,
      yawRad: normalized.yawRad,
      fresh: isPoseLive,
      capturedAt: normalized.capturedAt,
    };
  }, [livePose, activeMap?.mapId, isPoseLive]);

  const effectiveCreateCheckpoints = useMemo(() => {
    if (!isAdmin && selectedStaffFlow) {
      return selectedStaffFlow.fixedCheckpoints.map((cp) => ({
        id: cp.id,
        primaryEndpointId: cp.primaryEndpointId,
        label: cp.label,
        xM: Number(cp.xM) || 0,
        yM: Number(cp.yM) || 0,
      }));
    }
    const resolved: Array<{
      id: string;
      primaryEndpointId: string;
      label: string;
      xM: number;
      yM: number;
    }> = [];
    for (const cp of checkpoints) {
      if (cp.targetType === 'group' && cp.endpointGroupId) {
        const g = eligibleRoomGroups.find((x) => x.group.endpointGroupId === cp.endpointGroupId);
        if (g) {
          resolved.push({
            id: `group:${g.group.endpointGroupId}`,
            primaryEndpointId: g.primaryEndpoint.endpointId,
            label: g.label,
            xM: Number(g.primaryEndpoint.xM) || 0,
            yM: Number(g.primaryEndpoint.yM) || 0,
          });
        }
      } else if (cp.endpointId) {
        const ep = allEndpoints.find((x) => x.endpointId === cp.endpointId);
        if (ep) {
          const room = ep.roomId ? rooms.find((r) => r.roomId === ep.roomId) : undefined;
          resolved.push({
            id: ep.endpointId,
            primaryEndpointId: ep.endpointId,
            label: room ? room.roomName : ep.endpointName || ep.endpointCode,
            xM: Number(ep.xM) || 0,
            yM: Number(ep.yM) || 0,
          });
        }
      }
    }
    return resolved;
  }, [isAdmin, selectedStaffFlow, checkpoints, eligibleRoomGroups, allEndpoints, rooms]);

  // CHỈ vẽ đường dẫn plannedPath khi có quỹ đạo tránh tường thực sự từ Nav2 (navigationPlan.points).
  // Tuyệt đối không nối thẳng tọa độ [cp1 -> cp2 -> cp3] gây đâm xuyên tường trên bản đồ.
  const mapPlannedPath: MapPlanPoint[] | null = useMemo(() => {
    if (subView !== 'monitor') return null;
    const isRobotNavigating =
      trackedRobot?.status === 'BUSY' ||
      selectedMission?.overallStatus === 'RUNNING';
    if (!isRobotNavigating) return null;

    const navPoints = robotSnapshot?.navigationPlan?.points;
    if (
      Array.isArray(navPoints) &&
      navPoints.length >= 2 &&
      (!robotSnapshot?.navigationPlan?.mapId ||
        robotSnapshot.navigationPlan.mapId === activeMap?.mapId)
    ) {
      return navPoints.map((pt) => ({ xM: Number(pt.xM), yM: Number(pt.yM) }));
    }

    return null;
  }, [
    subView,
    trackedRobot?.status,
    selectedMission?.overallStatus,
    robotSnapshot?.navigationPlan,
    activeMap?.mapId,
  ]);

  // Ghim đánh số các điểm tuần tra (1, 2, 3...) trực quan trên bản đồ mà không kẻ đường xuyên tường
  const mapPatrolWaypoints: PatrolMapWaypoint[] | null = useMemo(() => {
    if (subView === 'create') {
      if (effectiveCreateCheckpoints.length === 0) return null;
      return effectiveCreateCheckpoints.map((cp, idx) => ({
        order: idx + 1,
        xM: cp.xM,
        yM: cp.yM,
        label: cp.label,
        status: 'QUEUED' as const,
      }));
    }

    if (!selectedMission) return null;
    if (selectedMission.stops.length > 0) {
      const seenKeys = new Set<string>();
      const pins: PatrolMapWaypoint[] = [];
      for (const st of selectedMission.stops) {
        if (typeof st.xM !== 'number' || typeof st.yM !== 'number') continue;
        const k = st.endpointId || `${st.xM.toFixed(2)}:${st.yM.toFixed(2)}`;
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        pins.push({
          order: pins.length + 1,
          xM: st.xM,
          yM: st.yM,
          label: st.label,
          status: st.status,
        });
      }
      if (pins.length > 0) return pins;
    }

    if (selectedMission.routePoints.length > 0) {
      return selectedMission.routePoints.map((rp, idx) => ({
        order: idx + 1,
        xM: rp.xM,
        yM: rp.yM,
        label: rp.label,
        status:
          selectedMission.overallStatus === 'COMPLETED'
            ? ('DONE' as const)
            : selectedMission.overallStatus === 'ATTENTION'
            ? ('FAILED' as const)
            : ('QUEUED' as const),
      }));
    }

    return null;
  }, [subView, effectiveCreateCheckpoints, selectedMission]);

  const mapEndpoints = useMemo(
    () =>
      activeMap
        ? allEndpoints.filter((ep) => ep.mapId === activeMap.mapId && ep.active !== false)
        : [],
    [activeMap, allEndpoints]
  );

  const mapZones = useMemo(
    () =>
      activeMap
        ? zones.filter((z) => (!z.mapId || z.mapId === activeMap.mapId) && z.active !== false)
        : [],
    [activeMap, zones]
  );

  const effectiveSelectedEndpointId = useMemo(() => {
    if (subView === 'create') {
      return (
        effectiveCreateCheckpoints[effectiveCreateCheckpoints.length - 1]?.primaryEndpointId ||
        null
      );
    }
    if (focusedEndpointId) return focusedEndpointId;
    return selectedMission?.activeStop?.endpointId || null;
  }, [subView, effectiveCreateCheckpoints, focusedEndpointId, selectedMission]);

  const handleMapSelectEndpoint = useCallback(
    (ep: EndpointResponse) => {
      if (subView === 'create') {
        if (!isAdmin) return;
        const eligible = eligibleEndpoints.some((e) => e.endpointId === ep.endpointId);
        if (!eligible) return;
        setCheckpoints((prev) => {
          const emptyIdx = prev.findIndex((c) => !c.endpointId && !c.endpointGroupId);
          const targetIdx = emptyIdx !== -1 ? emptyIdx : prev.length - 1;
          return prev.map((item, idx) =>
            idx === targetIdx
              ? { ...item, targetType: 'endpoint', endpointId: ep.endpointId, endpointGroupId: '' }
              : item
          );
        });
        setFormErrors([]);
        return;
      }
      setFocusedEndpointId(ep.endpointId);
    },
    [subView, isAdmin, eligibleEndpoints]
  );

  const handleChangeCheckpointCount = (nextCount: number) => {
    const clamped = Math.max(3, Math.min(11, nextCount));
    setCheckpointCount(clamped);
    setCheckpoints((prev) =>
      Array.from({ length: clamped }, (_, idx) => prev[idx] || makeCheckpointSlot(idx))
    );
    setFormErrors([]);
  };

  const handleAutoFillCheckpoints = () => {
    if (eligibleEndpoints.length === 0 && eligibleRoomGroups.length === 0) {
      Alert.alert(
        'Chưa có điểm khả dụng',
        'Bản đồ này chưa có điểm dừng hoặc nhóm phòng khả dụng để điền nhanh.'
      );
      return;
    }
    setCheckpoints((prev) =>
      prev.map((cp, idx) => {
        if (idx < eligibleRoomGroups.length) {
          return {
            ...cp,
            targetType: 'group',
            endpointGroupId: eligibleRoomGroups[idx].group.endpointGroupId,
            endpointId: '',
          };
        }
        const ep =
          eligibleEndpoints[(idx - eligibleRoomGroups.length) % eligibleEndpoints.length];
        return {
          ...cp,
          targetType: 'endpoint',
          endpointId: ep?.endpointId || '',
          endpointGroupId: '',
        };
      })
    );
    setFormErrors([]);
  };

  const handleMoveCheckpoint = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= checkpoints.length) return;
    setCheckpoints((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
  };

  const handleApplyAdminPresetFlow = (flow: AdminPatrolFlowItem) => {
    setSelectedPresetFlowId(flow.flowId);
    const clampedCount = Math.max(3, Math.min(11, flow.checkpointCount));
    setCheckpointCount(clampedCount);
    setRepeatCount(flow.lockedRounds);
    setMaxSpeedMps(flow.lockedSpeedMps);
    setCheckpoints(
      Array.from({ length: clampedCount }, (_, idx) => {
        const opt = flow.fixedCheckpoints[idx];
        if (!opt) return makeCheckpointSlot(idx);
        return {
          key: `preset_${flow.flowId}_${idx}`,
          targetType: opt.targetMode === 'ENDPOINT_GROUP' ? 'group' : 'endpoint',
          endpointId:
            opt.targetMode === 'ENDPOINT' ? opt.endpointId || opt.primaryEndpointId : '',
          endpointGroupId: opt.targetMode === 'ENDPOINT_GROUP' ? opt.endpointGroupId || '' : '',
        };
      })
    );
    setFormErrors([]);
  };

  const resolveCheckpointDisplayLabel = useCallback(
    (cp: PatrolCheckpointDraft): string => {
      if (cp.targetType === 'group' && cp.endpointGroupId) {
        const found = eligibleRoomGroups.find(
          (g) => g.group.endpointGroupId === cp.endpointGroupId
        );
        return found ? found.label : 'Chọn nhóm điểm phòng...';
      }
      if (cp.endpointId) {
        const ep = allEndpoints.find((e) => e.endpointId === cp.endpointId);
        if (ep) {
          const room = ep.roomId ? rooms.find((r) => r.roomId === ep.roomId) : undefined;
          return room
            ? `${room.roomName} (${ep.endpointCode})`
            : `${ep.endpointName || ep.endpointCode} (${ep.endpointCode})`;
        }
      }
      return cp.targetType === 'group'
        ? 'Chọn nhóm điểm phòng (Né cửa đóng)...'
        : 'Chọn phòng / điểm ghé tuần tra...';
    },
    [eligibleRoomGroups, allEndpoints, rooms]
  );

  const pickerCheckpoint = useMemo(
    () => checkpoints.find((c) => c.key === pickerCheckpointKey) || null,
    [checkpoints, pickerCheckpointKey]
  );

  const selectedDispatchRobot =
    dispatchRobots.find((robot) => robot.robotId === selectedRobotId) ?? dispatchRobots[0] ?? null;

  const immediateReadiness = useMemo(
    () =>
      evaluatePatrolImmediateReadiness(
        selectedDispatchRobot,
        robotSnapshot?.robot?.robotId === selectedDispatchRobot?.robotId ? robotSnapshot : null,
        robotBatteryPolicy?.robotId === selectedDispatchRobot?.robotId
          ? robotBatteryPolicy
          : null,
        activeMap?.mapId || ''
      ),
    [selectedDispatchRobot, robotSnapshot, robotBatteryPolicy, activeMap?.mapId]
  );

  const applyOnceOffsetMinutes = (minutes: number) => {
    const target = new Date(Date.now() + minutes * 60_000);
    const [date, time] = formatPatrolStart(target).split(' ');
    setStartDate(date);
    setStartTime(time);
    setFormErrors([]);
  };

  const buildCurrentRunDraft = useCallback((): PatrolRunDraft => {
    const parsedMinutes = Number(intervalMinutesText);
    return {
      mapId: activeMap?.mapId || '',
      robotId: selectedDispatchRobot?.robotId || '',
      checkpointCount,
      checkpoints,
      repeatCount,
      maxSpeedMps,
      priority: isAdmin ? patrolPriority : undefined,
      timing,
      startsAtIso: parsePatrolStart(startDate.trim() + ' ' + startTime.trim()),
      intervalSec: parsedMinutes * 60,
      cronExpression: isAdmin ? cronExpression.trim() : dailyPatrolCron(dailyTime),
      timezone: 'Asia/Ho_Chi_Minh',
      scheduleName: scheduleName.trim() || undefined,
    };
  }, [
    activeMap?.mapId,
    selectedDispatchRobot?.robotId,
    checkpointCount,
    checkpoints,
    repeatCount,
    maxSpeedMps,
    patrolPriority,
    timing,
    startDate,
    startTime,
    intervalMinutesText,
    cronExpression,
    isAdmin,
    dailyTime,
    scheduleName,
  ]);

  const resolveTemplateWorkflowId = useCallback(
    async (count: number): Promise<string> => {
      const resolved = resolvePatrolTemplateWorkflowId({
        checkpointCount: count,
        adminTemplates,
        workflows: publishedWorkflows,
      });
      if (resolved) return resolved;
      if (isAdmin) {
        const prepared = await patrolApi.prepareAdminPatrolTemplate(count);
        if (prepared?.workflowId && prepared.available) {
          return prepared.workflowId;
        }
      }
      throw new Error(
        `Trên máy chủ hiện mới có mẫu tuần tra ${
          publishedCounts.join(', ') || '3, 4'
        } điểm. Vui lòng chọn đúng số điểm của mẫu khả dụng.`
      );
    },
    [adminTemplates, publishedWorkflows, isAdmin, publishedCounts]
  );

  const handleSubmitPatrolOrSchedule = useCallback(
    async (existingAttempt?: PatrolSubmissionAttempt | null) => {
      if (submitLock.current) return;
      setSubmitError(null);
      setSubmitNotice(null);

      if (pendingAttempt && !existingAttempt) return;
      let attemptToRun = existingAttempt || null;
      if (!attemptToRun) {
        const draft = buildCurrentRunDraft();
        const mapsForCheck =
          availableMaps.length > 0 ? availableMaps : activeMap ? [activeMap] : [];
        const robotsForCheck =
          physicalRobots.length > 0
            ? physicalRobots
            : selectedDispatchRobot
            ? [selectedDispatchRobot]
            : [];

        const errors = !isAdmin
          ? validateStaffAdminFlowSelection({
              adminFlow: selectedStaffFlow,
              mapId: draft.mapId,
              robotId: draft.robotId,
              timing: draft.timing,
              startsAtIso: draft.startsAtIso,
              intervalSec: draft.intervalSec,
              cronExpression: draft.cronExpression,
              timezone: draft.timezone,
              maps: mapsForCheck,
              robots: dispatchRobots,
            })
          : validatePatrolDraft(draft, {
              maps: mapsForCheck,
              robots: robotsForCheck,
              endpoints: allEndpoints,
              groups: endpointGroups,
              groupMembers,
              rooms,
              workflows: publishedWorkflows,
            });

        if (isAdmin && draft.timing === 'NOW' && !immediateReadiness.ready) {
          errors.push(...immediateReadiness.reasons);
        }

        if (errors.length > 0) {
          setFormErrors([...new Set(errors)]);
          return;
        }
        setFormErrors([]);
      }

      submitLock.current = true;
      setIsSubmitting(true);
      setSubmitProgressText(
        timing === 'NOW'
          ? 'Đang xếp hàng tuyến tuần tra cho Robot...'
          : 'Đang tạo & kích hoạt lịch hẹn tuần tra...'
      );

      try {
        if (!attemptToRun) {
          const draft = buildCurrentRunDraft();
          if (!isAdmin) {
            attemptToRun = prepareAdminFlowPatrolAttempt({
              adminFlow: selectedStaffFlow!,
              mapId: draft.mapId,
              robotId: draft.robotId,
              timing: draft.timing,
              startsAtIso: draft.startsAtIso,
              intervalSec: draft.intervalSec,
              cronExpression: draft.cronExpression,
              timezone: draft.timezone,
              scheduleName: draft.scheduleName,
              navigationSessionId: immediateReadiness.navigationSessionId,
              idempotencyUuid: generatePatrolIdempotencyUuid(),
              actorRole: currentUser?.role,
            });
          } else {
            const wfId = await resolveTemplateWorkflowId(draft.checkpointCount);
            attemptToRun = preparePatrolAttempt({
              draft,
              workflowId: wfId,
              mapName: activeMap?.mapName,
              navigationSessionId: immediateReadiness.navigationSessionId,
              idempotencyUuid: generatePatrolIdempotencyUuid(),
              actorRole: currentUser?.role,
            });
          }
          await persistPatrolAttemptState(attemptToRun);
        }

        if (!isAdmin && attemptToRun.kind !== 'schedule') {
          throw new StaffPatrolSelectionError('Hãy chọn lại tuyến để tạo lượt tuần tra.');
        }
        let shouldLookupServerCode = Boolean(existingAttempt);
        const outcome = await continuePatrolSubmission(attemptToRun, {
          findJobByKey: patrolApi.findWorkflowJobByIdempotencyKey,
          createJob: patrolApi.createWorkflowJob,
          getScheduleById: (id) => scheduleApi.getScheduleDetail(id, isAdmin),
          findScheduleByCode: async (code) => {
            if (!shouldLookupServerCode) {
              shouldLookupServerCode = true;
              return null;
            }
            return scheduleApi.findScheduleByCode(code, isAdmin);
          },
          createSchedule: scheduleApi.createSchedule,
          activateSchedule: scheduleApi.activateSchedule,
          checkRetry: isAdmin ? undefined : async (saved) => {
            if (existingAttempt) checkStaffPatrolRetry(existingAttempt, adminFlows, activeMap?.mapId || '');
            await verifyStaffPatrolAttempt(attemptToRun!, currentUser?.accountId, activeMap?.mapId || '', saved);
          },
          onPersistAttempt: async (next) => {
            if (next) attemptToRun = next;
            await persistPatrolAttemptState(next);
          },
        });

        setSubmitProgressText('');
        const immediate =
          outcome.kind === 'schedule' &&
          attemptToRun.kind === 'schedule' &&
          Boolean(attemptToRun.runImmediately);

        if (immediate) {
          void Promise.all([loadAdminFlowsAndFacility(), loadPatrolData(true)]);
          onPatrolListMutated?.();
        } else {
          await Promise.all([loadAdminFlowsAndFacility(), loadPatrolData(true)]);
          onPatrolListMutated?.();
        }

        if (outcome.kind === 'job') {
          const mId = `job:${outcome.jobId}`;
          manuallyCollapsedIdRef.current = null;
          setSelectedMissionId(mId);
          setFocusedEndpointId(null);
          setFilterTab('all');
          setSubView('monitor');
          setSubmitNotice(
            outcome.status === 'QUEUED'
              ? 'Đã xếp hàng tuần tra. Robot sẽ chạy khi đến lượt.'
              : 'Đã phát lệnh tuần tra ngay thành công!'
          );
          onMissionCreated?.(mId);
        } else {
          setScheduleName('');
          if (immediate) {
            setFilterTab('all');
            setSelectedMissionId(null);
            setFocusedEndpointId(null);
            if (outcome.schedule.status === 'ACTIVE' || outcome.schedule.lastRunAt) {
              const now = Date.now();
              setAwaitingImmediateWatch({
                scheduleId: outcome.schedule.scheduleId,
                workflowId: outcome.workflowId,
                robotId: outcome.schedule.robotId || '',
                submittedAtMs: now,
                expiresAtMs: now + IMMEDIATE_PATROL_POLL_WINDOW_MS,
              });
            }
          }
          setSubView(immediate ? 'monitor' : 'schedules');
          if (immediate) {
            setSubmitNotice(outcome.schedule.lastRunAt
              ? 'Máy chủ đã tạo lượt tuần tra.'
              : outcome.schedule.status === 'ACTIVE'
              ? 'Đã gửi yêu cầu. Robot sẽ chạy khi đủ điều kiện trong 5 phút tới.'
              : 'Yêu cầu chạy ngay đã hết hạn. Hãy gửi lại khi robot sẵn sàng.');
          } else {
            setSubmitNotice(outcome.schedule.status === 'ACTIVE'
              ? 'Đã bật lịch tuần tra.'
              : 'Lịch đã kết thúc và không còn lượt chạy.');
          }
        }
      } catch (err: any) {
        if (err instanceof StaffPatrolSelectionError) {
          if (attemptToRun?.kind !== 'schedule' || !attemptToRun.scheduleId) await persistPatrolAttemptState(null);
          setSubmitError(err.message);
          await loadAdminFlowsAndFacility();
        } else if (err?.status === 403) {
          const savedSchedule = attemptToRun?.kind === 'schedule' && attemptToRun.scheduleId;
          if (!savedSchedule) await persistPatrolAttemptState(null);
          setSubmitError(
            savedSchedule ? 'Lịch đã lưu. Tài khoản chưa được cấp quyền kích hoạt lịch.'
              : attemptToRun?.kind === 'schedule'
              ? 'Tài khoản chưa được quyền tuần tra trên robot đã chọn.'
              : 'Tài khoản chưa được cấp quyền chạy tuần tra ngay.'
          );
        } else {
          setSubmitError(
            userMessage(
              err,
              'Chưa xác nhận được phản hồi từ máy chủ. Bấm "Kiểm tra lại" để đối soát an toàn không tạo trùng.'
            )
          );
        }
      } finally {
        submitLock.current = false;
        setIsSubmitting(false);
        setSubmitProgressText('');
      }
    },
    [
      adminFlows,
      pendingAttempt,
      buildCurrentRunDraft,
      availableMaps,
      activeMap,
      physicalRobots,
      dispatchRobots,
      selectedDispatchRobot,
      allEndpoints,
      endpointGroups,
      groupMembers,
      rooms,
      publishedWorkflows,
      isAdmin,
      selectedStaffFlow,
      currentUser?.role,
      currentUser?.accountId,
      immediateReadiness,
      timing,
      resolveTemplateWorkflowId,
      persistPatrolAttemptState,
      loadAdminFlowsAndFacility,
      loadPatrolData,
      onPatrolListMutated,
      onMissionCreated,
    ]
  );

  const handleToggleSchedule = useCallback(
    async (schedule: ScheduleResponse) => {
      if (busyScheduleId) return;
      setBusyScheduleId(schedule.scheduleId);
      try {
        if (schedule.status === 'ACTIVE') {
          await scheduleApi.pauseSchedule(schedule.scheduleId);
        } else {
          if (!isAdmin) await verifyStaffPatrolAccess(schedule, currentUser?.accountId);
          await scheduleApi.activateSchedule(schedule.scheduleId);
        }
        await loadAdminFlowsAndFacility();
        onPatrolListMutated?.();
      } catch (err: any) {
        Alert.alert(
          'Không thể cập nhật lịch hẹn',
          userMessage(err, 'Vui lòng kiểm tra kết nối và thử lại.')
        );
      } finally {
        setBusyScheduleId(null);
      }
    },
    [busyScheduleId, loadAdminFlowsAndFacility, onPatrolListMutated, isAdmin, currentUser?.accountId]
  );

  const openPauseOrResumeDialog = useCallback(
    (action: 'pause' | 'resume', mission: PatrolMissionSummary) => {
      setControlReason('');
      setReasonDialog({ action, mission });
    },
    []
  );

  const executeConfirmPauseOrResume = useCallback(async () => {
    if (!reasonDialog || busyControlMissionId || cancellingMissionId) return;
    const { action, mission } = reasonDialog;
    const finalReason =
      controlReason.trim() ||
      (action === 'pause'
        ? 'Nhân viên tạm dừng tuần tra từ ứng dụng di động'
        : 'Nhân viên tiếp tục lượt tuần tra từ ứng dụng di động');

    setBusyControlMissionId(mission.missionId);
    try {
      if (action === 'pause') {
        const res = await pausePatrolMission(
          mission,
          {
            cancelServiceRequest: dispatchApi.cancelServiceRequest,
            cancelJob: dispatchApi.cancelJob,
            suspendJob: patrolApi.suspendPatrolJob,
          },
          finalReason
        );
        if (res.pausedBatch) {
          const nextPaused = {
            ...pausedBatchesById,
            [mission.missionId]: res.pausedBatch,
          };
          setPausedBatchesById(nextPaused);
          await savePausedPatrolBatches(patrolScopeKey, nextPaused);
        }
      } else {
        const pausedRecord = pausedBatchesById[mission.missionId];
        await resumePatrolMission(
          mission,
          pausedRecord,
          {
            createNavigationRequest: dispatchApi.createNavigationRequest,
            submitServiceRequest: dispatchApi.submitServiceRequest,
            resumeJob: patrolApi.resumePatrolJob,
          },
          finalReason
        );
        if (pausedBatchesById[mission.missionId]) {
          const nextPaused = { ...pausedBatchesById };
          delete nextPaused[mission.missionId];
          setPausedBatchesById(nextPaused);
          await savePausedPatrolBatches(patrolScopeKey, nextPaused);
        }
      }

      setReasonDialog(null);
      setControlReason('');
      await loadPatrolData(true);
      onPatrolListMutated?.();
    } catch (err: any) {
      Alert.alert(
        action === 'pause' ? 'Không thể tạm dừng' : 'Không thể tiếp tục tuần tra',
        userMessage(err, 'Vui lòng thử lại.')
      );
    } finally {
      setBusyControlMissionId(null);
    }
  }, [
    reasonDialog,
    controlReason,
    busyControlMissionId,
    cancellingMissionId,
    pausedBatchesById,
    patrolScopeKey,
    loadPatrolData,
    onPatrolListMutated,
  ]);

  const selectedMissionHolds = useMemo(() => {
    const jId = selectedMission?.activeStop?.jobId || selectedMission?.stops[0]?.jobId;
    const patrolState = jId ? jobDetailsById[jId]?.patrol : null;
    return summarizePatrolHolds(patrolState);
  }, [selectedMission, jobDetailsById]);

  const handleCancelMission = useCallback(
    (mission: PatrolMissionSummary) => {
      if (!mission.canCancel || cancellingMissionId || busyControlMissionId) return;
      Alert.alert(
        'Hủy nhiệm vụ tuần tra',
        `Bạn có chắc muốn hủy "${mission.title}"? Robot sẽ dừng các chặng tuần tra còn lại ngay.`,
        [
          { text: 'Giữ lại', style: 'cancel' },
          {
            text: 'Hủy tuần tra',
            style: 'destructive',
            onPress: async () => {
              setCancellingMissionId(mission.missionId);
              try {
                await cancelPatrolMission(mission, dispatchApi);
                if (pausedBatchesById[mission.missionId]) {
                  const nextPaused = { ...pausedBatchesById };
                  delete nextPaused[mission.missionId];
                  setPausedBatchesById(nextPaused);
                  await savePausedPatrolBatches(patrolScopeKey, nextPaused);
                }
                await loadPatrolData(true);
                onPatrolListMutated?.();
              } catch (err: any) {
                Alert.alert('Không thể hủy tuần tra', userMessage(err, 'Vui lòng thử lại.'));
              } finally {
                setCancellingMissionId(null);
              }
            },
          },
        ]
      );
    },
    [
      cancellingMissionId,
      busyControlMissionId,
      pausedBatchesById,
      patrolScopeKey,
      loadPatrolData,
      onPatrolListMutated,
    ]
  );

  const batteryDisplay = useMemo(
    () => formatRobotBatteryDisplay(robotBattery, trackedRobot),
    [robotBattery, trackedRobot]
  );
  const batteryPolicyInfo = useMemo(
    () =>
      formatBatteryPolicySummary(
        robotBatteryPolicy?.robotId === trackedRobot?.robotId ? robotBatteryPolicy : null
      ),
    [robotBatteryPolicy, trackedRobot?.robotId]
  );
  const robotBadge = useMemo(() => formatRobotStatusLabel(trackedRobot), [trackedRobot]);

  const handleReturnToCharger = useCallback(() => {
    const targetRobotId = trackedRobot?.robotId;
    if (!canReturnToCharger || !targetRobotId || chargerRequestInFlight.current) return;
    Alert.alert(
      'Đưa robot về trạm sạc?',
      'Robot sẽ dừng công việc hiện tại một cách an toàn và di chuyển về điểm trạm sạc trên bản đồ.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Về trạm sạc ngay',
          onPress: async () => {
            const { token, user } = useAuthStore.getState();
            const { staffMe, shifts } = useStaffProfileStore.getState();
            const canSend = token && user?.accountId === currentUser?.accountId &&
              canStaffSosRequestChargerReturn({
                user,
                staffMe,
                shifts,
                rooms: useSosDutyStore.getState().rooms,
              });
            if (!canSend || chargerRequestInFlight.current) return;

            chargerRequestInFlight.current = true;
            setReturningToCharger(true);
            try {
              const updated = await robotApi.returnRobotToCharger(
                targetRobotId,
                robotChargers[0]?.endpointId
              );
              setRobotBatteryPolicy(updated);
              await loadPatrolData(true);
              onPatrolListMutated?.();
              Alert.alert('Đã gửi lệnh', 'Robot đang chuẩn bị quay về trạm sạc.');
            } catch (err: any) {
              Alert.alert(
                'Không thể gọi về trạm sạc',
                err?.status === 403
                  ? 'Máy chủ chưa cấp quyền điều robot về sạc cho tài khoản này.'
                  : userMessage(err, 'Vui lòng kiểm tra điểm sạc trên bản đồ và thử lại.')
              );
            } finally {
              chargerRequestInFlight.current = false;
              setReturningToCharger(false);
            }
          },
        },
      ]
    );
  }, [
    canReturnToCharger,
    currentUser?.accountId,
    trackedRobot?.robotId,
    robotChargers,
    loadPatrolData,
    onPatrolListMutated,
  ]);

  const missionDetails = selectedMission?.missionId === effectiveSelectedMissionId && selectedMission ? (
    <View style={styles.card}>
      <View style={styles.missionDetailHeader}>
        <View style={styles.flex}>
          <View style={styles.rowCenterWrap}>
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor: selectedMission.statusBg,
                  borderColor: selectedMission.statusBorder,
                },
              ]}
            >
              <Text
                style={[styles.statusBadgeText, { color: selectedMission.statusColor }]}
              >
                {selectedMission.statusLabel}
              </Text>
            </View>
            {selectedMission.speedMps ? (
              <Text style={styles.metaSmallPill}>{selectedMission.speedMps} m/s</Text>
            ) : null}
            {selectedMission.continuous ? (
              <Text style={styles.metaSmallPill}>
                Vòng {selectedMission.currentRound} · Liên tục
              </Text>
            ) : selectedMission.rounds > 1 ? (
              <Text style={styles.metaSmallPill}>
                Vòng {selectedMission.currentRound}/{selectedMission.rounds}
              </Text>
            ) : null}
          </View>
          <Text style={styles.detailMissionTitle}>
            {userMessage(selectedMission.title, 'Nhiệm vụ tuần tra')}
          </Text>
          <Text style={styles.detailMissionSub}>
            {userMessage(selectedMission.statusDetail, 'Cần kiểm tra trạng thái nhiệm vụ.')}
          </Text>
        </View>

        <View style={styles.progressCircleChip}>
          <Text style={styles.progressCircleValue}>
            {selectedMission.completedStops}/{selectedMission.totalStops}
          </Text>
          <Text style={styles.progressCircleLabel}>điểm</Text>
        </View>
      </View>

      {/* Hiển thị lý do giữ Job (holds) & trạng thái chờ phiên điều hướng từ Backend */}
      {(selectedMissionHolds.labels.length > 0 || selectedMissionHolds.blockedMessage) && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 8,
            padding: 10,
            borderRadius: 10,
            backgroundColor: '#FFFBEB',
            borderWidth: 1,
            borderColor: '#FDE68A',
          }}
        >
          <AlertCircle size={15} color="#B45309" style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 2 }}>
            {selectedMissionHolds.labels.length > 0 && (
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#92400E' }}>
                Đang giữ job: {selectedMissionHolds.labels.join(' · ')}
              </Text>
            )}
            <Text style={{ fontSize: 11.5, color: '#78350F', lineHeight: 16 }}>
              {selectedMissionHolds.blockedMessage ||
                'BE tự động tiếp tục khi các lý do giữ job được giải quyết và phiên điều hướng sẵn sàng.'}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            {
              width: `${Math.max(
                selectedMission.overallStatus === 'RUNNING' ? 8 : 0,
                selectedMission.progressPercent
              )}%`,
              backgroundColor:
                selectedMission.overallStatus === 'COMPLETED'
                  ? '#10B981'
                  : selectedMission.overallStatus === 'CANCELLED'
                  ? '#94A3B8'
                  : '#0284C7',
            },
          ]}
        />
      </View>

      <View style={styles.timelineList}>
        {selectedMission.stops.map((stop, idx) => {
          const isFocused =
            Boolean(stop.endpointId) && effectiveSelectedEndpointId === stop.endpointId;
          const isLast = idx === selectedMission.stops.length - 1;
          return (
            <TouchableOpacity
              key={`${selectedMission.missionId}-${stop.stopNumber}`}
              style={[styles.timelineRow, isFocused && styles.timelineRowFocused]}
              onPress={() => {
                if (stop.endpointId) setFocusedEndpointId(stop.endpointId);
              }}
              activeOpacity={0.8}
            >
              <View style={styles.timelineLeftRail}>
                <View
                  style={[
                    styles.timelineDot,
                    stop.status === 'DONE' && styles.timelineDotDone,
                    stop.status === 'RUNNING' && styles.timelineDotRunning,
                    stop.status === 'PAUSED' && styles.timelineDotPaused,
                    (stop.status === 'CANCELLED' || stop.status === 'FAILED') &&
                      styles.timelineDotMuted,
                  ]}
                >
                  {stop.status === 'DONE' ? (
                    <Check size={11} color="#FFFFFF" strokeWidth={3} />
                  ) : (
                    <Text
                      style={[
                        styles.timelineDotNum,
                        (stop.status === 'RUNNING' || stop.status === 'PAUSED') && {
                          color: '#FFFFFF',
                        },
                      ]}
                    >
                      {stop.stopNumber}
                    </Text>
                  )}
                </View>
                {!isLast && (
                  <View
                    style={[
                      styles.timelineConnector,
                      stop.status === 'DONE' && styles.timelineConnectorDone,
                    ]}
                  />
                )}
              </View>

              <View style={styles.timelineBody}>
                <View style={styles.rowBetween}>
                  <Text style={styles.timelineStopTitle} numberOfLines={1}>
                    {stop.label}
                  </Text>
                  <Text
                    style={[
                      styles.timelineStopStatus,
                      stop.status === 'DONE' && { color: '#047857' },
                      stop.status === 'RUNNING' && { color: '#0284C7' },
                      stop.status === 'FAILED' && { color: '#B91C1C' },
                    ]}
                  >
                    {stop.statusLabel}
                  </Text>
                </View>
                <Text style={styles.timelineStopMeta}>
                  {stop.endedAt
                    ? `Hoàn tất lúc ${formatShortTime(stop.endedAt)}`
                    : stop.status === 'DONE'
                    ? 'Đã hoàn thành kiểm tra tại điểm'
                    : stop.startedAt
                    ? `Bắt đầu lúc ${formatShortTime(stop.startedAt)}`
                    : selectedMission.rounds > 1
                    ? `Vòng ${stop.roundNumber} · Chạm để xem điểm trên bản đồ`
                    : 'Chạm để định vị điểm trên bản đồ'}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Điều khiển lượt tuần tra đang được chọn */}
      <View style={styles.missionActionsRow}>
        {selectedMission.canPause && (
          <TouchableOpacity
            style={styles.pauseMissionBtn}
            onPress={() => openPauseOrResumeDialog('pause', selectedMission)}
            disabled={
              busyControlMissionId === selectedMission.missionId ||
              cancellingMissionId === selectedMission.missionId
            }
            activeOpacity={0.82}
          >
            {busyControlMissionId === selectedMission.missionId ? (
              <ActivityIndicator size="small" color="#B45309" />
            ) : (
              <Pause size={15} color="#B45309" />
            )}
            <Text style={styles.pauseMissionBtnText}>Tạm dừng</Text>
          </TouchableOpacity>
        )}

        {selectedMission.canResume && (
          <TouchableOpacity
            style={styles.resumeMissionBtn}
            onPress={() => openPauseOrResumeDialog('resume', selectedMission)}
            disabled={
              busyControlMissionId === selectedMission.missionId ||
              cancellingMissionId === selectedMission.missionId
            }
            activeOpacity={0.85}
          >
            {busyControlMissionId === selectedMission.missionId ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Play size={15} color="#FFFFFF" />
            )}
            <Text style={styles.resumeMissionBtnText}>Tiếp tục chạy</Text>
          </TouchableOpacity>
        )}

        {selectedMission.canCancel ? (
          <TouchableOpacity
            style={styles.cancelMissionBtn}
            onPress={() => handleCancelMission(selectedMission)}
            disabled={
              cancellingMissionId === selectedMission.missionId ||
              busyControlMissionId === selectedMission.missionId
            }
            activeOpacity={0.82}
          >
            {cancellingMissionId === selectedMission.missionId ? (
              <ActivityIndicator size="small" color={Colors.danger} />
            ) : (
              <StopCircle size={15} color={Colors.danger} />
            )}
            <Text style={styles.cancelMissionBtnText}>Hủy tuần tra</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  ) : null;

  return (
    <View style={styles.container}>
      {/* Thanh chuyển nhanh 3 phân mục: Tiến độ & Bản đồ <-> Giao & Đặt lịch <-> Lịch hẹn */}
      <View style={styles.modeSwitchCard}>
        <TouchableOpacity
          style={[styles.modeBtn, subView === 'monitor' && styles.modeBtnActive]}
          onPress={() => setSubView('monitor')}
          accessibilityRole="tab"
          accessibilityState={{ selected: subView === 'monitor' }}
          activeOpacity={0.85}
        >
          <Compass
            size={15}
            color={subView === 'monitor' ? '#FFFFFF' : Colors.textSecondary}
          />
          <Text
            style={[styles.modeBtnText, subView === 'monitor' && styles.modeBtnTextActive]}
            numberOfLines={1}
          >
            Tiến độ
          </Text>
          {activeCount > 0 && (
            <View
              style={[
                styles.countPill,
                subView === 'monitor' ? styles.countPillLight : styles.countPillBlue,
              ]}
            >
              <Text
                style={[
                  styles.countPillText,
                  subView === 'monitor' ? styles.countPillTextLight : styles.countPillTextBlue,
                ]}
              >
                {activeCount}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.modeBtn, subView === 'create' && styles.modeBtnActive]}
          onPress={() => setSubView('create')}
          accessibilityRole="tab"
          accessibilityState={{ selected: subView === 'create' }}
          activeOpacity={0.85}
        >
          <Plus size={15} color={subView === 'create' ? '#FFFFFF' : Colors.textSecondary} />
          <Text
            style={[styles.modeBtnText, subView === 'create' && styles.modeBtnTextActive]}
            numberOfLines={1}
          >
            Giao & Lịch hẹn
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.modeBtn, subView === 'schedules' && styles.modeBtnActive]}
          onPress={() => setSubView('schedules')}
          accessibilityRole="tab"
          accessibilityState={{ selected: subView === 'schedules' }}
          activeOpacity={0.85}
        >
          <Calendar
            size={15}
            color={subView === 'schedules' ? '#FFFFFF' : Colors.textSecondary}
          />
          <Text
            style={[styles.modeBtnText, subView === 'schedules' && styles.modeBtnTextActive]}
            numberOfLines={1}
          >
            Lịch ({activeSchedules.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Thông báo thành công sau khi xếp hàng tuyến hoặc đặt lịch */}
      {submitNotice ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: '#DCFCE7',
            borderWidth: 1,
            borderColor: '#86EFAC',
            borderRadius: BorderRadius.md,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <CheckCircle2 size={16} color="#15803D" />
          <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '600', color: '#166534' }}>
            {submitNotice}
          </Text>
          <TouchableOpacity onPress={() => setSubmitNotice(null)}>
            <X size={15} color="#166534" />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Trạng thái Robot tinh gọn */}
      <View style={styles.robotStrip}>
        <View style={styles.robotIdentity}>
          <View style={styles.robotIconWrap}>
            <Bot size={18} color={Colors.primaryDark} />
          </View>
          <View style={styles.flex}>
            <View style={styles.rowCenter}>
              <Text style={styles.robotNameText} numberOfLines={1}>
                {userMessage(
                  trackedRobot?.robotName && trackedRobot.robotName !== 'string'
                    ? trackedRobot.robotName
                    : trackedRobot?.robotCode,
                  'Robot tuần tra'
                )}
              </Text>
              <View style={[styles.robotStatePill, { backgroundColor: robotBadge.bg }]}>
                <Text style={[styles.robotStatePillText, { color: robotBadge.color }]}>
                  {robotBadge.label}
                </Text>
              </View>
            </View>
            <Text style={styles.robotSubText} numberOfLines={1}>
              {activeMap ? `Bản đồ: ${activeMap.mapName}` : 'Đang tải bản đồ...'}
              {renderedRobotPose
                ? ` · Vị trí (${renderedRobotPose.xM.toFixed(1)}m, ${renderedRobotPose.yM.toFixed(1)}m)`
                : ''}
            </Text>
          </View>
        </View>

        <View style={styles.robotRightMeta}>
          <View style={styles.batteryChip}>
            <Battery size={14} color="#047857" />
            <Text style={styles.batteryChipText}>{batteryDisplay.badgeText}</Text>
          </View>
          {canReturnToCharger && trackedRobot?.robotId ? (
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: '#0F172A',
                opacity: returningToCharger ? 0.65 : 1,
              }}
              disabled={returningToCharger}
              onPress={handleReturnToCharger}
              accessibilityRole="button"
              accessibilityLabel="Đưa robot về trạm sạc"
            >
              {returningToCharger ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <RotateCcw size={12} color="#FFFFFF" />
              )}
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#FFFFFF' }}>Về sạc</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Dải trạng thái Pin yếu / Tự động về trạm sạc (≤10% cảnh báo, ≤5% tự về sạc) */}
      {batteryPolicyInfo.isAlert && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 9,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: BorderRadius.md,
            borderWidth: 1,
            backgroundColor: batteryPolicyInfo.tone === 'urgent' ? '#FEF2F2' : '#FFFBEB',
            borderColor: batteryPolicyInfo.tone === 'urgent' ? '#FECACA' : '#FDE68A',
          }}
        >
          <AlertTriangle
            size={16}
            color={batteryPolicyInfo.tone === 'urgent' ? '#B91C1C' : '#B45309'}
            style={{ marginTop: 2 }}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{
                fontSize: 12.5,
                fontWeight: '700',
                color: batteryPolicyInfo.tone === 'urgent' ? '#991B1B' : '#92400E',
              }}
            >
              {batteryPolicyInfo.headline}
            </Text>
            <Text
              style={{
                fontSize: 11.5,
                lineHeight: 16,
                color: batteryPolicyInfo.tone === 'urgent' ? '#7F1D1D' : '#78350F',
              }}
            >
              {batteryPolicyInfo.detail}
              {robotChargers.length > 0
                ? ` · Trạm sạc: ${robotChargers
                    .map((c) => c.endpointName || c.endpointCode)
                    .join(', ')}`
                : ''}
            </Text>
          </View>
        </View>
      )}

      {subView === 'create' ? (
        /* ==================== MÀN GIAO TUẦN TRA LUÔN HOẶC ĐẶT LỊCH HẸN CHO STAFF ==================== */
        <View style={styles.sectionStack}>
          {/* Lựa chọn 2 chế độ nổi bật: Tuần tra luôn <-> Đặt lịch hẹn tuần tra */}
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>Thời điểm chạy</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[
                  {
                    flex: 1,
                    paddingVertical: 12,
                    paddingHorizontal: 10,
                    borderRadius: BorderRadius.md,
                    borderWidth: 1.5,
                    borderColor: timing === 'NOW' ? Colors.primaryBrand : '#E2E8F0',
                    backgroundColor: timing === 'NOW' ? '#EFF6FF' : '#F8FAFC',
                    alignItems: 'center',
                    gap: 4,
                  },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: timing === 'NOW' }}
                onPress={() => {
                  setSubmitError(null);
                  setTiming('NOW');
                  setFormErrors([]);
                }}
                activeOpacity={0.85}
              >
                <Play
                  size={18}
                  color={timing === 'NOW' ? Colors.primaryDark : Colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13.5,
                    fontWeight: '700',
                    color: timing === 'NOW' ? Colors.primaryDark : Colors.textPrimary,
                  }}
                >
                  Tuần tra luôn
                </Text>
                <Text style={{ fontSize: 11, color: Colors.textSecondary, textAlign: 'center' }}>
                  Chạy tuyến đã chọn
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  {
                    flex: 1,
                    paddingVertical: 12,
                    paddingHorizontal: 10,
                    borderRadius: BorderRadius.md,
                    borderWidth: 1.5,
                    borderColor: timing !== 'NOW' ? Colors.primaryBrand : '#E2E8F0',
                    backgroundColor: timing !== 'NOW' ? '#EFF6FF' : '#F8FAFC',
                    alignItems: 'center',
                    gap: 4,
                  },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: timing !== 'NOW' }}
                onPress={() => {
                  setSubmitError(null);
                  if (timing === 'NOW') setTiming('ONCE');
                  setFormErrors([]);
                }}
                activeOpacity={0.85}
              >
                <Clock
                  size={18}
                  color={timing !== 'NOW' ? Colors.primaryDark : Colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13.5,
                    fontWeight: '700',
                    color: timing !== 'NOW' ? Colors.primaryDark : Colors.textPrimary,
                  }}
                >
                  Đặt lịch hẹn tuần tra
                </Text>
                <Text style={{ fontSize: 11, color: Colors.textSecondary, textAlign: 'center' }}>
                  Chọn thời gian chạy
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Khôi phục an toàn nếu lượt gửi trước bị timeout */}
          {pendingAttempt && (
            <View
              style={{
                backgroundColor: '#FEF3C7',
                borderWidth: 1,
                borderColor: '#FCD34D',
                borderRadius: BorderRadius.md,
                padding: 12,
                gap: 8,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#92400E' }}>
                Đang xác minh yêu cầu trước đó để tránh tạo trùng.
              </Text>
              <Text style={{ fontSize: 12, color: '#78350F', lineHeight: 17 }}>
                Bấm kiểm tra lại để đối soát trạng thái mà không tạo trùng Job
                hay Lịch trình.
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#D97706',
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 8,
                  }}
                  onPress={() => void handleSubmitPatrolOrSchedule(pendingAttempt)}
                  disabled={isSubmitting}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#FFFFFF' }}>
                    Kiểm tra lại lượt gửi
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#FFFFFF',
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: '#FCD34D',
                  }}
                  onPress={() => void persistPatrolAttemptState(null)}
                  disabled={isSubmitting}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#92400E' }}>
                    Bỏ bản nháp
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ==================== CHẾ ĐỘ ADMIN vs STAFF ==================== */}
          {!isAdmin ? (
            <>
              {/* STAFF: Chỉ lấy Workflow tuần tra do Admin tạo sẵn, xem tuyến chỉ đọc, chạy ngay hoặc đặt lịch */}
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <Text style={styles.cardTitle}>Tuyến có thể giao ({adminFlows.length})</Text>
                    <Text style={styles.cardHint}>
                      Chọn tuyến Admin đã xuất bản để chạy hoặc đặt lịch.
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.iconMiniBtn}
                    onPress={() => void loadAdminFlowsAndFacility()}
                    disabled={isLoadingFlows}
                    accessibilityLabel="Tải lại workflow tuần tra của Admin"
                  >
                    {isLoadingFlows ? (
                      <ActivityIndicator size="small" color={Colors.primaryDark} />
                    ) : (
                      <RefreshCw size={14} color={Colors.primaryDark} />
                    )}
                  </TouchableOpacity>
                </View>

                {availableMaps.length > 1 && onSelectMap && (
                  <>
                    <Text style={styles.sectionLabel}>BẢN ĐỒ HOẠT ĐỘNG</Text>
                    <View style={styles.wrapRow}>
                      {availableMaps.map((m) => {
                        const active = m.mapId === activeMap?.mapId;
                        return (
                          <TouchableOpacity
                            key={m.mapId}
                            style={[styles.choicePill, active && styles.choicePillSelected]}
                            onPress={() => onSelectMap(m)}
                          >
                            <Text
                              style={[
                                styles.choicePillText,
                                active && styles.choicePillTextSelected,
                              ]}
                            >
                              🗺️ {m.mapName}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}

                {!!catalogError && <Text style={styles.errorBannerText}>{catalogError}</Text>}
                {!!savedRoutesError && <Text style={styles.errorBannerText}>{savedRoutesError}</Text>}
                {!!mapError && <Text style={styles.errorBannerText}>{mapError}</Text>}
                {adminFlows.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Workflow size={28} color={Colors.textMuted} />
                    <Text style={styles.emptyTitle}>
                      {isLoadingFlows ? 'Đang tải tuyến tuần tra…' : (catalogError || savedRoutesError || mapError) ? 'Danh sách tuyến chưa tải đầy đủ' : activeMap ? 'Bản đồ này chưa có tuyến đã xuất bản' : 'Chưa có bản đồ đang hoạt động'}
                    </Text>
                    {onSelectMap && availableMaps.filter((map) =>
                      map.status === 'ACTIVE' && map.mapId !== activeMap?.mapId && (
                        otherMapAdminWorkflows.some((wf) => wf.mapId === map.mapId) ||
                        savedRoutes.some((route) => route.inputs?.map_id === map.mapId)
                      )
                    ).map((map) => (
                      <TouchableOpacity key={map.mapId} style={styles.choicePill}
                        accessibilityRole="button" onPress={() => onSelectMap(map)}>
                        <Text style={styles.choicePillText}>Xem tuyến ở {map.mapName}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : (
                  <View style={styles.flowListStack}>
                    {adminFlows.map((flow) => {
                      const selected = selectedStaffFlow?.flowId === flow.flowId;
                      const expanded = selected && showStaffRouteDetails;
                      const repeat = flow.repeatCountSetting ?? flow.lockedRounds;
                      const Chevron = expanded ? ChevronUp : ChevronDown;

                      return (
                        <View key={flow.flowId} style={[styles.flowCard, selected && styles.flowCardSelected]}>
                          <TouchableOpacity
                            style={styles.rowBetween}
                            accessibilityRole="button"
                            accessibilityLabel={`Chọn tuyến ${flow.flowName}`}
                            accessibilityState={{ selected, expanded }}
                            onPress={() => {
                              setSelectedPresetFlowId(flow.flowId);
                              setShowStaffRouteDetails(!expanded);
                              setShowMapPreviewInCreate(false);
                              setFormErrors([]);
                              setSubmitError(null);
                            }}
                            activeOpacity={0.85}
                          >
                            <View style={[styles.rowCenter, styles.flex]}>
                              <View style={[styles.flowRadioOuter, selected && styles.flowRadioOuterSelected]}>
                                {selected && <View style={styles.flowRadioInner} />}
                              </View>
                              <View style={styles.flex}>
                                <Text style={[styles.flowCardTitle, selected && styles.flowCardTitleSelected]} numberOfLines={2}>
                                  {flow.flowName}
                                </Text>
                                <Text style={styles.cardHint}>
                                  {flow.checkpointCount} điểm dừng ·{' '}
                                  {repeat === 0 ? 'Liên tục' : `${repeat} vòng`}
                                  {selected && !expanded
                                    ? ' · Đã chọn (chạm để xem chi tiết)'
                                    : ''}
                                </Text>
                              </View>
                            </View>
                            <Chevron size={17} color={selected ? Colors.primaryDark : Colors.textSecondary} />
                          </TouchableOpacity>

                          {expanded && (
                            <View style={styles.selectedRouteBox}>
                              <View style={styles.rowBetween}>
                                <Text style={styles.selectedRouteHeader}>Điểm dừng</Text>
                                {activeMap && flow.fixedCheckpoints.length > 0 && (
                                  <TouchableOpacity
                                    style={[styles.quickChipBtn, showMapPreviewInCreate && styles.quickChipBtnActive]}
                                    onPress={() => setShowMapPreviewInCreate((visible) => !visible)}
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: showMapPreviewInCreate }}
                                    activeOpacity={0.8}
                                  >
                                    <MapIcon
                                      size={12}
                                      color={showMapPreviewInCreate ? '#FFFFFF' : Colors.primaryDark}
                                    />
                                    <Text style={[styles.quickChipBtnText, showMapPreviewInCreate && styles.quickChipBtnTextActive]}>
                                      {showMapPreviewInCreate ? 'Ẩn bản đồ' : 'Xem bản đồ'}
                                    </Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                              <Text style={styles.cardHint}>
                                {flow.lockedSpeedMps} m/s{flow.fallDetectionEnabled ? ' · Phát hiện té ngã' : ''}
                              </Text>
                              {(flow.stopLabels || flow.fixedCheckpoints.map(cp => cp.label)).map((label, index) => (
                                <View key={`${flow.flowId}-cp-${index}`} style={styles.selectedStopRow}>
                                  <View style={styles.stopOrderCircle}>
                                    <Text style={styles.stopOrderText}>{index + 1}</Text>
                                  </View>
                                  <Text style={[styles.selectedStopLabel, styles.flex]} numberOfLines={2}>
                                    {label}
                                  </Text>
                                </View>
                              ))}
                              {showMapPreviewInCreate && activeMap && (
                                <View style={styles.inlineMapBox}>
                                  <BackendHospitalMap
                                    map={activeMap}
                                    metadata={mapMetadata}
                                    presentation={mapPresentation}
                                    endpoints={mapEndpoints}
                                    zones={mapZones}
                                    token={token}
                                    selectedEndpointId={effectiveSelectedEndpointId}
                                    onSelectEndpoint={() => {}}
                                    robotPose={renderedRobotPose}
                                    isPoseLive={isPoseLive}
                                    poseEpoch={poseEpoch}
                                    plannedPath={null}
                                    patrolWaypoints={mapPatrolWaypoints}
                                  />
                                </View>
                              )}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>

              <View style={styles.card}>
                <Text style={styles.cardTitle}>Robot thực hiện</Text>
                {dispatchRobots.length === 0 && (
                  <Text style={styles.cardHint}>Bạn chưa được cấp robot tuần tra.</Text>
                )}
                <View style={styles.wrapRow}>
                  {dispatchRobots.map((r) => {
                    const selected = r.robotId === selectedDispatchRobot?.robotId;
                    return (
                      <TouchableOpacity
                        key={r.robotId}
                        style={[styles.choicePill, selected && styles.choicePillSelected]}
                        onPress={() => setSelectedRobotId(r.robotId)}
                      >
                        <Text
                          style={[styles.choicePillText, selected && styles.choicePillTextSelected]}
                        >
                          🤖{' '}
                          {userMessage(
                            r.robotName && r.robotName !== 'string' ? r.robotName : r.robotCode,
                            'Robot'
                          )}{' '}
                          · {formatRobotStatusLabel(r).label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </>
          ) : (
            <>
              {/* ADMIN: Áp dụng nhanh lộ trình có sẵn & Tùy chỉnh mẫu tuần tra 3..11 điểm */}
              {adminFlows.length > 0 && (
                <View style={styles.card}>
                  <Text style={styles.sectionLabel}>ĐIỀN NHANH TỪ LỘ TRÌNH CÓ SẴN</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {adminFlows.map((flow) => {
                      const selected = selectedPresetFlowId === flow.flowId;
                      return (
                        <TouchableOpacity
                          key={flow.flowId}
                          style={[styles.choicePill, selected && styles.choicePillSelected]}
                          onPress={() => handleApplyAdminPresetFlow(flow)}
                        >
                          <Text
                            style={[
                              styles.choicePillText,
                              selected && styles.choicePillTextSelected,
                            ]}
                          >
                            ⚡ {flow.flowName} ({flow.checkpointCount} điểm)
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* Bước 1 (Admin): Bản đồ, Robot & Mức độ ưu tiên (0–10) */}
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>1. Robot & Độ ưu tiên (0–10)</Text>
                  <TouchableOpacity
                    style={styles.iconMiniBtn}
                    onPress={() => void loadAdminFlowsAndFacility()}
                    disabled={isLoadingFlows}
                    accessibilityLabel="Tải lại danh mục tuần tra"
                  >
                    {isLoadingFlows ? (
                      <ActivityIndicator size="small" color={Colors.primaryDark} />
                    ) : (
                      <RefreshCw size={14} color={Colors.primaryDark} />
                    )}
                  </TouchableOpacity>
                </View>

                {availableMaps.length > 1 && onSelectMap && (
                  <>
                    <Text style={styles.sectionLabel}>BẢN ĐỒ HOẠT ĐỘNG</Text>
                    <View style={styles.wrapRow}>
                      {availableMaps.map((m) => {
                        const active = m.mapId === activeMap?.mapId;
                        return (
                          <TouchableOpacity
                            key={m.mapId}
                            style={[styles.choicePill, active && styles.choicePillSelected]}
                            onPress={() => onSelectMap(m)}
                          >
                            <Text
                              style={[
                                styles.choicePillText,
                                active && styles.choicePillTextSelected,
                              ]}
                            >
                              🗺️ {m.mapName}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}

                <Text style={styles.sectionLabel}>ROBOT THỰC HIỆN</Text>
                <View style={styles.wrapRow}>
                  {physicalRobots.map((r) => {
                    const selected = r.robotId === selectedDispatchRobot?.robotId;
                    return (
                      <TouchableOpacity
                        key={r.robotId}
                        style={[styles.choicePill, selected && styles.choicePillSelected]}
                        onPress={() => setSelectedRobotId(r.robotId)}
                      >
                        <Text
                          style={[styles.choicePillText, selected && styles.choicePillTextSelected]}
                        >
                          🤖{' '}
                          {userMessage(
                            r.robotName && r.robotName !== 'string' ? r.robotName : r.robotCode,
                            'Robot'
                          )}{' '}
                          · {formatRobotStatusLabel(r).label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.sectionLabel}>MỨC ƯU TIÊN TUYẾN (PRIORITY 0–10)</Text>
                <View style={styles.wrapRow}>
                  {PATROL_PRIORITY_PRESETS.map((opt) => {
                    const active = patrolPriority === opt.value;
                    return (
                      <TouchableOpacity
                        key={opt.value}
                        style={[styles.choicePill, active && styles.choicePillSelected]}
                        onPress={() => setPatrolPriority(opt.value)}
                      >
                        <Text style={[styles.choicePillText, active && styles.choicePillTextSelected]}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Bước 2 (Admin): Cấu hình tuyến tuần tra (inputs: map_id, checkpoints, patrol_repeat_count, max_speed_mps) */}
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <Text style={styles.cardTitle}>
                      2. Cấu hình tuyến ({checkpointCount} điểm ghé)
                    </Text>
                    <Text style={styles.cardHint}>
                      Mỗi điểm gửi endpoint_id hoặc endpoint_group_id theo mẫu tuần tra
                    </Text>
                  </View>
                  <View style={styles.rowCenter}>
                    <TouchableOpacity
                      style={styles.quickChipBtn}
                      onPress={handleAutoFillCheckpoints}
                      activeOpacity={0.8}
                    >
                      <SlidersHorizontal size={13} color={Colors.primaryDark} />
                      <Text style={styles.quickChipBtnText}>Điền nhanh</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.quickChipBtn,
                        showMapPreviewInCreate && styles.quickChipBtnActive,
                      ]}
                      onPress={() => setShowMapPreviewInCreate((v) => !v)}
                      activeOpacity={0.8}
                    >
                      <MapIcon
                        size={13}
                        color={showMapPreviewInCreate ? '#FFFFFF' : Colors.primaryDark}
                      />
                      <Text
                        style={[
                          styles.quickChipBtnText,
                          showMapPreviewInCreate && styles.quickChipBtnTextActive,
                        ]}
                      >
                        {showMapPreviewInCreate ? 'Ẩn map' : 'Bản đồ'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <Text style={styles.sectionLabel}>SỐ ĐIỂM MẪU KHẢ DỤNG</Text>
                <View style={styles.wrapRow}>
                  {availableCheckpointCounts.map((cnt) => {
                    const selected = cnt === checkpointCount;
                    return (
                      <TouchableOpacity
                        key={cnt}
                        style={[styles.choicePill, selected && styles.choicePillSelected]}
                        onPress={() => handleChangeCheckpointCount(cnt)}
                      >
                        <Text
                          style={[styles.choicePillText, selected && styles.choicePillTextSelected]}
                        >
                          Mẫu {cnt} điểm
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {showMapPreviewInCreate && activeMap && (
                  <View style={styles.inlineMapBox}>
                    <BackendHospitalMap
                      map={activeMap}
                      metadata={mapMetadata}
                      presentation={mapPresentation}
                      endpoints={mapEndpoints}
                      zones={mapZones}
                      token={token}
                      selectedEndpointId={effectiveSelectedEndpointId}
                      onSelectEndpoint={handleMapSelectEndpoint}
                      robotPose={renderedRobotPose}
                      isPoseLive={isPoseLive}
                      poseEpoch={poseEpoch}
                      plannedPath={null}
                      patrolWaypoints={mapPatrolWaypoints}
                    />
                    <Text style={styles.mapInlineTip}>
                      Chạm trực tiếp vào điểm trên bản đồ để gán vào ô trống tiếp theo
                    </Text>
                  </View>
                )}

                <View style={styles.selectedRouteBox}>
                  {checkpoints.map((cp, idx) => {
                    const isSelected = Boolean(cp.endpointId || cp.endpointGroupId);
                    const isGroupMode = cp.targetType === 'group';
                    return (
                      <View key={cp.key} style={styles.selectedStopRow}>
                        <View style={styles.stopOrderCircle}>
                          <Text style={styles.stopOrderText}>{idx + 1}</Text>
                        </View>

                        <View style={{ flex: 1, gap: 5 }}>
                          {eligibleRoomGroups.length > 0 && (
                            <View style={{ flexDirection: 'row', gap: 6 }}>
                              <TouchableOpacity
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 999,
                                  backgroundColor: !isGroupMode ? Colors.primaryLight : '#F1F5F9',
                                }}
                                onPress={() =>
                                  setCheckpoints((prev) =>
                                    prev.map((item) =>
                                      item.key === cp.key
                                        ? { ...item, targetType: 'endpoint', endpointGroupId: '' }
                                        : item
                                    )
                                  )
                                }
                              >
                                <Text
                                  style={{
                                    fontSize: 11,
                                    fontWeight: '700',
                                    color: !isGroupMode ? Colors.primaryDark : Colors.textSecondary,
                                  }}
                                >
                                  Điểm đơn (endpoint_id)
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 999,
                                  backgroundColor: isGroupMode ? Colors.primaryLight : '#F1F5F9',
                                }}
                                onPress={() =>
                                  setCheckpoints((prev) =>
                                    prev.map((item) =>
                                      item.key === cp.key
                                        ? { ...item, targetType: 'group', endpointId: '' }
                                        : item
                                    )
                                  )
                                }
                              >
                                <Text
                                  style={{
                                    fontSize: 11,
                                    fontWeight: '700',
                                    color: isGroupMode ? Colors.primaryDark : Colors.textSecondary,
                                  }}
                                >
                                  Nhóm phòng (endpoint_group_id)
                                </Text>
                              </TouchableOpacity>
                            </View>
                          )}

                          <TouchableOpacity
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              paddingVertical: 4,
                            }}
                            onPress={() => setPickerCheckpointKey(cp.key)}
                            activeOpacity={0.75}
                          >
                            <MapPin
                              size={14}
                              color={isSelected ? Colors.primaryDark : Colors.textMuted}
                            />
                            <Text
                              style={[
                                styles.selectedStopLabel,
                                { flex: 1 },
                                !isSelected && { color: Colors.textMuted, fontWeight: '500' },
                              ]}
                              numberOfLines={1}
                            >
                              {resolveCheckpointDisplayLabel(cp)}
                            </Text>
                            <ChevronRight size={15} color={Colors.textMuted} />
                          </TouchableOpacity>
                        </View>

                        <View style={styles.reorderGroup}>
                          <TouchableOpacity
                            style={[styles.iconMiniBtn, idx === 0 && styles.iconMiniBtnDisabled]}
                            disabled={idx === 0}
                            onPress={() => handleMoveCheckpoint(idx, -1)}
                          >
                            <ChevronUp size={14} color={Colors.textSecondary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.iconMiniBtn,
                              idx === checkpoints.length - 1 && styles.iconMiniBtnDisabled,
                            ]}
                            disabled={idx === checkpoints.length - 1}
                            onPress={() => handleMoveCheckpoint(idx, 1)}
                          >
                            <ChevronDown size={14} color={Colors.textSecondary} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>

                <Text style={styles.sectionLabel}>
                  SỐ VÒNG LẶP (PATROL_REPEAT_COUNT = 0 CHẠY LIÊN TỤC)
                </Text>
                <View style={styles.wrapRow}>
                  {[
                    { label: '1 vòng', value: 1 },
                    { label: '2 vòng', value: 2 },
                    { label: '3 vòng', value: 3 },
                    { label: '5 vòng', value: 5 },
                    { label: '♾️ Liên tục (0)', value: 0 },
                  ].map((opt) => {
                    const active = repeatCount === opt.value;
                    return (
                      <TouchableOpacity
                        key={opt.value}
                        style={[styles.choicePill, active && styles.choicePillSelected]}
                        onPress={() => setRepeatCount(opt.value)}
                      >
                        <Text
                          style={[styles.choicePillText, active && styles.choicePillTextSelected]}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.sectionLabel}>TỐC ĐỘ TỐI ĐA (MAX_SPEED_MPS)</Text>
                <View style={styles.wrapRow}>
                  {[
                    { label: '0.20 m/s · Êm', value: 0.2 },
                    { label: '0.25 m/s · Chuẩn', value: 0.25 },
                    { label: '0.35 m/s · Nhanh', value: 0.35 },
                  ].map((opt) => {
                    const active = Math.abs(maxSpeedMps - opt.value) < 0.005;
                    return (
                      <TouchableOpacity
                        key={opt.value}
                        style={[styles.choicePill, active && styles.choicePillSelected]}
                        onPress={() => setMaxSpeedMps(opt.value)}
                      >
                        <Text
                          style={[styles.choicePillText, active && styles.choicePillTextSelected]}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </>
          )}

          {/* Bước 3: Thời gian lịch hẹn (chỉ hiển thị khi chọn Đặt lịch hẹn tuần tra) */}
          {timing !== 'NOW' ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Lịch chạy</Text>
              <Text style={styles.cardHint}>
                Giờ Việt Nam (UTC+7)
              </Text>

              <View style={styles.wrapRow}>
                {(
                  [
                    { id: 'ONCE', label: 'Một lần' },
                    { id: 'INTERVAL', label: 'Định kỳ' },
                    { id: 'CRON', label: 'Hằng ngày' },
                  ] as const
                ).map((m) => {
                  const active = timing === m.id;
                  return (
                    <TouchableOpacity
                      key={m.id}
                      style={[styles.choicePill, active && styles.choicePillSelected]}
                      onPress={() => {
                        setTiming(m.id);
                        setFormErrors([]);
                      }}
                    >
                      <Text
                        style={[styles.choicePillText, active && styles.choicePillTextSelected]}
                      >
                        {m.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {timing === 'ONCE' && (
                <>
                  <Text style={styles.sectionLabel}>Bắt đầu sau</Text>
                  <View style={styles.wrapRow}>
                    {ONCE_OFFSET_PRESETS_MIN.map((p) => (
                      <TouchableOpacity
                        key={p.minutes}
                        style={styles.quickChipBtn}
                        onPress={() => applyOnceOffsetMinutes(p.minutes)}
                      >
                        <Text style={styles.quickChipBtnText}>{p.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              {timing === 'INTERVAL' && (
                <>
                  <Text style={styles.sectionLabel}>Lặp lại sau</Text>
                  <View style={styles.wrapRow}>
                    {INTERVAL_PRESETS_SEC.map((p) => {
                      const mins = String(p.seconds / 60);
                      const active = intervalMinutesText.trim() === mins;
                      return (
                        <TouchableOpacity
                          key={p.seconds}
                          style={[styles.choicePill, active && styles.choicePillSelected]}
                          onPress={() => setIntervalMinutesText(mins)}
                        >
                          <Text
                            style={[
                              styles.choicePillText,
                              active && styles.choicePillTextSelected,
                            ]}
                          >
                            Mỗi {p.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <Text style={styles.sectionLabel}>Khoảng cách giữa các lượt (phút)</Text>
                  <TextInput
                    style={styles.noteInput}
                    accessibilityLabel="Khoảng cách giữa các lượt, tính bằng phút"
                    value={intervalMinutesText}
                    onChangeText={setIntervalMinutesText}
                    keyboardType="number-pad"
                    placeholder="60"
                    placeholderTextColor={Colors.textMuted}
                  />
                </>
              )}

              {timing === 'CRON' && (
                <>
                  <Text style={styles.sectionLabel}>Giờ thường dùng</Text>
                  <View style={styles.wrapRow}>
                    {DAILY_CRON_PRESETS.map((p) => {
                      const time = p.time;
                      const active = isAdmin ? cronExpression.trim() === p.cron : dailyTime === time;
                      return (
                        <TouchableOpacity
                          key={p.id}
                          style={[styles.choicePill, active && styles.choicePillSelected]}
                          onPress={() => isAdmin ? setCronExpression(p.cron) : setDailyTime(time)}
                        >
                          <Text
                            style={[
                              styles.choicePillText,
                              active && styles.choicePillTextSelected,
                            ]}
                          >
                            {p.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <Text style={styles.sectionLabel}>{isAdmin ? 'Biểu thức Cron' : 'Giờ chạy mỗi ngày (HH:mm)'}</Text>
                  <TextInput
                    style={styles.noteInput}
                    value={isAdmin ? cronExpression : dailyTime}
                    onChangeText={isAdmin ? setCronExpression : setDailyTime}
                    accessibilityLabel={isAdmin ? 'Biểu thức Cron' : 'Giờ chạy hằng ngày'}
                    autoCapitalize="none"
                    placeholder={isAdmin ? '0 0 7 * * *' : '07:30'}
                    placeholderTextColor={Colors.textMuted}
                  />
                </>
              )}

              <View style={styles.dateFields}>
                <View style={styles.dateField}>
                  <Text style={styles.sectionLabel}>{timing === 'ONCE' ? 'Ngày chạy' : 'Ngày bắt đầu'}</Text>
                  <TextInput
                    style={styles.noteInput}
                    value={startDate}
                    onChangeText={setStartDate}
                    accessibilityLabel="Ngày bắt đầu, ngày tháng năm"
                    placeholder="DD/MM/YYYY"
                    maxLength={10}
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
                <View style={styles.timeField}>
                  <Text style={styles.sectionLabel}>{timing === 'ONCE' ? 'Giờ chạy' : 'Có hiệu lực từ giờ'}</Text>
                  <TextInput
                    style={styles.noteInput}
                    value={startTime}
                    onChangeText={setStartTime}
                    accessibilityLabel="Giờ bắt đầu theo giờ Việt Nam"
                    placeholder="HH:mm"
                    maxLength={5}
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
              </View>

              <Text style={styles.sectionLabel}>Tên lịch (tùy chọn)</Text>
              <TextInput
                style={styles.noteInput}
                value={scheduleName}
                onChangeText={setScheduleName}
                placeholder={
                  !isAdmin && selectedStaffFlow
                    ? selectedStaffFlow.flowName
                    : `Tuần tra ${checkpointCount} điểm · ${activeMap?.mapName || 'Bệnh viện'}`
                }
                placeholderTextColor={Colors.textMuted}
              />
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>TÊN LƯỢT TUẦN TRA (TÙY CHỌN)</Text>
              <TextInput
                style={styles.noteInput}
                value={scheduleName}
                onChangeText={setScheduleName}
                placeholder={
                  !isAdmin && selectedStaffFlow
                    ? selectedStaffFlow.flowName
                    : `Tuần tra ${checkpointCount} điểm · ${activeMap?.mapName || 'Bệnh viện'}`
                }
                placeholderTextColor={Colors.textMuted}
              />
              <View style={styles.permissionNoticeStrip}>
                <ShieldCheck size={15} color="#0369A1" />
                <Text style={styles.permissionNoticeText}>
                  {!isAdmin ? 'Robot sẽ chạy khi đủ điều kiện trong vòng 5 phút.' : immediateReadiness.ready
                    ? 'Robot đã sẵn sàng chạy tuyến.'
                    : 'Robot cần sẵn sàng trên bản đồ đã chọn để chạy ngay.'}
                </Text>
              </View>
            </View>
          )}

          {formErrors.length > 0 && (
            <View style={styles.errorBanner}>
              {formErrors.map((err, i) => (
                <Text key={i} style={styles.errorBannerText}>
                  • {err}
                </Text>
              ))}
            </View>
          )}

          {!!submitError && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}>{submitError}</Text>
            </View>
          )}

          <TouchableOpacity
            style={[
              styles.primaryDispatchBtn,
              (isSubmitting || !!pendingAttempt || (!isAdmin && (!selectedStaffFlow || !selectedDispatchRobot))) &&
                styles.primaryDispatchBtnDisabled,
            ]}
            disabled={isSubmitting || !!pendingAttempt || (!isAdmin && (!selectedStaffFlow || !selectedDispatchRobot))}
            onPress={() => void handleSubmitPatrolOrSchedule(null)}
            accessibilityRole="button"
            activeOpacity={0.88}
          >
            {isSubmitting ? (
              <>
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text style={styles.primaryDispatchBtnText}>
                  {submitProgressText || 'Đang xử lý yêu cầu tuần tra...'}
                </Text>
              </>
            ) : (
              <>
                {timing === 'NOW' ? (
                  <Navigation size={17} color="#FFFFFF" />
                ) : (
                  <Clock size={17} color="#FFFFFF" />
                )}
                <Text style={styles.primaryDispatchBtnText}>
                  {!isAdmin && !selectedStaffFlow
                    ? (adminFlows.length ? 'Chọn tuyến tuần tra' : 'Chưa có tuyến đã xuất bản')
                    : !isAdmin && !selectedDispatchRobot
                    ? 'Chưa có robot được cấp quyền'
                    : timing === 'NOW'
                    ? 'Chạy tuần tra'
                    : 'Đặt lịch tuần tra'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : subView === 'schedules' ? (
        /* ==================== MÀN QUẢN LÝ LỊCH HẸN TUẦN TRA ==================== */
        <View style={styles.sectionStack}>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>Lịch hẹn tuần tra ({activeSchedules.length})</Text>
                <Text style={styles.cardHint}>
                  Giờ Việt Nam (UTC+7)
                </Text>
              </View>
              <View style={styles.rowCenter}>
                <TouchableOpacity
                  style={styles.iconMiniBtn}
                  onPress={() => void loadAdminFlowsAndFacility()}
                  disabled={isLoadingFlows}
                >
                  {isLoadingFlows ? (
                    <ActivityIndicator size="small" color={Colors.primaryDark} />
                  ) : (
                    <RefreshCw size={14} color={Colors.primaryDark} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.inlineAddBtn}
                  onPress={() => {
                    if (timing === 'NOW') setTiming('ONCE');
                    setSubView('create');
                  }}
                >
                  <Plus size={14} color="#FFFFFF" />
                  <Text style={styles.inlineAddBtnText}>Đặt lịch mới</Text>
                </TouchableOpacity>
              </View>
            </View>

            {scheduleListError || catalogError ? (
              <Text style={styles.errorBannerText}>{scheduleListError || catalogError}</Text>
            ) : null}
            {activeSchedules.length === 0 && (isLoadingFlows || scheduleListError || catalogError) ? (
              isLoadingFlows ? <ActivityIndicator color={Colors.primaryDark} /> : null
            ) : activeSchedules.length === 0 ? (
              <View style={styles.emptyBox}>
                <Calendar size={28} color={Colors.textMuted} />
                <Text style={styles.emptyTitle}>Chưa có lịch hẹn tuần tra nào</Text>
                <Text style={styles.emptyDesc}>
                  Nhân viên có thể đặt lịch tuần tra 1 lần, lặp định kỳ hoặc hằng ngày để robot tự
                  chạy đúng giờ.
                </Text>
                <TouchableOpacity
                  style={styles.emptyActionBtn}
                  onPress={() => {
                    setTiming('ONCE');
                    setSubView('create');
                  }}
                >
                  <Clock size={15} color="#FFFFFF" />
                  <Text style={styles.emptyActionBtnText}>Đặt lịch hẹn tuần tra ngay</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.missionListStack}>
                {activeSchedules.map((sch) => {
                  const isActive = sch.status === 'ACTIVE';
                  const isBusy = busyScheduleId === sch.scheduleId;
                  const inputs = sch.inputTemplateJson || {};
                  const workflow = workflowDetailsById[sch.workflowId]?.workflow;
                  const route = workflow?.inputUiJson?.patrol_definition;
                  const defaults = workflow?.defaultInputsJson;
                  const mapId = inputs.map_id ?? route?.mapId ?? defaults?.map_id;
                  const rounds = inputs.patrol_repeat_count ?? defaults?.patrol_repeat_count ?? route?.repeatCount;
                  const mapMeta =
                    (allServerMaps.length > 0 ? allServerMaps : availableMaps).find(
                      (m) => m.mapId === mapId
                    )?.mapName || 'Bản đồ đã lưu';
                  const scheduleRobot = physicalRobots.find((r) => r.robotId === sch.robotId);
                  const robotDisplayName = userMessage(
                    scheduleRobot?.robotName || scheduleRobot?.robotCode,
                    sch.robotId ? 'Robot đã gán' : 'Phân công khi đến giờ'
                  );
                  const stops = inputs.checkpoints ?? route?.checkpoints ?? defaults?.checkpoints;
                  const cpLen = Array.isArray(stops) ? stops.length : null;

                  return (
                    <View key={sch.scheduleId} style={styles.flowCard}>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex}>
                          <Text style={styles.flowCardTitle} numberOfLines={2}>
                            {sch.scheduleName}
                          </Text>
                          <Text style={styles.flowCodeLine}>
                            {formatScheduleRecurrenceVi(sch)} · {mapMeta} · {robotDisplayName}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.statusBadge,
                            {
                              backgroundColor: isActive ? '#DCFCE7' : '#FEF3C7',
                              borderColor: isActive ? '#86EFAC' : '#FCD34D',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusBadgeText,
                              { color: isActive ? '#166534' : '#92400E' },
                            ]}
                          >
                            {isActive ? 'Đang bật' : 'Tạm dừng'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.flowLockedSpecsRow}>
                        <View style={styles.lockedSpecPill}>
                          <Text style={styles.lockedSpecText}>
                            {isActive && sch.nextRunAt ? 'Kế tiếp · ' + formatDateTimeVi(sch.nextRunAt) : 'Bắt đầu · ' + formatDateTimeVi(sch.startsAt)}
                          </Text>
                        </View>
                        {cpLen !== null && (
                          <View style={styles.lockedSpecPill}>
                            <Text style={styles.lockedSpecText}>{cpLen} điểm</Text>
                          </View>
                        )}
                        {rounds != null && (
                          <View style={styles.lockedSpecPill}>
                            <Text style={styles.lockedSpecText}>
                              {rounds === 0 ? 'Liên tục' : rounds + ' vòng'}
                            </Text>
                          </View>
                        )}
                        {sch.priority != null && (
                          <View style={styles.lockedSpecPill}>
                            <Text style={styles.lockedSpecText}>Ưu tiên {sch.priority}</Text>
                          </View>
                        )}
                      </View>

                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                        <TouchableOpacity
                          style={[
                            isActive ? styles.pauseMissionBtn : styles.resumeMissionBtn,
                            { paddingVertical: 8 },
                          ]}
                          disabled={isBusy}
                          onPress={() => void handleToggleSchedule(sch)}
                        >
                          {isBusy ? (
                            <ActivityIndicator
                              size="small"
                              color={isActive ? '#B45309' : '#FFFFFF'}
                            />
                          ) : isActive ? (
                            <>
                              <Pause size={14} color="#B45309" />
                              <Text style={styles.pauseMissionBtnText}>Tạm ngừng lịch</Text>
                            </>
                          ) : (
                            <>
                              <Play size={14} color="#FFFFFF" />
                              <Text style={styles.resumeMissionBtnText}>Kích hoạt lịch</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      ) : (
        /* ==================== MÀN THEO DÕI TIẾN ĐỘ & BẢN ĐỒ VỊ TRÍ LIVE ==================== */
        <View style={styles.sectionStack}>
          {/* CARD 1: BẢN ĐỒ TRỰC TIẾP VỊ TRÍ ROBOT & TUYẾN TUẦN TRA */}
          <View style={styles.liveMapCard}>
            <View style={styles.liveMapHeader}>
              <View style={[styles.rowCenter, { flex: 1, minWidth: 0 }]}>
                <View
                  style={[
                    styles.livePulseDot,
                    { backgroundColor: isPoseLive || isSseConnected ? '#10B981' : '#94A3B8' },
                  ]}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.liveMapTitle} numberOfLines={1}>
                    Vị trí Robot trên bản đồ
                  </Text>
                  <Text style={styles.liveMapSub} numberOfLines={1}>
                    {renderedRobotPose
                      ? `(${renderedRobotPose.xM.toFixed(2)}m, ${renderedRobotPose.yM.toFixed(
                          2
                        )}m) · ${isPoseLive ? 'Định vị trực tiếp' : 'Ghi nhận gần nhất'}`
                      : 'Đang đồng bộ vị trí từ máy chủ...'}
                  </Text>
                </View>
              </View>

              <View style={[styles.rowCenter, { flexShrink: 0 }]}>
                <TouchableOpacity
                  style={styles.mapToolBtn}
                  onPress={() => void loadPatrolData(false)}
                  accessibilityLabel="Làm mới trạng thái tuần tra"
                >
                  {isRefreshingPatrol ? (
                    <ActivityIndicator size="small" color="#E0F2FE" />
                  ) : (
                    <RefreshCw size={15} color="#E0F2FE" />
                  )}
                </TouchableOpacity>
                {onOpenFullMap && (
                  <TouchableOpacity
                    style={styles.openFullMapBtn}
                    onPress={onOpenFullMap}
                    activeOpacity={0.85}
                  >
                    <ExternalLink size={13} color="#FFFFFF" />
                    <Text style={styles.openFullMapText}>Bản đồ lớn</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {activeMap ? (
              <View style={styles.mapCanvasWrap}>
                <BackendHospitalMap
                  map={activeMap}
                  metadata={mapMetadata}
                  presentation={mapPresentation}
                  endpoints={mapEndpoints}
                  zones={mapZones}
                  token={token}
                  selectedEndpointId={effectiveSelectedEndpointId}
                  onSelectEndpoint={handleMapSelectEndpoint}
                  robotPose={renderedRobotPose}
                  isPoseLive={isPoseLive}
                  poseEpoch={poseEpoch}
                  plannedPath={mapPlannedPath}
                  patrolWaypoints={mapPatrolWaypoints}
                />
              </View>
            ) : (
              <View style={styles.mapLoadingBox}>
                <ActivityIndicator size="small" color={Colors.primaryBrand} />
                <Text style={styles.emptySmallText}>Đang tải mặt bằng bệnh viện...</Text>
              </View>
            )}
          </View>

          {/* CARD 3: DANH SÁCH LỊCH SỬ & CÁC LƯỢT TUẦN TRA */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Lượt tuần tra</Text>
              <TouchableOpacity
                style={styles.inlineAddBtn}
                onPress={() => setSubView('create')}
                activeOpacity={0.85}
              >
                <Plus size={14} color="#FFFFFF" />
                <Text style={styles.inlineAddBtnText}>Giao / Đặt lịch</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.filterPillsRow}>
              {[
                { id: 'all' as const, label: `Tất cả (${patrolMissions.length})` },
                { id: 'active' as const, label: `Đang làm & Chờ (${activeCount})` },
                { id: 'done' as const, label: `Đã kết thúc (${endedMissions.length})` },
              ].map((tab) => {
                const active = filterTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.filterPill, active && styles.filterPillActive]}
                    onPress={() => setFilterTab(tab.id)}
                  >
                    <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {filteredMissions.length === 0 ? (
              <View style={styles.emptyBox}>
                <Compass size={28} color={Colors.textMuted} />
                <Text style={styles.emptyTitle}>
                  {patrolMissions.length ? 'Không có lượt nào trong bộ lọc này' : 'Chưa có lượt tuần tra'}
                </Text>
                <TouchableOpacity
                  style={styles.emptyActionBtn}
                  onPress={() => setSubView('create')}
                  activeOpacity={0.85}
                >
                  <Workflow size={15} color="#FFFFFF" />
                  <Text style={styles.emptyActionBtnText}>Mở Giao & Đặt lịch tuần tra</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.missionListStack}>
                {filteredMissions.map((item) => {
                  const isCurrent = effectiveSelectedMissionId === item.missionId;
                  const Chevron = isCurrent ? ChevronUp : ChevronDown;
                  return (
                    <View key={item.missionId} style={styles.flowListStack}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected: isCurrent, expanded: isCurrent }}
                        style={[
                          styles.missionSummaryRow,
                          isCurrent && styles.missionSummaryRowSelected,
                        ]}
                        onPress={() => {
                          if (isCurrent) {
                            manuallyCollapsedIdRef.current = item.missionId;
                            setSelectedMissionId(null);
                          } else {
                            manuallyCollapsedIdRef.current = null;
                            setSelectedMissionId(item.missionId);
                          }
                          setFocusedEndpointId(null);
                        }}
                        activeOpacity={0.82}
                      >
                        <View style={styles.flex}>
                          <View style={styles.rowBetween}>
                            <View
                              style={[
                                styles.statusBadge,
                                {
                                  backgroundColor: item.statusBg,
                                  borderColor: item.statusBorder,
                                },
                              ]}
                            >
                              {item.overallStatus === 'COMPLETED' ? (
                                <CheckCircle2 size={12} color={item.statusColor} />
                              ) : item.overallStatus === 'RUNNING' ? (
                                <Radio size={12} color={item.statusColor} />
                              ) : item.overallStatus === 'PAUSED' ? (
                                <PauseCircle size={12} color={item.statusColor} />
                              ) : item.overallStatus === 'ATTENTION' ? (
                                <AlertTriangle size={12} color={item.statusColor} />
                              ) : (
                                <Clock size={12} color={item.statusColor} />
                              )}
                              <Text style={[styles.statusBadgeText, { color: item.statusColor }]}>
                                {item.statusLabel}
                              </Text>
                            </View>
                            <View style={styles.rowCenter}>
                              <Text
                                style={[
                                  styles.metaSmallPill,
                                  {
                                    backgroundColor:
                                      item.overallStatus === 'COMPLETED' ? '#D1FAE5' : '#EFF6FF',
                                    color:
                                      item.overallStatus === 'COMPLETED' ? '#047857' : '#0369A1',
                                    fontWeight: '700',
                                    overflow: 'hidden',
                                  },
                                ]}
                              >
                                {item.completedStops}/{item.totalStops} điểm
                              </Text>
                              <Text style={styles.missionTimeText}>
                                {formatShortTime(item.createdAt)}
                              </Text>
                              <Chevron size={16} color={Colors.textSecondary} />
                            </View>
                          </View>

                          <Text style={styles.missionRowTitle} numberOfLines={1}>
                            {userMessage(item.title, 'Nhiệm vụ tuần tra')}
                          </Text>
                          <Text style={styles.missionRowSub} numberOfLines={1}>
                            {userMessage(item.statusDetail, 'Cần kiểm tra trạng thái nhiệm vụ.')}
                          </Text>
                        </View>
                      </TouchableOpacity>
                      {isCurrent && missionDetails}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      )}

      {/* BẢNG TRƯỢT CHỌN CHECKPOINT (ENDPOINT_ID HOẶC ENDPOINT_GROUP_ID) */}
      <SwipeableOverlaySheet
        visible={Boolean(pickerCheckpoint)}
        onClose={() => setPickerCheckpointKey(null)}
        variant="bottom"
        backdropColor="rgba(15, 23, 42, 0.55)"
        showHandle
        handleColor="#CBD5E1"
        sheetStyle={{
          backgroundColor: '#FFFFFF',
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          paddingHorizontal: 16,
          paddingBottom: 28,
        }}
      >
        {({ onScroll: onPickerScroll, headerPanHandlers, requestDismiss }) => (
          <>
            <View {...headerPanHandlers} style={[styles.rowBetween, { paddingVertical: 10 }]}>
              <Text style={styles.cardTitle}>
                {pickerCheckpoint?.targetType === 'group'
                  ? 'Chọn nhóm phòng (endpoint_group_id)'
                  : 'Chọn điểm tuần tra (endpoint_id)'}
              </Text>
              <TouchableOpacity onPress={requestDismiss}>
                <X size={20} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ maxHeight: 380 }}
              bounces={false}
              onScroll={onPickerScroll}
              scrollEventThrottle={16}
            >
              {pickerCheckpoint?.targetType === 'group' ? (
                eligibleRoomGroups.length === 0 ? (
                  <Text style={styles.emptyDesc}>
                    Bản đồ này chưa có nhóm điểm phòng hợp lệ (Điểm chính + Điểm dự phòng).
                  </Text>
                ) : (
                  eligibleRoomGroups.map((item) => {
                    const active =
                      pickerCheckpoint.endpointGroupId === item.group.endpointGroupId;
                    return (
                      <TouchableOpacity
                        key={item.group.endpointGroupId}
                        style={[
                          styles.selectedStopRow,
                          { marginBottom: 8 },
                          active && { borderColor: Colors.primaryBrand, backgroundColor: '#EFF6FF' },
                        ]}
                        onPress={() => {
                          setCheckpoints((prev) =>
                            prev.map((cp) =>
                              cp.key === pickerCheckpoint.key
                                ? {
                                    ...cp,
                                    targetType: 'group',
                                    endpointGroupId: item.group.endpointGroupId,
                                    endpointId: '',
                                  }
                                : cp
                            )
                          );
                          setFormErrors([]);
                          setPickerCheckpointKey(null);
                        }}
                      >
                        <View style={styles.flex}>
                          <Text style={styles.selectedStopLabel}>{item.label}</Text>
                          <Text style={styles.selectedStopMeta}>
                            Tự chuyển điểm dự phòng khi cửa đóng · Bán kính{' '}
                            {item.group.fallbackRadiusM}m
                          </Text>
                        </View>
                        {active && <Check size={18} color={Colors.primaryDark} />}
                      </TouchableOpacity>
                    );
                  })
                )
              ) : eligibleEndpoints.length === 0 ? (
                <Text style={styles.emptyDesc}>Chưa có điểm đến khả dụng trên bản đồ này.</Text>
              ) : (
                eligibleEndpoints.map((ep) => {
                  const active = pickerCheckpoint?.endpointId === ep.endpointId;
                  const room = ep.roomId ? rooms.find((r) => r.roomId === ep.roomId) : undefined;
                  return (
                    <TouchableOpacity
                      key={ep.endpointId}
                      style={[
                        styles.selectedStopRow,
                        { marginBottom: 8 },
                        active && { borderColor: Colors.primaryBrand, backgroundColor: '#EFF6FF' },
                      ]}
                      onPress={() => {
                        if (!pickerCheckpoint) return;
                        setCheckpoints((prev) =>
                          prev.map((cp) =>
                            cp.key === pickerCheckpoint.key
                              ? {
                                  ...cp,
                                  targetType: 'endpoint',
                                  endpointId: ep.endpointId,
                                  endpointGroupId: '',
                                }
                              : cp
                          )
                        );
                        setFormErrors([]);
                        setPickerCheckpointKey(null);
                      }}
                    >
                      <View style={styles.flex}>
                        <Text style={styles.selectedStopLabel}>
                          {room ? room.roomName : ep.endpointName || ep.endpointCode}
                        </Text>
                        <Text style={styles.selectedStopMeta}>
                          Mã: {ep.endpointCode} · Tọa độ ({Number(ep.xM).toFixed(1)}m,{' '}
                          {Number(ep.yM).toFixed(1)}m)
                        </Text>
                      </View>
                      {active && <Check size={18} color={Colors.primaryDark} />}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </>
        )}
      </SwipeableOverlaySheet>

      {/* HỘP THOẠI NHẬP LÝ DO {"reason":"..."} CHO POST /jobs/{id}/suspend HOẶC /resume */}
      <SwipeableOverlaySheet
        visible={Boolean(reasonDialog)}
        onClose={() => setReasonDialog(null)}
        dismissEnabled={!busyControlMissionId}
        variant="center"
        keyboardAvoiding
        backdropColor="rgba(15, 23, 42, 0.55)"
        sheetStyle={{
          backgroundColor: '#FFFFFF',
          borderRadius: 20,
          padding: 18,
          gap: 12,
        }}
      >
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>
            {reasonDialog?.action === 'pause'
              ? 'Tạm dừng lượt tuần tra'
              : 'Tiếp tục lượt tuần tra'}
          </Text>
          <TouchableOpacity
            onPress={() => setReasonDialog(null)}
            disabled={Boolean(busyControlMissionId)}
          >
            <X size={20} color={Colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <Text style={styles.cardHint}>
          {reasonDialog?.action === 'pause'
            ? 'Gửi POST /jobs/{id}/suspend kèm lý do. Tiến độ vòng và điểm ghé hiện tại được giữ nguyên.'
            : 'Gửi POST /jobs/{id}/resume kèm lý do. BE tiếp tục ngay khi các lý do giữ job đã giải quyết và phiên điều hướng sẵn sàng.'}
        </Text>

        <View style={styles.wrapRow}>
          {(reasonDialog?.action === 'pause'
            ? [
                'Nhường đường cáng cấp cứu',
                'Kiểm tra khu vực hành lang',
                'Tạm dừng theo yêu cầu ca trực',
              ]
            : [
                'Hành lang đã thông thoáng, tiếp tục tuần tra',
                'Đã kiểm tra xong khu vực',
              ]
          ).map((preset) => (
            <TouchableOpacity
              key={preset}
              style={styles.quickChipBtn}
              onPress={() => setControlReason(preset)}
            >
              <Text style={styles.quickChipBtnText}>{preset}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <TextInput
          style={styles.noteInput}
          value={controlReason}
          onChangeText={setControlReason}
          placeholder='Nhập lý do ({"reason": "..."})...'
          placeholderTextColor={Colors.textMuted}
          maxLength={250}
        />

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity
            style={[styles.dismissMissionBtn, { paddingVertical: 11 }]}
            onPress={() => setReasonDialog(null)}
            disabled={Boolean(busyControlMissionId)}
          >
            <Text style={styles.dismissMissionBtnText}>Đóng</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              reasonDialog?.action === 'pause' ? styles.pauseMissionBtn : styles.resumeMissionBtn,
              { paddingVertical: 11 },
            ]}
            onPress={() => void executeConfirmPauseOrResume()}
            disabled={Boolean(busyControlMissionId)}
          >
            {busyControlMissionId ? (
              <ActivityIndicator
                size="small"
                color={reasonDialog?.action === 'pause' ? '#B45309' : '#FFFFFF'}
              />
            ) : (
              <Text
                style={
                  reasonDialog?.action === 'pause'
                    ? styles.pauseMissionBtnText
                    : styles.resumeMissionBtnText
                }
              >
                {reasonDialog?.action === 'pause' ? 'Xác nhận tạm dừng' : 'Xác nhận tiếp tục'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </SwipeableOverlaySheet>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  flex: {
    flex: 1,
    minWidth: 0,
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowCenterWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sectionStack: {
    gap: 12,
  },
  modeSwitchCard: {
    flexDirection: 'row',
    backgroundColor: '#E8ECEF',
    borderRadius: BorderRadius.lg,
    padding: 4,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: BorderRadius.md,
  },
  modeBtnActive: {
    backgroundColor: Colors.heroSurface,
    ...Shadows.sm,
  },
  modeBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  countPillLight: {
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  countPillBlue: {
    backgroundColor: '#DBEAFE',
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  countPillTextLight: {
    color: '#FFFFFF',
  },
  countPillTextBlue: {
    color: '#1D4ED8',
  },
  robotStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 10,
  },
  robotIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  robotIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  robotNameText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  robotStatePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  robotStatePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  robotSubText: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  robotRightMeta: {
    alignItems: 'flex-end',
  },
  batteryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  batteryChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
  },
  permissionNoticeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: BorderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  permissionNoticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#0369A1',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.card,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 12,
    ...Shadows.card,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: Colors.textMuted,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  cardHint: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  flowListStack: {
    gap: 8,
  },
  flowCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: BorderRadius.md,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  flowCardSelected: {
    backgroundColor: '#F0F9FF',
    borderColor: Colors.primaryBrand,
  },
  flowRadioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flowRadioOuterSelected: {
    borderColor: Colors.primaryBrand,
  },
  flowRadioInner: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: Colors.primaryBrand,
  },
  flowCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  flowCardTitleSelected: {
    color: Colors.primaryDark,
  },
  flowCodeLine: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.textMuted,
  },
  flowLockedSpecsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  lockedSpecPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  lockedSpecText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  dateFields: { flexDirection: 'row', gap: 12 },
  dateField: { flex: 1.2, gap: 6 },
  timeField: { flex: 1, gap: 6 },
  stepCounterBadge: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  stepCounterText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  quickActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  quickChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  quickChipBtnActive: {
    backgroundColor: Colors.primaryDark,
    borderColor: Colors.primaryDark,
  },
  quickChipBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.primaryDark,
  },
  quickChipBtnTextActive: {
    color: '#FFFFFF',
  },
  clearRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  clearRouteText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.danger,
  },
  inlineMapBox: {
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#0F172A',
  },
  mapInlineTip: {
    fontSize: 11.5,
    color: '#E2E8F0',
    textAlign: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#0F172A',
  },
  selectedRouteBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: BorderRadius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  selectedRouteHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    letterSpacing: 0.4,
  },
  selectedStopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  stopOrderCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.primaryBrand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopOrderText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  selectedStopLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  selectedStopMeta: {
    fontSize: 11.5,
    color: Colors.textSecondary,
  },
  reorderGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconMiniBtn: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconMiniBtnDisabled: {
    opacity: 0.45,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: Colors.textPrimary,
    paddingVertical: 2,
  },
  checkpointGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  checkpointChip: {
    width: '48.4%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 9,
    borderRadius: BorderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  checkpointChipPicked: {
    backgroundColor: '#EFF6FF',
    borderColor: '#38BDF8',
  },
  checkpointOrderDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkpointOrderDotPicked: {
    backgroundColor: Colors.primaryBrand,
  },
  checkpointOrderDotText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  checkpointChipTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  checkpointChipTitlePicked: {
    color: Colors.primaryDark,
  },
  checkpointChipSub: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  choicePill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  choicePillSelected: {
    backgroundColor: Colors.heroSurface,
    borderColor: Colors.heroSurface,
  },
  choicePillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  choicePillTextSelected: {
    color: '#FFFFFF',
  },
  noteInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: Colors.textPrimary,
  },
  errorBanner: {
    backgroundColor: Colors.dangerSurface,
    borderRadius: BorderRadius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorBannerText: {
    fontSize: 12.5,
    color: Colors.danger,
    fontWeight: '500',
  },
  primaryDispatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.heroSurface,
    paddingVertical: 14,
    borderRadius: BorderRadius.lg,
    ...Shadows.button,
  },
  primaryDispatchBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  primaryDispatchBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  liveMapCard: {
    backgroundColor: '#0B2536',
    borderRadius: BorderRadius.card,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1E3A5F',
    ...Shadows.card,
  },
  liveMapHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  livePulseDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  liveMapTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  liveMapSub: {
    fontSize: 11.5,
    color: '#BAE6FD',
    marginTop: 1,
  },
  mapToolBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  openFullMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primaryBrand,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
  },
  openFullMapText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  mapCanvasWrap: {
    backgroundColor: '#0F172A',
  },
  mapLoadingBox: {
    height: 180,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0F172A',
  },
  missionDetailHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  metaSmallPill: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.textSecondary,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  detailMissionTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  detailMissionSub: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  progressCircleChip: {
    minWidth: 54,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    alignItems: 'center',
  },
  progressCircleValue: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  progressCircleLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  progressTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  timelineList: {
    marginTop: 2,
  },
  timelineRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 10,
  },
  timelineRowFocused: {
    backgroundColor: '#F0F9FF',
  },
  timelineLeftRail: {
    alignItems: 'center',
    width: 24,
  },
  timelineDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineDotDone: {
    backgroundColor: '#10B981',
  },
  timelineDotRunning: {
    backgroundColor: '#0284C7',
  },
  timelineDotPaused: {
    backgroundColor: '#D97706',
  },
  timelineDotMuted: {
    backgroundColor: '#94A3B8',
  },
  timelineDotNum: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  timelineConnector: {
    width: 2,
    flex: 1,
    minHeight: 14,
    backgroundColor: '#E2E8F0',
    marginVertical: 2,
  },
  timelineConnectorDone: {
    backgroundColor: '#6EE7B7',
  },
  timelineBody: {
    flex: 1,
    paddingBottom: 8,
  },
  timelineStopTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  timelineStopStatus: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  timelineStopMeta: {
    fontSize: 11.5,
    color: Colors.textMuted,
    marginTop: 2,
  },
  missionActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  pauseMissionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: BorderRadius.md,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  pauseMissionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B45309',
  },
  resumeMissionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: BorderRadius.md,
    backgroundColor: '#0284C7',
  },
  resumeMissionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cancelMissionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.dangerSurface,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  cancelMissionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.danger,
  },
  dismissMissionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: BorderRadius.md,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  dismissMissionBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  inlineAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.heroSurface,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  inlineAddBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  filterPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  filterPillActive: {
    backgroundColor: Colors.heroSurface,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  missionListStack: {
    gap: 8,
  },
  missionSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: BorderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  missionSummaryRowSelected: {
    backgroundColor: '#F0F9FF',
    borderColor: '#38BDF8',
  },
  missionTimeText: {
    fontSize: 11.5,
    color: Colors.textMuted,
    fontWeight: '500',
  },
  missionRowTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 5,
  },
  missionRowSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 20,
    paddingHorizontal: 12,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  emptyDesc: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  emptyActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    backgroundColor: Colors.heroSurface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  emptyActionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptySmallText: {
    fontSize: 12.5,
    color: Colors.textMuted,
    paddingVertical: 8,
  },
});
