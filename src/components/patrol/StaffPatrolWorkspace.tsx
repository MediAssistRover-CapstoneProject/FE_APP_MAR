import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  AppStateStatus,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowDown,
  ArrowUp,
  Battery,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Map as MapIcon,
  MapPin,
  Navigation,
  PauseCircle,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  StopCircle,
  X,
} from 'lucide-react-native';
import { Colors, Spacing, BorderRadius, Shadows } from '../../constants/theme';
import { apiClient } from '../../api/client';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { facilityApi } from '../../api/modules/facility.api';
import { patrolApi } from '../../api/modules/patrol.api';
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
  RobotBatteryResponse,
  RobotDto,
  RoomDto,
  ServiceRequestResponse,
  ZoneDto,
} from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import {
  BackendHospitalMap,
  MapPlanPoint,
  MapRobotPose,
} from '../map/BackendHospitalMap';
import { formatRobotBatteryDisplay } from '../map/robotBattery';
import { normalizeRobotPose } from '../map/robotPose';
import { StaffRobotRealtimeStream } from '../map/robotPoseStream';
import { JobRealtimeStream, pickNewerJobDetail } from './jobStateStream';
import {
  aggregatePatrolMissions,
  buildStaffPatrolCheckpointCatalog,
  cancelPatrolMission,
  PatrolMissionSummary,
  pickQuickSampleCheckpoints,
  prepareStaffPatrolAttempt,
  StaffPatrolCheckpointOption,
  StaffPatrolPriorityPreset,
  StaffPatrolSpeedPreset,
  StaffPatrolSubmissionAttempt,
  submitStaffPatrolAttempt,
  validateStaffPatrolDraft,
} from '../../screens/main/staffPatrolMissionHelper';

export interface StaffPatrolWorkspaceProps {
  activeMap: MapResponse | null;
  availableMaps: MapResponse[];
  onSelectMap?: (map: MapResponse) => void;
  allEndpoints: EndpointResponse[];
  rooms: RoomDto[];
  allJobs: JobResponse[];
  isScreenFocused: boolean;
  initialSubView?: 'monitor' | 'create';
  onMissionCreated?: (batchId: string) => void;
  onRefreshParentJobs?: () => Promise<void> | void;
  onOpenFullMap?: () => void;
}

type PatrolSubView = 'monitor' | 'create';
type PatrolFilterTab = 'all' | 'active' | 'done';

const SPEED_OPTIONS: Array<{ value: StaffPatrolSpeedPreset; label: string; desc: string }> = [
  { value: 0.15, label: 'Chậm', desc: '0.15 m/s' },
  { value: 0.25, label: 'Chuẩn', desc: '0.25 m/s' },
  { value: 0.35, label: 'Nhanh', desc: '0.35 m/s' },
];

const ROUND_OPTIONS = [1, 2, 3] as const;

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
    case 'ERROR':
    case 'EMERGENCY_STOP':
      return { label: 'Cần kiểm tra', color: '#B91C1C', bg: '#FEE2E2' };
    default:
      return { label: 'Hàng đợi tự động', color: '#475569', bg: '#F1F5F9' };
  }
}

export const StaffPatrolWorkspace: React.FC<StaffPatrolWorkspaceProps> = ({
  activeMap,
  availableMaps,
  onSelectMap,
  allEndpoints,
  rooms,
  allJobs,
  isScreenFocused,
  initialSubView = 'monitor',
  onMissionCreated,
  onRefreshParentJobs,
  onOpenFullMap,
}) => {
  const token = useAuthStore((s) => s.token);

  const [subView, setSubView] = useState<PatrolSubView>(initialSubView);
  const [filterTab, setFilterTab] = useState<PatrolFilterTab>('all');
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [focusedEndpointId, setFocusedEndpointId] = useState<string | null>(null);

  // Facility extras for map & endpoint groups
  const [endpointGroups, setEndpointGroups] = useState<EndpointGroupResponse[]>([]);
  const [groupMembers, setGroupMembers] = useState<EndpointGroupMemberResponse[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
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
  const [robotSnapshot, setRobotSnapshot] = useState<RobotSnapshotResponse | null>(null);
  const [livePose, setLivePose] = useState<RobotPoseDto | null>(null);
  const [isPoseLive, setIsPoseLive] = useState(false);
  const [poseEpoch, setPoseEpoch] = useState(0);
  const [isSseConnected, setIsSseConnected] = useState(false);

  // Create form state
  const [selectedCheckpoints, setSelectedCheckpoints] = useState<StaffPatrolCheckpointOption[]>([]);
  const [rounds, setRounds] = useState<number>(1);
  const [speedMps, setSpeedMps] = useState<StaffPatrolSpeedPreset>(0.25);
  const [priority, setPriority] = useState<StaffPatrolPriorityPreset>('normal');
  const [note, setNote] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showMapPickerInCreate, setShowMapPickerInCreate] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgressText, setSubmitProgressText] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingRetryAttempt, setPendingRetryAttempt] =
    useState<StaffPatrolSubmissionAttempt | null>(null);
  const [cancellingMissionId, setCancellingMissionId] = useState<string | null>(null);

  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppState(next));
    return () => sub.remove();
  }, []);

  const isActiveScreen = isScreenFocused && appState === 'active';

  // Load endpoint groups + zones once
  useEffect(() => {
    let cancelled = false;
    const loadExtras = async () => {
      const [groupsRes, membersRes, zonesRes, robotsRes] = await Promise.allSettled([
        facilityApi.getAllEndpointGroups(),
        facilityApi.getAllEndpointGroupMembers(),
        facilityApi.getAllZones(),
        robotApi.getAllRobots(),
      ]);
      if (cancelled) return;
      if (groupsRes.status === 'fulfilled') setEndpointGroups(groupsRes.value);
      if (membersRes.status === 'fulfilled') setGroupMembers(membersRes.value);
      if (zonesRes.status === 'fulfilled') setZones(zonesRes.value);
      if (robotsRes.status === 'fulfilled') setRobots(robotsRes.value);
    };
    void loadExtras();
    return () => {
      cancelled = true;
    };
  }, []);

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

  // Build checkpoint catalog for current map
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

  // Reset selected checkpoints if map changes
  const lastMapIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = activeMap?.mapId || null;
    if (lastMapIdRef.current && lastMapIdRef.current !== nextId) {
      setSelectedCheckpoints([]);
      setPendingRetryAttempt(null);
      setSubmitError(null);
    }
    lastMapIdRef.current = nextId;
  }, [activeMap?.mapId]);

  // Fetch patrol navigation requests & robot status
  const loadPatrolData = useCallback(
    async (silent = false) => {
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
        await onRefreshParentJobs?.();
      } finally {
        if (!silent) setIsRefreshingPatrol(false);
      }
    },
    [onRefreshParentJobs]
  );

  useEffect(() => {
    if (!isActiveScreen) return;
    void loadPatrolData(true);
  }, [isActiveScreen, loadPatrolData]);

  // Aggregate patrol missions
  const patrolMissions = useMemo(
    () =>
      aggregatePatrolMissions({
        jobs: allJobs,
        serviceRequests: patrolRequests,
        jobDetailsById,
        endpoints: allEndpoints,
        rooms,
      }),
    [allJobs, patrolRequests, jobDetailsById, allEndpoints, rooms]
  );

  const activeCount = useMemo(
    () =>
      patrolMissions.filter(
        (m) =>
          m.overallStatus === 'RUNNING' ||
          m.overallStatus === 'PAUSED' ||
          m.overallStatus === 'QUEUED'
      ).length,
    [patrolMissions]
  );

  const doneCount = useMemo(
    () => patrolMissions.filter((m) => m.overallStatus === 'COMPLETED').length,
    [patrolMissions]
  );

  const filteredMissions = useMemo(() => {
    if (filterTab === 'active') {
      return patrolMissions.filter(
        (m) =>
          m.overallStatus === 'RUNNING' ||
          m.overallStatus === 'PAUSED' ||
          m.overallStatus === 'QUEUED' ||
          m.overallStatus === 'ATTENTION'
      );
    }
    if (filterTab === 'done') {
      return patrolMissions.filter(
        (m) => m.overallStatus === 'COMPLETED' || m.overallStatus === 'CANCELLED'
      );
    }
    return patrolMissions;
  }, [patrolMissions, filterTab]);

  // Auto-select most relevant mission
  const selectedMission: PatrolMissionSummary | null = useMemo(() => {
    if (selectedMissionId) {
      const found = patrolMissions.find((m) => m.missionId === selectedMissionId);
      if (found) return found;
    }
    return filteredMissions[0] || patrolMissions[0] || null;
  }, [selectedMissionId, patrolMissions, filteredMissions]);

  // Resolve primary robot to track on map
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

  // Polling when there are open patrol missions
  useEffect(() => {
    if (!isActiveScreen) return;
    const intervalMs = activeCount > 0 ? 4500 : 12000;
    const timer = setInterval(() => {
      void loadPatrolData(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isActiveScreen, activeCount, loadPatrolData]);

  // Stream realtime state for the active job of selectedMission
  const activeJobIdToStream = selectedMission?.activeStop?.jobId || null;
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

    const pullSnapshotAndBattery = async () => {
      const startedAt = Date.now();
      const [snapRes, batRes] = await Promise.allSettled([
        robotApi.getRobotSnapshot(robotId),
        robotApi.getRobotBattery(robotId),
      ]);
      if (cancelled) return;
      if (batRes.status === 'fulfilled') {
        setRobotBattery(batRes.value);
      }
      if (snapRes.status === 'fulfilled' && snapRes.value) {
        const applied = stream.applyHttpSnapshot(snapRes.value, startedAt);
        if (applied) {
          if (applied.snapshot) setRobotSnapshot(applied.snapshot);
          if (applied.pose) setLivePose(applied.pose);
          setIsPoseLive(applied.isPoseLive);
          setPoseEpoch(applied.poseEpoch);
        } else if (!snapRes.value.latestPose) {
          // Fallback to latest location-history if robot is offline without snapshot pose
          const hist = await robotApi.getRobotLocationHistory(robotId, 0, 1).catch(() => null);
          if (!cancelled && hist?.content?.[0]) {
            setLivePose(hist.content[0]);
            setIsPoseLive(false);
          }
        }
      }
    };

    void pullSnapshotAndBattery();
    stream.start();

    const fallbackPoll = setInterval(() => {
      if (!stream.isConnected()) {
        void pullSnapshotAndBattery();
      }
    }, 6000);

    return () => {
      cancelled = true;
      clearInterval(fallbackPoll);
      stream.stop();
    };
  }, [isActiveScreen, trackedRobot?.robotId]);

  // Normalized pose for BackendHospitalMap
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

  // Planned path on map: prefer real Nav2 trajectory when active, else preview selected patrol route
  const mapPlannedPath: MapPlanPoint[] | null = useMemo(() => {
    const navPoints = robotSnapshot?.navigationPlan?.points;
    if (
      Array.isArray(navPoints) &&
      navPoints.length >= 2 &&
      (!robotSnapshot?.navigationPlan?.mapId ||
        robotSnapshot.navigationPlan.mapId === activeMap?.mapId)
    ) {
      return navPoints.map((pt) => ({ xM: Number(pt.xM), yM: Number(pt.yM) }));
    }

    if (subView === 'create' && selectedCheckpoints.length >= 2) {
      const pts: MapPlanPoint[] = [];
      if (renderedRobotPose) {
        pts.push({ xM: renderedRobotPose.xM, yM: renderedRobotPose.yM });
      }
      for (const cp of selectedCheckpoints) {
        pts.push({ xM: cp.xM, yM: cp.yM });
      }
      return pts;
    }

    if (selectedMission && selectedMission.routePoints.length >= 1) {
      const pts: MapPlanPoint[] = [];
      if (
        renderedRobotPose &&
        (selectedMission.overallStatus === 'RUNNING' ||
          selectedMission.overallStatus === 'QUEUED')
      ) {
        pts.push({ xM: renderedRobotPose.xM, yM: renderedRobotPose.yM });
      }
      const remainingStops = selectedMission.stops.filter(
        (s) =>
          (s.status === 'RUNNING' || s.status === 'QUEUED' || s.status === 'PAUSED') &&
          typeof s.xM === 'number' &&
          typeof s.yM === 'number'
      );
      if (remainingStops.length > 0) {
        for (const st of remainingStops) {
          pts.push({ xM: st.xM as number, yM: st.yM as number });
        }
      } else {
        for (const rp of selectedMission.routePoints) {
          pts.push({ xM: rp.xM, yM: rp.yM });
        }
      }
      return pts.length >= 2 ? pts : null;
    }

    return null;
  }, [
    robotSnapshot?.navigationPlan,
    activeMap?.mapId,
    subView,
    selectedCheckpoints,
    selectedMission,
    renderedRobotPose,
  ]);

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
      return selectedCheckpoints[selectedCheckpoints.length - 1]?.primaryEndpointId || null;
    }
    if (focusedEndpointId) return focusedEndpointId;
    return selectedMission?.activeStop?.endpointId || null;
  }, [subView, selectedCheckpoints, focusedEndpointId, selectedMission]);

  // Filtered checkpoints for create picker
  const visibleCheckpoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return checkpointCatalog;
    return checkpointCatalog.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q)
    );
  }, [checkpointCatalog, searchQuery]);

  const toggleCheckpoint = useCallback((cp: StaffPatrolCheckpointOption) => {
    setPendingRetryAttempt(null);
    setSubmitError(null);
    setSelectedCheckpoints((prev) => {
      const existsIdx = prev.findIndex((item) => item.id === cp.id);
      if (existsIdx >= 0) {
        return prev.filter((item) => item.id !== cp.id);
      }
      if (prev.length >= 6) {
        Alert.alert('Tối đa 6 điểm', 'Mỗi lộ trình tuần tra nên chọn từ 2 đến 6 điểm để dễ theo dõi.');
        return prev;
      }
      return [...prev, cp];
    });
  }, []);

  const moveCheckpoint = useCallback((index: number, direction: -1 | 1) => {
    setPendingRetryAttempt(null);
    setSelectedCheckpoints((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy;
    });
  }, []);

  const handleMapSelectEndpoint = useCallback(
    (ep: EndpointResponse) => {
      if (subView === 'create') {
        const match = checkpointCatalog.find((c) => c.primaryEndpointId === ep.endpointId);
        if (match) {
          toggleCheckpoint(match);
        }
        return;
      }
      setFocusedEndpointId(ep.endpointId);
    },
    [subView, checkpointCatalog, toggleCheckpoint]
  );

  const handleApplyQuickSample = useCallback(() => {
    const sample = pickQuickSampleCheckpoints(checkpointCatalog, 3);
    setSelectedCheckpoints(sample);
    setPendingRetryAttempt(null);
    setSubmitError(null);
  }, [checkpointCatalog]);

  const draftError = useMemo(
    () =>
      validateStaffPatrolDraft({
        mapId: activeMap?.mapId || '',
        checkpoints: selectedCheckpoints,
        rounds,
        speedMps,
        priority,
        note,
      }),
    [activeMap?.mapId, selectedCheckpoints, rounds, speedMps, priority, note]
  );

  const handleDispatchPatrol = useCallback(async () => {
    if (isSubmitting) return;
    if (!pendingRetryAttempt && draftError) {
      setSubmitError(draftError);
      return;
    }

    const attempt =
      pendingRetryAttempt ||
      prepareStaffPatrolAttempt({
        mapId: activeMap!.mapId,
        checkpoints: selectedCheckpoints,
        rounds,
        speedMps,
        priority,
        note,
      });

    setPendingRetryAttempt(attempt);
    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitProgressText(`Đang giao 0/${attempt.stops.length} điểm...`);

    try {
      const result = await submitStaffPatrolAttempt(attempt, dispatchApi, {
        onProgress: (done, total) => {
          setSubmitProgressText(`Đang giao ${done}/${total} điểm...`);
        },
      });

      setPendingRetryAttempt(null);
      setSelectedCheckpoints([]);
      setRounds(1);
      setNote('');
      setSubmitProgressText('');
      setSelectedMissionId(result.batchId);
      setFocusedEndpointId(null);
      setFilterTab('all');
      setSubView('monitor');

      await loadPatrolData(true);
      onMissionCreated?.(result.batchId);
    } catch (err: any) {
      setSubmitError(
        err?.message || 'Chưa gửi trọn vẹn lộ trình tuần tra. Bấm gửi lại để tiếp tục điểm còn dở.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    isSubmitting,
    pendingRetryAttempt,
    draftError,
    activeMap,
    selectedCheckpoints,
    rounds,
    speedMps,
    priority,
    note,
    loadPatrolData,
    onMissionCreated,
  ]);

  const handleCancelMission = useCallback(
    (mission: PatrolMissionSummary) => {
      if (!mission.canCancel || cancellingMissionId) return;
      Alert.alert(
        'Dừng nhiệm vụ tuần tra',
        `Bạn có chắc muốn dừng "${mission.title}"? Các điểm chưa chạy sẽ được hủy ngay.`,
        [
          { text: 'Giữ lại', style: 'cancel' },
          {
            text: 'Dừng tuần tra',
            style: 'destructive',
            onPress: async () => {
              setCancellingMissionId(mission.missionId);
              try {
                await cancelPatrolMission(mission, dispatchApi);
                await loadPatrolData(true);
              } catch (err: any) {
                Alert.alert('Không thể dừng tuần tra', err?.message || 'Vui lòng thử lại.');
              } finally {
                setCancellingMissionId(null);
              }
            },
          },
        ]
      );
    },
    [cancellingMissionId, loadPatrolData]
  );

  const batteryDisplay = useMemo(
    () => formatRobotBatteryDisplay(robotBattery, trackedRobot),
    [robotBattery, trackedRobot]
  );
  const robotBadge = useMemo(() => formatRobotStatusLabel(trackedRobot), [trackedRobot]);

  return (
    <View style={styles.container}>
      {/* Thanh chuyển nhanh PRO: Theo dõi & Bản đồ <-> Giao tuần tra mới */}
      <View style={styles.modeSwitchCard}>
        <TouchableOpacity
          style={[styles.modeBtn, subView === 'monitor' && styles.modeBtnActive]}
          onPress={() => setSubView('monitor')}
          accessibilityRole="tab"
          accessibilityState={{ selected: subView === 'monitor' }}
          activeOpacity={0.85}
        >
          <Compass
            size={16}
            color={subView === 'monitor' ? '#FFFFFF' : Colors.textSecondary}
          />
          <Text style={[styles.modeBtnText, subView === 'monitor' && styles.modeBtnTextActive]}>
            Tiến độ & Bản đồ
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
          <Plus size={16} color={subView === 'create' ? '#FFFFFF' : Colors.textSecondary} />
          <Text style={[styles.modeBtnText, subView === 'create' && styles.modeBtnTextActive]}>
            Giao tuần tra
          </Text>
        </TouchableOpacity>
      </View>

      {/* Trạng thái Robot tinh gọn */}
      <View style={styles.robotStrip}>
        <View style={styles.robotIdentity}>
          <View style={styles.robotIconWrap}>
            <Bot size={18} color={Colors.primaryDark} />
          </View>
          <View style={styles.flex}>
            <View style={styles.rowCenter}>
              <Text style={styles.robotNameText} numberOfLines={1}>
                {trackedRobot?.robotName && trackedRobot.robotName !== 'string'
                  ? trackedRobot.robotName
                  : trackedRobot?.robotCode || 'Robot tuần tra'}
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
        </View>
      </View>

      {subView === 'create' ? (
        /* ==================== MÀN TẠO NHIỆM VỤ TUẦN TRA PRO (1 CHẠM) ==================== */
        <View style={styles.sectionStack}>
          {availableMaps.length > 1 && onSelectMap && (
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>KHU VỰC BẢN ĐỒ</Text>
              <View style={styles.wrapRow}>
                {availableMaps.map((m) => {
                  const active = m.mapId === activeMap?.mapId;
                  return (
                    <TouchableOpacity
                      key={m.mapId}
                      style={[styles.choicePill, active && styles.choicePillSelected]}
                      onPress={() => onSelectMap(m)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[styles.choicePillText, active && styles.choicePillTextSelected]}
                      >
                        {m.mapName}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* Bước 1: Chọn điểm tuần tra */}
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>1. Chọn lộ trình tuần tra</Text>
                <Text style={styles.cardHint}>
                  Chạm theo thứ tự từ 2 đến 6 phòng/điểm cần robot đi kiểm tra
                </Text>
              </View>
              <View style={styles.stepCounterBadge}>
                <Text style={styles.stepCounterText}>{selectedCheckpoints.length}/6 điểm</Text>
              </View>
            </View>

            {/* Nút thao tác nhanh: Tuyến mẫu + Mở chọn trực tiếp trên bản đồ */}
            <View style={styles.quickActionRow}>
              <TouchableOpacity
                style={styles.quickChipBtn}
                onPress={handleApplyQuickSample}
                disabled={checkpointCatalog.length < 2}
                activeOpacity={0.8}
              >
                <Sparkles size={14} color={Colors.primaryDark} />
                <Text style={styles.quickChipBtnText}>Tuyến mẫu 3 điểm</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.quickChipBtn,
                  showMapPickerInCreate && styles.quickChipBtnActive,
                ]}
                onPress={() => setShowMapPickerInCreate((v) => !v)}
                activeOpacity={0.8}
              >
                <MapIcon
                  size={14}
                  color={showMapPickerInCreate ? '#FFFFFF' : Colors.primaryDark}
                />
                <Text
                  style={[
                    styles.quickChipBtnText,
                    showMapPickerInCreate && styles.quickChipBtnTextActive,
                  ]}
                >
                  {showMapPickerInCreate ? 'Ẩn bản đồ chọn' : 'Chọn trên bản đồ'}
                </Text>
              </TouchableOpacity>

              {selectedCheckpoints.length > 0 && (
                <TouchableOpacity
                  style={styles.clearRouteBtn}
                  onPress={() => {
                    setSelectedCheckpoints([]);
                    setPendingRetryAttempt(null);
                  }}
                  activeOpacity={0.75}
                >
                  <X size={14} color={Colors.danger} />
                  <Text style={styles.clearRouteText}>Xóa chọn</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Bản đồ chọn trực quan khi bật */}
            {showMapPickerInCreate && activeMap && (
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
                  plannedPath={mapPlannedPath}
                />
                <Text style={styles.mapInlineTip}>
                  Chạm trực tiếp vào điểm xanh trên bản đồ để thêm hoặc bỏ khỏi lộ trình
                </Text>
              </View>
            )}

            {/* Dải lộ trình đã chọn có sắp xếp thứ tự */}
            {selectedCheckpoints.length > 0 && (
              <View style={styles.selectedRouteBox}>
                <Text style={styles.selectedRouteHeader}>THỨ TỰ DI CHUYỂN CỦA ROBOT</Text>
                {selectedCheckpoints.map((cp, idx) => (
                  <View key={cp.id} style={styles.selectedStopRow}>
                    <View style={styles.stopOrderCircle}>
                      <Text style={styles.stopOrderText}>{idx + 1}</Text>
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.selectedStopLabel} numberOfLines={1}>
                        {cp.label}
                      </Text>
                      <Text style={styles.selectedStopMeta}>
                        {cp.subtitle} · ({cp.xM.toFixed(1)}m, {cp.yM.toFixed(1)}m)
                      </Text>
                    </View>
                    <View style={styles.reorderGroup}>
                      <TouchableOpacity
                        style={[styles.iconMiniBtn, idx === 0 && styles.iconMiniBtnDisabled]}
                        onPress={() => moveCheckpoint(idx, -1)}
                        disabled={idx === 0}
                      >
                        <ArrowUp size={14} color={idx === 0 ? '#CBD5E1' : Colors.textPrimary} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.iconMiniBtn,
                          idx === selectedCheckpoints.length - 1 && styles.iconMiniBtnDisabled,
                        ]}
                        onPress={() => moveCheckpoint(idx, 1)}
                        disabled={idx === selectedCheckpoints.length - 1}
                      >
                        <ArrowDown
                          size={14}
                          color={
                            idx === selectedCheckpoints.length - 1 ? '#CBD5E1' : Colors.textPrimary
                          }
                        />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.iconMiniBtn}
                        onPress={() => toggleCheckpoint(cp)}
                      >
                        <X size={14} color={Colors.danger} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Thanh tìm nhanh phòng / điểm */}
            {checkpointCatalog.length > 6 && (
              <View style={styles.searchBar}>
                <Search size={15} color={Colors.textMuted} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="Tìm nhanh phòng hoặc hành lang..."
                  placeholderTextColor={Colors.textMuted}
                  style={styles.searchInput}
                />
                {!!searchQuery && (
                  <TouchableOpacity onPress={() => setSearchQuery('')}>
                    <X size={15} color={Colors.textMuted} />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Lưới phòng & điểm tuần tra gọn đẹp */}
            <View style={styles.checkpointGrid}>
              {visibleCheckpoints.map((cp) => {
                const orderIdx = selectedCheckpoints.findIndex((item) => item.id === cp.id);
                const isPicked = orderIdx >= 0;
                return (
                  <TouchableOpacity
                    key={cp.id}
                    style={[styles.checkpointChip, isPicked && styles.checkpointChipPicked]}
                    onPress={() => toggleCheckpoint(cp)}
                    activeOpacity={0.8}
                  >
                    <View
                      style={[
                        styles.checkpointOrderDot,
                        isPicked && styles.checkpointOrderDotPicked,
                      ]}
                    >
                      {isPicked ? (
                        <Text style={styles.checkpointOrderDotText}>{orderIdx + 1}</Text>
                      ) : (
                        <MapPin size={12} color={Colors.textSecondary} />
                      )}
                    </View>
                    <View style={styles.flex}>
                      <Text
                        style={[
                          styles.checkpointChipTitle,
                          isPicked && styles.checkpointChipTitlePicked,
                        ]}
                        numberOfLines={1}
                      >
                        {cp.label}
                      </Text>
                      <Text style={styles.checkpointChipSub} numberOfLines={1}>
                        {cp.subtitle}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
              {visibleCheckpoints.length === 0 && (
                <Text style={styles.emptySmallText}>
                  Không tìm thấy điểm phù hợp trên bản đồ hiện tại.
                </Text>
              )}
            </View>
          </View>

          {/* Bước 2: Thiết lập vòng lặp, tốc độ & ghi chú */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>2. Chế độ vận hành</Text>

            <View style={styles.paramBlock}>
              <Text style={styles.paramLabel}>Số vòng lặp</Text>
              <View style={styles.segmentedRow}>
                {ROUND_OPTIONS.map((r) => {
                  const active = rounds === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={[styles.segmentItem, active && styles.segmentItemActive]}
                      onPress={() => {
                        setRounds(r);
                        setPendingRetryAttempt(null);
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={[styles.segmentTitle, active && styles.segmentTitleActive]}>
                        {r} vòng
                      </Text>
                      {selectedCheckpoints.length >= 2 && (
                        <Text style={[styles.segmentSub, active && styles.segmentSubActive]}>
                          {selectedCheckpoints.length * r} chặng
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.paramBlock}>
              <Text style={styles.paramLabel}>Tốc độ tuần tra</Text>
              <View style={styles.segmentedRow}>
                {SPEED_OPTIONS.map((opt) => {
                  const active = speedMps === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.segmentItem, active && styles.segmentItemActive]}
                      onPress={() => {
                        setSpeedMps(opt.value);
                        setPendingRetryAttempt(null);
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={[styles.segmentTitle, active && styles.segmentTitleActive]}>
                        {opt.label}
                      </Text>
                      <Text style={[styles.segmentSub, active && styles.segmentSubActive]}>
                        {opt.desc}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.paramBlock}>
              <Text style={styles.paramLabel}>Mức ưu tiên & Ghi chú</Text>
              <View style={styles.priorityRow}>
                <TouchableOpacity
                  style={[
                    styles.priorityPill,
                    priority === 'normal' && styles.priorityPillSelected,
                  ]}
                  onPress={() => setPriority('normal')}
                >
                  <Text
                    style={[
                      styles.priorityPillText,
                      priority === 'normal' && styles.priorityPillTextSelected,
                    ]}
                  >
                    Bình thường
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.priorityPill,
                    priority === 'high' && styles.priorityPillHighSelected,
                  ]}
                  onPress={() => setPriority('high')}
                >
                  <Text
                    style={[
                      styles.priorityPillText,
                      priority === 'high' && styles.priorityPillHighText,
                    ]}
                  >
                    Ưu tiên cao
                  </Text>
                </TouchableOpacity>
              </View>

              <TextInput
                value={note}
                onChangeText={(val) => {
                  setNote(val);
                  setPendingRetryAttempt(null);
                }}
                placeholder="Ghi chú ngắn (VD: Kiểm tra hành lang ca trực tối)..."
                placeholderTextColor={Colors.textMuted}
                maxLength={300}
                style={styles.noteInput}
              />
            </View>

            {!!submitError && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{submitError}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.primaryDispatchBtn,
                (Boolean(draftError) && !pendingRetryAttempt) || isSubmitting
                  ? styles.primaryDispatchBtnDisabled
                  : null,
              ]}
              disabled={(Boolean(draftError) && !pendingRetryAttempt) || isSubmitting}
              onPress={() => void handleDispatchPatrol()}
              accessibilityRole="button"
              activeOpacity={0.88}
            >
              {isSubmitting ? (
                <>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.primaryDispatchBtnText}>
                    {submitProgressText || 'Đang giao nhiệm vụ...'}
                  </Text>
                </>
              ) : (
                <>
                  <Navigation size={17} color="#FFFFFF" />
                  <Text style={styles.primaryDispatchBtnText}>
                    {pendingRetryAttempt
                      ? 'Gửi tiếp điểm tuần tra còn lại'
                      : selectedCheckpoints.length >= 2
                      ? `Giao nhiệm vụ tuần tra (${selectedCheckpoints.length * rounds} chặng)`
                      : 'Chọn ít nhất 2 điểm để giao robot'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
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
                />
              </View>
            ) : (
              <View style={styles.mapLoadingBox}>
                <ActivityIndicator size="small" color={Colors.primaryBrand} />
                <Text style={styles.emptySmallText}>Đang tải mặt bằng bệnh viện...</Text>
              </View>
            )}
          </View>

          {/* CARD 2: CHI TIẾT LỘ TRÌNH ĐANG CHỌN (ĐANG LÀM / ĐANG CHỜ / ĐÃ LÀM XONG) */}
          {selectedMission && (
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
                    {selectedMission.rounds > 1 ? (
                      <Text style={styles.metaSmallPill}>
                        Vòng {selectedMission.currentRound}/{selectedMission.rounds}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={styles.detailMissionTitle}>{selectedMission.title}</Text>
                  <Text style={styles.detailMissionSub}>{selectedMission.statusDetail}</Text>
                </View>

                <View style={styles.progressCircleChip}>
                  <Text style={styles.progressCircleValue}>
                    {selectedMission.completedStops}/{selectedMission.totalStops}
                  </Text>
                  <Text style={styles.progressCircleLabel}>điểm</Text>
                </View>
              </View>

              {/* Thanh tiến độ trực quan */}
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

              {/* Danh sách từng chặng checkpoint (chạm để soi trên bản đồ) */}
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

              {selectedMission.canCancel && (
                <TouchableOpacity
                  style={styles.cancelMissionBtn}
                  onPress={() => handleCancelMission(selectedMission)}
                  disabled={cancellingMissionId === selectedMission.missionId}
                  activeOpacity={0.8}
                >
                  {cancellingMissionId === selectedMission.missionId ? (
                    <ActivityIndicator size="small" color={Colors.danger} />
                  ) : (
                    <StopCircle size={16} color={Colors.danger} />
                  )}
                  <Text style={styles.cancelMissionBtnText}>Dừng nhiệm vụ tuần tra</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* CARD 3: DANH SÁCH LỊCH SỬ & CÁC LƯỢT TUẦN TRA */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Danh sách tuần tra</Text>
              <TouchableOpacity
                style={styles.inlineAddBtn}
                onPress={() => setSubView('create')}
                activeOpacity={0.85}
              >
                <Plus size={14} color="#FFFFFF" />
                <Text style={styles.inlineAddBtnText}>Tạo mới</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.filterPillsRow}>
              {[
                { id: 'all' as const, label: `Tất cả (${patrolMissions.length})` },
                { id: 'active' as const, label: `Đang làm & Chờ (${activeCount})` },
                { id: 'done' as const, label: `Đã xong (${doneCount})` },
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
                <Text style={styles.emptyTitle}>Chưa có nhiệm vụ tuần tra nào</Text>
                <Text style={styles.emptyDesc}>
                  Giao lộ trình 2–6 điểm để robot tự động đi kiểm tra và báo tiến độ trực tiếp trên bản đồ.
                </Text>
                <TouchableOpacity
                  style={styles.emptyActionBtn}
                  onPress={() => setSubView('create')}
                  activeOpacity={0.85}
                >
                  <Plus size={15} color="#FFFFFF" />
                  <Text style={styles.emptyActionBtnText}>Giao nhiệm vụ tuần tra ngay</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.missionListStack}>
                {filteredMissions.map((item) => {
                  const isCurrent = selectedMission?.missionId === item.missionId;
                  return (
                    <TouchableOpacity
                      key={item.missionId}
                      style={[styles.missionSummaryRow, isCurrent && styles.missionSummaryRowSelected]}
                      onPress={() => {
                        setSelectedMissionId(item.missionId);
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
                            ) : (
                              <Clock size={12} color={item.statusColor} />
                            )}
                            <Text style={[styles.statusBadgeText, { color: item.statusColor }]}>
                              {item.statusLabel}
                            </Text>
                          </View>
                          <Text style={styles.missionTimeText}>
                            {formatShortTime(item.createdAt)}
                          </Text>
                        </View>

                        <Text style={styles.missionRowTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.missionRowSub} numberOfLines={1}>
                          {item.statusDetail} · {item.completedStops}/{item.totalStops} điểm
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      )}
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
  paramBlock: {
    gap: 6,
  },
  paramLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: BorderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  segmentItemActive: {
    backgroundColor: '#EFF6FF',
    borderColor: Colors.primaryBrand,
  },
  segmentTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  segmentTitleActive: {
    color: Colors.primaryDark,
  },
  segmentSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 1,
  },
  segmentSubActive: {
    color: Colors.primaryBrand,
  },
  priorityRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  priorityPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  priorityPillSelected: {
    backgroundColor: '#EFF6FF',
    borderColor: Colors.primaryBrand,
  },
  priorityPillHighSelected: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
  },
  priorityPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  priorityPillTextSelected: {
    color: Colors.primaryDark,
  },
  priorityPillHighText: {
    color: '#B45309',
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
  cancelMissionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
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
