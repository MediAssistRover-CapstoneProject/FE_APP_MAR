import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react-native';
import { Colors, Shadows } from '../../constants/theme';
import { SwipeableOverlaySheet } from '../common/SwipeableOverlaySheet';
import { apiClient } from '../../api/client';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { facilityApi } from '../../api/modules/facility.api';
import { patrolApi } from '../../api/modules/patrol.api';
import { robotApi, RobotSnapshotResponse } from '../../api/modules/robot.api';
import { scheduleApi } from '../../api/modules/schedule.api';
import { formatRobotBatteryDisplay } from '../map/robotBattery';
import {
  EndpointGroupMemberResponse,
  EndpointGroupResponse,
  EndpointResponse,
  JobDetailResponse,
  JobResponse,
  MapResponse,
  PublishedWorkflowSummaryResponse,
  RobotBatteryPolicyStatus,
  RobotBatteryResponse,
  RobotChargerDto,
  RobotDto,
  RoomDto,
  ScheduleResponse,
} from '../../api/types';
import {
  DAILY_CRON_PRESETS,
  INTERVAL_PRESETS_SEC,
  ONCE_OFFSET_PRESETS_MIN,
  OPEN_PATROL_JOB_STATUSES,
  PatrolCheckpointDraft,
  PatrolRunDraft,
  PatrolSubmissionAttempt,
  PatrolTimingMode,
  continuePatrolSubmission,
  evaluatePatrolImmediateReadiness,
  extractPatrolJobCheckpoints,
  filterPatrolEndpoints,
  filterPatrolRoomPairGroups,
  formatBatteryPolicySummary,
  formatPatrolJobStatusVi,
  formatScheduleRecurrenceVi,
  generatePatrolIdempotencyUuid,
  isPatrolJobStopPending,
  isPatrolWorkflow,
  listPublishedTemplateCounts,
  pickBestPatrolTemplate,
  preparePatrolAttempt,
  summarizePatrolHolds,
  validatePatrolDraft,
} from '../../screens/main/patrolScheduleHelper';
import {
  loadPatrolAttempt,
  savePatrolAttempt,
} from '../../screens/main/patrolAttemptStorage';
import {
  buildStaffPatrolCheckpointCatalog,
  isPatrolJob,
  prepareStaffPatrolAttempt,
  StaffPatrolCheckpointOption,
  submitStaffPatrolAttempt,
} from '../../screens/main/staffPatrolMissionHelper';
import { JobRealtimeStream, pickNewerJobDetail } from './jobStateStream';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

type ModalTab = 'setup' | 'schedules' | 'live';
type ControlActionKind = 'suspend' | 'resume' | 'cancel';

export interface PatrolScheduleModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: ModalTab;
  activeMap: MapResponse | null;
  availableMaps: MapResponse[];
  endpoints: EndpointResponse[];
  rooms: RoomDto[];
  primaryRobot: RobotDto | null;
  primaryRobotSnapshot: RobotSnapshotResponse | null;
  primaryRobotBattery: RobotBatteryResponse | null;
  primaryBatteryPolicy?: RobotBatteryPolicyStatus | null;
  authToken: string | null;
  userRole?: string | null;
  accountScopeKey: string;
  onPatrolStateChanged?: () => void;
  onOpenStaffPatrol?: () => void;
}

function makeCheckpointDraft(index: number): PatrolCheckpointDraft {
  return {
    key: `cp_${index}_${Math.random().toString(36).slice(2, 8)}`,
    targetType: 'endpoint',
    endpointId: '',
    endpointGroupId: '',
  };
}

function formatLocalInputDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function parseLocalInputToIso(input: string): string {
  const trimmed = input.trim();
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(/\s+/, 'T');
  const ms = Date.parse(normalized);
  if (Number.isFinite(ms)) {
    return new Date(ms).toISOString();
  }
  return trimmed;
}

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return 'Chưa ghi nhận';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Chưa ghi nhận';
  return new Date(ms).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const PatrolScheduleModal: React.FC<PatrolScheduleModalProps> = ({
  visible,
  onClose,
  initialTab = 'setup',
  activeMap,
  availableMaps,
  endpoints: propEndpoints,
  rooms: propRooms,
  primaryRobot,
  primaryRobotSnapshot,
  primaryRobotBattery,
  primaryBatteryPolicy,
  authToken,
  userRole,
  accountScopeKey,
  onPatrolStateChanged,
  onOpenStaffPatrol,
}) => {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sheetHeight = Math.max(
    420,
    Math.min(windowHeight * 0.88, windowHeight - Math.max(insets.top + 14, 36))
  );
  const isAdmin = String(userRole || '').toUpperCase() === 'ADMIN';
  const [tab, setTab] = useState<ModalTab>(initialTab);

  // Catalog & runtime data
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [robots, setRobots] = useState<RobotDto[]>([]);
  const [workflows, setWorkflows] = useState<PublishedWorkflowSummaryResponse[]>([]);
  const [groups, setGroups] = useState<EndpointGroupResponse[]>([]);
  const [groupMembers, setGroupMembers] = useState<EndpointGroupMemberResponse[]>([]);
  const [schedules, setSchedules] = useState<ScheduleResponse[]>([]);
  const [patrolJobs, setPatrolJobs] = useState<JobResponse[]>([]);

  // Selected robot telemetry & battery policy
  const [selectedRobotSnapshot, setSelectedRobotSnapshot] =
    useState<RobotSnapshotResponse | null>(primaryRobotSnapshot);
  const [batteryPolicy, setBatteryPolicy] = useState<RobotBatteryPolicyStatus | null>(
    primaryBatteryPolicy ?? null
  );
  const [chargers, setChargers] = useState<RobotChargerDto[]>([]);
  const [returningToCharger, setReturningToCharger] = useState(false);

  // Setup draft state
  const defaultFuture = useMemo(() => new Date(Date.now() + 30 * 60_000), []);
  const [mapId, setMapId] = useState<string>(activeMap?.mapId || '');
  const [robotId, setRobotId] = useState<string>(primaryRobot?.robotId || '');
  const [checkpointCount, setCheckpointCount] = useState<number>(3);
  const [checkpoints, setCheckpoints] = useState<PatrolCheckpointDraft[]>(() =>
    Array.from({ length: 3 }, (_, idx) => makeCheckpointDraft(idx))
  );
  const [repeatCount, setRepeatCount] = useState<number>(1);
  const [maxSpeedMps, setMaxSpeedMps] = useState<number>(0.25);
  const [timing, setTiming] = useState<PatrolTimingMode>(() => (isAdmin ? 'ONCE' : 'NOW'));
  const [startsAtText, setStartsAtText] = useState<string>(() =>
    formatLocalInputDateTime(defaultFuture)
  );
  const [intervalMinutesText, setIntervalMinutesText] = useState<string>('60');
  const [cronExpression, setCronExpression] = useState<string>('0 0 7 * * *');
  const [scheduleName, setScheduleName] = useState<string>('');
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState<PatrolSubmissionAttempt | null>(null);
  const submitLockRef = useRef(false);

  // Checkpoint picker modal state
  const [pickerCheckpointKey, setPickerCheckpointKey] = useState<string | null>(null);

  // Schedule action state
  const [busyScheduleId, setBusyScheduleId] = useState<string | null>(null);

  // Live SSE Job monitoring state
  const [monitoredJobId, setMonitoredJobId] = useState<string | null>(null);
  const [monitoredDetail, setMonitoredDetail] = useState<JobDetailResponse | null>(null);
  const [isLoadingJobDetail, setIsLoadingJobDetail] = useState(false);
  const [jobSseConnected, setJobSseConnected] = useState(false);
  const [controlDialog, setControlDialog] = useState<{
    kind: ControlActionKind;
    jobId: string;
  } | null>(null);
  const [controlReason, setControlReason] = useState<string>('');
  const [isSendingControl, setIsSendingControl] = useState(false);

  useEffect(() => {
    if (visible) {
      setTab(initialTab);
      setSubmitError(null);
      setFormErrors([]);
    }
  }, [visible, initialTab]);

  useEffect(() => {
    if (activeMap?.mapId && !mapId) {
      setMapId(activeMap.mapId);
    }
  }, [activeMap?.mapId, mapId]);

  useEffect(() => {
    if (primaryRobot?.robotId && !robotId) {
      setRobotId(primaryRobot.robotId);
    }
  }, [primaryRobot?.robotId, robotId]);

  useEffect(() => {
    if (!visible || !accountScopeKey) return;
    let active = true;
    loadPatrolAttempt(accountScopeKey).then((saved) => {
      if (active) setPendingAttempt(saved);
    });
    return () => {
      active = false;
    };
  }, [visible, accountScopeKey]);

  const persistAttempt = useCallback(
    async (next: PatrolSubmissionAttempt | null) => {
      setPendingAttempt(next);
      await savePatrolAttempt(accountScopeKey, next);
    },
    [accountScopeKey]
  );

  const physicalRobots = useMemo(() => {
    const source = robots.length > 0 ? robots : primaryRobot ? [primaryRobot] : [];
    return source.filter((r) => String(r.model || '').toUpperCase() !== 'VIRTUAL_AI');
  }, [robots, primaryRobot]);

  const loadAllPatrolData = useCallback(async () => {
    if (!authToken) return;
    setIsLoadingCatalog(true);
    setCatalogError(null);

    try {
      const [wfList, robotList, groupList, memberList, scheduleList, jobList] =
        await Promise.all([
          patrolApi.getPublishedPatrolWorkflows().catch(() => []),
          robotApi.getAllRobots().catch(() => (primaryRobot ? [primaryRobot] : [])),
          facilityApi.getAllEndpointGroups().catch(() => []),
          facilityApi.getAllEndpointGroupMembers().catch(() => []),
          scheduleApi.getAllSchedules(undefined, false).catch(() => []),
          dispatchApi.getAllJobs().catch(() => []),
        ]);

      setWorkflows(wfList);
      setRobots(robotList);
      setGroups(groupList);
      setGroupMembers(memberList);

      const patrolWfIds = new Set(wfList.filter(isPatrolWorkflow).map((w) => w.workflowId));
      const filteredSchedules = scheduleList
        .filter(
          (s) =>
            patrolWfIds.has(s.workflowId) ||
            String(s.scheduleCode || '').toUpperCase().startsWith('PATROL_') ||
            Array.isArray(s.inputTemplateJson?.checkpoints)
        )
        .sort((a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(
            String(a.updatedAt || a.createdAt || '')
          )
        );
      setSchedules(filteredSchedules);

      const filteredJobs = jobList
        .filter(
          (j) =>
            (j.workflowId && patrolWfIds.has(j.workflowId)) ||
            Array.isArray(j.inputJson?.checkpoints) ||
            isPatrolJob(j)
        )
        .sort((a, b) =>
          String(b.queuedAt || '').localeCompare(String(a.queuedAt || ''))
        );
      setPatrolJobs(filteredJobs);

      setMonitoredJobId((prev) => {
        if (prev && filteredJobs.some((j) => j.jobId === prev)) return prev;
        const openJob = filteredJobs.find(
          (j) => OPEN_PATROL_JOB_STATUSES.has(j.status) || isPatrolJobStopPending(j)
        );
        return openJob?.jobId || filteredJobs[0]?.jobId || null;
      });
    } catch (err: any) {
      setCatalogError(err?.message || 'Không thể đồng bộ dữ liệu tuần tra từ máy chủ.');
    } finally {
      setIsLoadingCatalog(false);
    }
  }, [authToken, primaryRobot]);

  useEffect(() => {
    if (!visible) return;
    void loadAllPatrolData();
  }, [visible, loadAllPatrolData]);

  // Đồng bộ snapshot, battery-policy và danh sách trạm sạc cho robot đang chọn
  const refreshSelectedRobotStatus = useCallback(
    async (targetRobotId: string) => {
      if (!targetRobotId || !authToken) return;
      const [snap, pol, chg] = await Promise.all([
        robotApi.getRobotSnapshot(targetRobotId).catch(() => null),
        robotApi.getRobotBatteryPolicy(targetRobotId).catch(() => null),
        robotApi.getRobotChargers(targetRobotId).catch(() => []),
      ]);
      if (snap) setSelectedRobotSnapshot(snap);
      if (pol) setBatteryPolicy(pol);
      setChargers(Array.isArray(chg) ? chg : []);
    },
    [authToken]
  );

  useEffect(() => {
    if (!visible || !robotId) return;
    void refreshSelectedRobotStatus(robotId);
    const timer = setInterval(() => {
      void refreshSelectedRobotStatus(robotId);
    }, 10_000);
    return () => clearInterval(timer);
  }, [visible, robotId, refreshSelectedRobotStatus]);

  // Luồng SSE trực tiếp `GET /api/v1/jobs/{jobId}/stream` + REST resync `GET /api/v1/jobs/{jobId}`
  const fetchMonitoredJobDetail = useCallback(async (targetJobId: string) => {
    setIsLoadingJobDetail(true);
    try {
      const detail = await patrolApi.getPatrolJobDetail(targetJobId, true);
      setMonitoredDetail((prev) => pickNewerJobDetail(prev, detail));
    } catch {
      // Giữ chi tiết gần nhất nếu mạng chập chờn
    } finally {
      setIsLoadingJobDetail(false);
    }
  }, []);

  useEffect(() => {
    if (!visible || !monitoredJobId || !authToken) {
      setJobSseConnected(false);
      return;
    }

    void fetchMonitoredJobDetail(monitoredJobId);

    const stream = new JobRealtimeStream({
      jobId: monitoredJobId,
      getBaseUrl: () => apiClient.getBaseUrl(),
      getToken: () => apiClient.getToken() || authToken,
      onConnectionChange: (connected) => setJobSseConnected(connected),
      onResyncNeeded: () => {
        void fetchMonitoredJobDetail(monitoredJobId);
      },
      onUnauthorized: () => apiClient.refreshSession(),
      onJobState: (incoming) => {
        setMonitoredDetail((prev) => pickNewerJobDetail(prev, incoming));
      },
    });
    stream.start();

    return () => {
      stream.dispose();
      setJobSseConnected(false);
    };
  }, [visible, monitoredJobId, authToken, fetchMonitoredJobDetail]);

  const eligibleEndpoints = useMemo(
    () => filterPatrolEndpoints(propEndpoints, mapId),
    [propEndpoints, mapId]
  );

  const eligibleRoomGroups = useMemo(
    () =>
      filterPatrolRoomPairGroups(
        groups,
        groupMembers,
        propEndpoints,
        propRooms,
        mapId
      ),
    [groups, groupMembers, propEndpoints, propRooms, mapId]
  );

  const parkEndpoints = useMemo(
    () =>
      propEndpoints.filter(
        (ep) =>
          ep.mapId === mapId &&
          ep.active !== false &&
          String(ep.endpointType || '').toUpperCase() === 'PARK'
      ),
    [propEndpoints, mapId]
  );

  const publishedCounts = useMemo(
    () => listPublishedTemplateCounts(workflows),
    [workflows]
  );

  const availableCheckpointCounts = useMemo(() => {
    if (isAdmin) return [3, 4, 5, 6, 8, 10];
    return publishedCounts.length > 0 ? publishedCounts : [3];
  }, [isAdmin, publishedCounts]);

  const handleChangeCheckpointCount = (nextCount: number) => {
    const clamped = Math.max(3, Math.min(11, nextCount));
    setCheckpointCount(clamped);
    setCheckpoints((prev) =>
      Array.from({ length: clamped }, (_, idx) => prev[idx] || makeCheckpointDraft(idx))
    );
    setFormErrors([]);
  };

  const handleChangeMap = (nextMapId: string) => {
    setMapId(nextMapId);
    setCheckpoints((prev) =>
      prev.map((cp) => ({
        ...cp,
        endpointId: '',
        endpointGroupId: '',
      }))
    );
    setFormErrors([]);
  };

  const handleAutoFillCheckpoints = () => {
    if (eligibleEndpoints.length === 0 && eligibleRoomGroups.length === 0) {
      Alert.alert(
        'Chưa có điểm khả dụng',
        'Bản đồ này chưa có điểm dừng hoặc nhóm phòng khả dụng để điền tự động.'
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
        const ep = eligibleEndpoints[(idx - eligibleRoomGroups.length) % eligibleEndpoints.length];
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

  const selectedRobot = useMemo(
    () =>
      physicalRobots.find((r) => r.robotId === robotId) ||
      (primaryRobot?.robotId === robotId ? primaryRobot : null),
    [physicalRobots, robotId, primaryRobot]
  );

  const selectedMapObj = useMemo(
    () => availableMaps.find((m) => m.mapId === mapId) || activeMap,
    [availableMaps, mapId, activeMap]
  );

  const immediateReadiness = useMemo(
    () =>
      evaluatePatrolImmediateReadiness(
        selectedRobot,
        selectedRobotSnapshot?.robot?.robotId === robotId ? selectedRobotSnapshot : null,
        batteryPolicy?.robotId === robotId ? batteryPolicy : null,
        mapId
      ),
    [selectedRobot, selectedRobotSnapshot, batteryPolicy, robotId, mapId]
  );

  const applyOnceOffsetMinutes = (minutes: number) => {
    const target = new Date(Date.now() + minutes * 60_000);
    setStartsAtText(formatLocalInputDateTime(target));
    setFormErrors([]);
  };

  const buildCurrentDraft = (): PatrolRunDraft => {
    const parsedMinutes = Math.max(1, Math.round(Number(intervalMinutesText) || 60));
    return {
      mapId,
      robotId,
      checkpointCount,
      checkpoints,
      repeatCount,
      maxSpeedMps,
      timing,
      startsAtIso: parseLocalInputToIso(startsAtText),
      intervalSec: parsedMinutes * 60,
      cronExpression: cronExpression.trim(),
      timezone: 'Asia/Ho_Chi_Minh',
      scheduleName: scheduleName.trim() || undefined,
    };
  };

  const resolveWorkflowIdForCount = async (count: number): Promise<string> => {
    const publishedMatch = pickBestPatrolTemplate(workflows, count);
    if (publishedMatch?.workflowId) {
      return publishedMatch.workflowId;
    }
    if (isAdmin) {
      const prepared = await patrolApi.prepareAdminPatrolTemplate(count);
      if (prepared?.workflowId && prepared.available) {
        return prepared.workflowId;
      }
    }
    throw new Error(
      isAdmin
        ? `Máy chủ chưa khởi tạo được mẫu tuần tra ${count} điểm.`
        : `Trên máy chủ hiện mới xuất bản mẫu ${
            publishedCounts.join(', ') || '3'
          } điểm. Cần tài khoản ADMIN để khởi tạo mẫu ${count} điểm mới.`
    );
  };

  const executeSubmission = async (existingAttempt?: PatrolSubmissionAttempt | null) => {
    if (submitLockRef.current) return;
    setSubmitError(null);
    setSubmitNotice(null);

    let attemptToRun = existingAttempt || pendingAttempt;
    if (!attemptToRun) {
      const draft = buildCurrentDraft();

      // Luồng STAFF phát lệnh tuần tra ngay (qua Navigation Request FIFO được cấp quyền cho STAFF)
      if (!isAdmin && draft.timing === 'NOW') {
        const staffCatalog = buildStaffPatrolCheckpointCatalog({
          activeMap: selectedMapObj || activeMap,
          endpoints: propEndpoints,
          rooms: propRooms,
          endpointGroups: groups,
          groupMembers,
        });

        const pickedOptions: StaffPatrolCheckpointOption[] = [];
        for (const cp of checkpoints) {
          if (cp.targetType === 'group' && cp.endpointGroupId) {
            const grpOpt = staffCatalog.find((o) => o.endpointGroupId === cp.endpointGroupId);
            if (grpOpt) pickedOptions.push(grpOpt);
          } else if (cp.endpointId) {
            const epOpt = staffCatalog.find((o) => o.primaryEndpointId === cp.endpointId);
            if (epOpt) {
              pickedOptions.push(epOpt);
            } else {
              const rawEp = propEndpoints.find((e) => e.endpointId === cp.endpointId);
              if (rawEp) {
                pickedOptions.push({
                  id: rawEp.endpointId,
                  targetMode: 'ENDPOINT',
                  endpointId: rawEp.endpointId,
                  primaryEndpointId: rawEp.endpointId,
                  roomId: null,
                  label: rawEp.endpointName || rawEp.endpointCode,
                  code: rawEp.endpointCode,
                  subtitle: 'Điểm tuần tra',
                  category: 'WAYPOINT',
                  xM: Number(rawEp.xM) || 0,
                  yM: Number(rawEp.yM) || 0,
                  yawRad: Number(rawEp.yawRad) || 0,
                });
              }
            }
          }
        }

        if (pickedOptions.length < 2) {
          setFormErrors(['Hãy chọn ít nhất 2 điểm ghé tuần tra (có thể bấm "Điền nhanh").']);
          return;
        }
        const uniqueCheck = new Set(pickedOptions.map((o) => o.id));
        if (uniqueCheck.size !== pickedOptions.length) {
          setFormErrors(['Các điểm trong cùng 1 vòng tuần tra không được trùng nhau.']);
          return;
        }

        setFormErrors([]);
        submitLockRef.current = true;
        setIsSubmitting(true);
        try {
          const safeRounds = repeatCount <= 0 ? 3 : Math.min(3, Math.max(1, repeatCount));
          const safeSpeed = Math.min(0.35, Math.max(0.15, maxSpeedMps));
          const staffAttempt = prepareStaffPatrolAttempt({
            mapId: draft.mapId,
            checkpoints: pickedOptions.slice(0, 6),
            rounds: safeRounds,
            speedMps: safeSpeed,
            priority: 'normal',
          });
          const res = await submitStaffPatrolAttempt(staffAttempt, dispatchApi);
          await loadAllPatrolData();
          onPatrolStateChanged?.();
          if (res.jobs[0]?.jobId) {
            setMonitoredJobId(res.jobs[0].jobId);
          }
          setSubmitNotice(
            `Đã giao lộ trình tuần tra (${staffAttempt.stops.length} chặng) cho robot! Bạn có thể xem tiến độ và vị trí ngay bên dưới.`
          );
          setTab('live');
        } catch (staffErr: any) {
          setSubmitError(
            staffErr?.message || 'Không thể gửi nhiệm vụ tuần tra. Vui lòng thử lại.'
          );
        } finally {
          submitLockRef.current = false;
          setIsSubmitting(false);
        }
        return;
      }

      const validationErrors = validatePatrolDraft(draft, {
        maps: availableMaps,
        robots: physicalRobots,
        endpoints: propEndpoints,
        groups,
        groupMembers,
        rooms: propRooms,
        workflows,
      });

      if (draft.timing === 'NOW' && !immediateReadiness.ready) {
        validationErrors.push(...immediateReadiness.reasons);
      }

      if (validationErrors.length > 0) {
        setFormErrors([...new Set(validationErrors)]);
        return;
      }
      setFormErrors([]);
    }

    submitLockRef.current = true;
    setIsSubmitting(true);

    try {
      if (!attemptToRun) {
        const draft = buildCurrentDraft();
        const wfId = await resolveWorkflowIdForCount(draft.checkpointCount);
        attemptToRun = preparePatrolAttempt({
          draft,
          workflowId: wfId,
          mapName: selectedMapObj?.mapName,
          navigationSessionId: immediateReadiness.navigationSessionId,
          idempotencyUuid: generatePatrolIdempotencyUuid(),
        });
        await persistAttempt(attemptToRun);
      }

      const outcome = await continuePatrolSubmission(attemptToRun, {
        findJobByKey: patrolApi.findWorkflowJobByIdempotencyKey,
        createJob: patrolApi.createWorkflowJob,
        getScheduleById: (id) => scheduleApi.getScheduleDetail(id, true),
        findScheduleByCode: (code) => scheduleApi.findScheduleByCode(code, true),
        createSchedule: scheduleApi.createSchedule,
        activateSchedule: scheduleApi.activateSchedule,
        onPersistAttempt: persistAttempt,
      });

      await loadAllPatrolData();
      onPatrolStateChanged?.();

      if (outcome.kind === 'job') {
        setMonitoredJobId(outcome.jobId);
        setSubmitNotice(
          outcome.status === 'QUEUED'
            ? 'Đã đưa lượt tuần tra vào hàng đợi (QUEUED). Robot sẽ tự chạy khi hoàn tất việc trước đó.'
            : 'Đã phát lệnh tuần tra thành công. Đang theo dõi trực tiếp qua SSE.'
        );
        setTab('live');
      } else {
        setSubmitNotice('Đã tạo và kích hoạt lịch tuần tra thành công!');
        setScheduleName('');
        setTab('schedules');
      }
    } catch (err: any) {
      if (err?.status === 403) {
        await persistAttempt(null);
        setSubmitError(
          'Máy chủ từ chối quyền (403): Tạo lịch hoặc phát lệnh tuần tra hiện yêu cầu đăng nhập tài khoản Quản trị viên (ADMIN).'
        );
      } else {
        setSubmitError(
          err?.message ||
            'Chưa xác nhận được phản hồi từ máy chủ. Bấm "Kiểm tra lại lượt gửi" để đối soát an toàn không tạo trùng.'
        );
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleToggleSchedule = async (schedule: ScheduleResponse) => {
    if (busyScheduleId) return;
    setBusyScheduleId(schedule.scheduleId);
    try {
      if (schedule.status === 'ACTIVE') {
        await scheduleApi.pauseSchedule(schedule.scheduleId);
      } else {
        await scheduleApi.activateSchedule(schedule.scheduleId);
      }
      await loadAllPatrolData();
      onPatrolStateChanged?.();
    } catch (err: any) {
      Alert.alert(
        'Không thể đổi trạng thái lịch',
        err?.status === 403
          ? 'Tài khoản hiện tại không có quyền thay đổi lịch trình này (yêu cầu người tạo hoặc ADMIN).'
          : err?.message || 'Vui lòng làm mới danh sách và thử lại.'
      );
    } finally {
      setBusyScheduleId(null);
    }
  };

  const handleRetireSchedule = (schedule: ScheduleResponse) => {
    Alert.alert(
      'Kết thúc lịch tuần tra?',
      `Lịch "${schedule.scheduleName}" sẽ ngừng hẳn các lượt chạy tương lai.`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Kết thúc lịch',
          style: 'destructive',
          onPress: async () => {
            setBusyScheduleId(schedule.scheduleId);
            try {
              await scheduleApi.retireSchedule(
                schedule.scheduleId,
                'Kết thúc lịch tuần tra từ ứng dụng di động'
              );
              await loadAllPatrolData();
              onPatrolStateChanged?.();
            } catch (err: any) {
              Alert.alert(
                'Lỗi kết thúc lịch',
                err?.message || 'Không thể kết thúc lịch trình.'
              );
            } finally {
              setBusyScheduleId(null);
            }
          },
        },
      ]
    );
  };

  const handleSubmitJobControl = async () => {
    if (!controlDialog || isSendingControl) return;
    const reason =
      controlReason.trim() ||
      (controlDialog.kind === 'suspend'
        ? 'Tạm dừng tuần tra từ ứng dụng di động'
        : controlDialog.kind === 'resume'
        ? 'Tiếp tục tuần tra từ ứng dụng di động'
        : 'Kết thúc lượt tuần tra từ ứng dụng di động');

    setIsSendingControl(true);
    try {
      if (controlDialog.kind === 'suspend') {
        const next = await patrolApi.suspendPatrolJob(controlDialog.jobId, reason);
        setMonitoredDetail((prev) => pickNewerJobDetail(prev, next));
      } else if (controlDialog.kind === 'resume') {
        const next = await patrolApi.resumePatrolJob(controlDialog.jobId, reason);
        setMonitoredDetail((prev) => pickNewerJobDetail(prev, next));
      } else {
        const targetJob =
          currentMonitoredDetail?.job?.jobId === controlDialog.jobId
            ? currentMonitoredDetail.job
            : patrolJobs.find((item) => item.jobId === controlDialog.jobId);
        if (!isAdmin && targetJob?.serviceRequestId) {
          await dispatchApi.cancelServiceRequest(targetJob.serviceRequestId, reason);
        } else {
          await patrolApi.cancelPatrolJob(controlDialog.jobId, reason);
        }
        await fetchMonitoredJobDetail(controlDialog.jobId);
      }
      setControlDialog(null);
      setControlReason('');
      await loadAllPatrolData();
      onPatrolStateChanged?.();
    } catch (err: any) {
      Alert.alert(
        'Thao tác chưa thành công',
        err?.status === 403
          ? 'Máy chủ yêu cầu quyền ADMIN để điều khiển trực tiếp lượt tuần tra này.'
          : err?.message || 'Vui lòng kiểm tra trạng thái mới nhất của robot.'
      );
    } finally {
      setIsSendingControl(false);
    }
  };

  const handleReturnToCharger = (chargerEndpointId?: string) => {
    if (!robotId || returningToCharger) return;
    Alert.alert(
      'Đưa robot về trạm sạc?',
      'Robot sẽ được điều phối quay về điểm trạm sạc đã cấu hình trên bản đồ.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Về trạm sạc ngay',
          onPress: async () => {
            setReturningToCharger(true);
            try {
              const updated = await robotApi.returnRobotToCharger(robotId, chargerEndpointId);
              setBatteryPolicy(updated);
              await loadAllPatrolData();
              onPatrolStateChanged?.();
              Alert.alert('Đã gửi lệnh', 'Đã phát lệnh đưa robot quay về trạm sạc.');
            } catch (err: any) {
              Alert.alert(
                'Không thể gọi về trạm sạc',
                err?.status === 403
                  ? 'Thao tác đưa robot về trạm sạc thủ công yêu cầu quyền ADMIN.'
                  : err?.message || 'Kiểm tra điểm sạc CHARGER trên bản đồ và trạng thái robot.'
              );
            } finally {
              setReturningToCharger(false);
            }
          },
        },
      ]
    );
  };

  const activeSchedules = useMemo(
    () => schedules.filter((s) => s.status === 'ACTIVE' || s.status === 'PAUSED'),
    [schedules]
  );

  const batteryDisplay = useMemo(
    () =>
      formatRobotBatteryDisplay(
        selectedRobot?.robotId === primaryRobot?.robotId ? primaryRobotBattery : null,
        selectedRobot
      ),
    [selectedRobot, primaryRobot?.robotId, primaryRobotBattery]
  );

  const batteryPolicyInfo = useMemo(
    () => formatBatteryPolicySummary(batteryPolicy, batteryDisplay.normalized.percent),
    [batteryPolicy, batteryDisplay.normalized.percent]
  );

  const currentMonitoredDetail =
    monitoredDetail?.job?.jobId === monitoredJobId ? monitoredDetail : null;

  const monitoredCheckpoints = useMemo(
    () =>
      extractPatrolJobCheckpoints(currentMonitoredDetail, propEndpoints, groups),
    [currentMonitoredDetail, propEndpoints, groups]
  );

  const monitoredHolds = useMemo(
    () => summarizePatrolHolds(currentMonitoredDetail?.patrol),
    [currentMonitoredDetail?.patrol]
  );

  const pickerCheckpoint = useMemo(
    () => checkpoints.find((cp) => cp.key === pickerCheckpointKey) || null,
    [checkpoints, pickerCheckpointKey]
  );

  const resolveCheckpointDisplayLabel = (cp: PatrolCheckpointDraft): string => {
    if (cp.targetType === 'group' || cp.endpointGroupId) {
      const found = eligibleRoomGroups.find(
        (g) => g.group.endpointGroupId === cp.endpointGroupId
      );
      if (found) return found.label;
      const rawGroup = groups.find((g) => g.endpointGroupId === cp.endpointGroupId);
      return rawGroup?.groupName || 'Chọn nhóm điểm phòng (Chính → Dự phòng)';
    }
    if (cp.endpointId) {
      const ep = propEndpoints.find((e) => e.endpointId === cp.endpointId);
      if (ep) {
        const isPark = String(ep.endpointType || '').toUpperCase() === 'PARK';
        return `${ep.endpointName || ep.endpointCode}${isPark ? ' · PARK' : ''}`;
      }
    }
    return 'Chạm để chọn điểm ghé tuần tra';
  };

  return (
    <SwipeableOverlaySheet
      visible={visible}
      onClose={onClose}
      dismissEnabled={
        !isSubmitting && !returningToCharger && !pickerCheckpoint && !controlDialog
      }
      variant="bottom"
      backdropColor="rgba(15, 23, 42, 0.58)"
      showHandle={false}
      keyboardAvoiding
      wrapperStyle={[styles.sheetWrapper, { height: sheetHeight }]}
      sheetStyle={styles.sheet}
    >
      {({ onScroll, headerPanHandlers, requestDismiss }) => (
        <>
          {/* HERO HEADER — Kéo xuống để đóng trực tiếp */}
          <View {...headerPanHandlers} style={styles.heroHeader}>
            <View style={styles.heroDragHandleWrap}>
              <View style={styles.heroDragPill} />
            </View>
            <View style={styles.heroTopRow}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.heroEyebrow} numberOfLines={1}>
                  ĐIỀU PHỐI TỰ ĐỘNG · PATROL & CHARGER
                </Text>
                <Text style={styles.heroTitle} numberOfLines={1}>
                  Tuần tra & Lịch trình Robot
                </Text>
              </View>
              <View style={styles.heroHeaderBtns}>
                <TouchableOpacity
                  style={styles.headerIconBtn}
                  onPress={() => void loadAllPatrolData()}
                  disabled={isLoadingCatalog}
                >
                  {isLoadingCatalog ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <RefreshCw size={17} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
                <TouchableOpacity style={styles.headerIconBtn} onPress={requestDismiss}>
                  <X size={19} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.heroPillsRow}>
              <View style={styles.heroInfoPill}>
                <Text style={styles.heroInfoPillText}>
                  🤖{' '}
                  {selectedRobot?.robotName && selectedRobot.robotName !== 'string'
                    ? selectedRobot.robotName
                    : selectedRobot?.robotCode || 'Chưa chọn robot'}
                </Text>
              </View>
              <View style={styles.heroInfoPill}>
                <Text style={styles.heroInfoPillText}>🔋 {batteryDisplay.badgeText}</Text>
              </View>
              <View
                style={[
                  styles.heroInfoPill,
                  isAdmin ? styles.heroRoleAdminPill : styles.heroRoleStaffPill,
                ]}
              >
                <Text style={styles.heroInfoPillText}>
                  {isAdmin ? 'ADMIN · Toàn quyền' : 'STAFF · Giao tuần tra'}
                </Text>
              </View>
            </View>
          </View>

          {/* SEGMENTED TABS */}
          <View {...headerPanHandlers} style={styles.tabBar}>
            <TouchableOpacity
              style={[styles.tabItem, tab === 'setup' && styles.tabItemActive]}
              onPress={() => setTab('setup')}
              activeOpacity={0.8}
            >
              <Plus size={14} color={tab === 'setup' ? '#FFFFFF' : Colors.textSecondary} />
              <Text
                style={[styles.tabText, tab === 'setup' && styles.tabTextActive]}
                numberOfLines={1}
              >
                Thiết lập
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, tab === 'schedules' && styles.tabItemActive]}
              onPress={() => setTab('schedules')}
              activeOpacity={0.8}
            >
              <Clock
                size={14}
                color={tab === 'schedules' ? '#FFFFFF' : Colors.textSecondary}
              />
              <Text
                style={[styles.tabText, tab === 'schedules' && styles.tabTextActive]}
                numberOfLines={1}
              >
                Lịch đặt ({activeSchedules.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, tab === 'live' && styles.tabItemActive]}
              onPress={() => setTab('live')}
              activeOpacity={0.8}
            >
              <ClipboardList
                size={14}
                color={tab === 'live' ? '#FFFFFF' : Colors.textSecondary}
              />
              <Text
                style={[styles.tabText, tab === 'live' && styles.tabTextActive]}
                numberOfLines={1}
              >
                Tiến trình & Pin
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={[
              styles.bodyContent,
              { paddingBottom: Math.max(insets.bottom + 24, 34) },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
              {catalogError ? (
                <View style={styles.errorBanner}>
                  <AlertCircle size={16} color="#B91C1C" />
                  <Text style={styles.errorBannerText}>{catalogError}</Text>
                </View>
              ) : null}

              {submitNotice ? (
                <View style={styles.successBanner}>
                  <CheckCircle2 size={16} color="#15803D" />
                  <Text style={styles.successBannerText}>{submitNotice}</Text>
                </View>
              ) : null}

              {/* =========================================================
                  TAB 1: THIẾT LẬP LỊCH TUẦN TRA HOẶC CHẠY NGAY
              ========================================================= */}
              {tab === 'setup' && (
                <>
                  {!isAdmin && (
                    <View style={styles.roleInfoCard}>
                      <ShieldCheck size={17} color="#0369A1" style={{ marginTop: 2 }} />
                      <View style={{ flex: 1, gap: 8 }}>
                        <Text style={styles.roleInfoText}>
                          Nhân viên (<Text style={{ fontWeight: '700' }}>STAFF</Text>) có thể chọn{' '}
                          <Text style={{ fontWeight: '700' }}>⚡ Chạy ngay</Text> để giao lộ trình
                          tuần tra vào hàng đợi robot ngay tại đây, hoặc mở bảng Tuần tra gọn nhanh
                          kèm bản đồ trực tiếp. (Đặt lịch hẹn giờ định kỳ dành cho ADMIN).
                        </Text>
                        {onOpenStaffPatrol && (
                          <TouchableOpacity
                            style={styles.openStaffWorkspaceBtn}
                            onPress={onOpenStaffPatrol}
                            activeOpacity={0.85}
                          >
                            <Navigation size={14} color="#FFFFFF" />
                            <Text style={styles.openStaffWorkspaceText}>
                              Mở Giao tuần tra & Bản đồ gọn nhanh
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  )}

                  {pendingAttempt && (
                    <View style={styles.pendingBanner}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.pendingTitle}>
                          Đang giữ yêu cầu chống tạo trùng ({pendingAttempt.key.slice(0, 16)}…)
                        </Text>
                        <Text style={styles.pendingDesc}>
                          Bấm kiểm tra lại để đối soát qua Idempotency-Key / mã lịch mà không sinh
                          thêm bản ghi trùng.
                        </Text>
                      </View>
                      <View style={styles.pendingBtnRow}>
                        <TouchableOpacity
                          style={styles.pendingRetryBtn}
                          onPress={() => void executeSubmission(pendingAttempt)}
                          disabled={isSubmitting}
                        >
                          <Text style={styles.pendingRetryText}>Kiểm tra lại</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.pendingClearBtn}
                          onPress={() => void persistAttempt(null)}
                          disabled={isSubmitting}
                        >
                          <Text style={styles.pendingClearText}>Xóa nháp</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* BƯỚC 1: BẢN ĐỒ & ROBOT */}
                  <View style={styles.card}>
                    <Text style={styles.sectionLabel}>1 · BẢN ĐỒ & ROBOT THỰC HIỆN</Text>

                    <Text style={styles.fieldCaption}>Bản đồ hoạt động</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.horizontalPills}
                    >
                      {availableMaps.map((m) => {
                        const selected = m.mapId === mapId;
                        return (
                          <TouchableOpacity
                            key={m.mapId}
                            style={[styles.choicePill, selected && styles.choicePillSelected]}
                            onPress={() => handleChangeMap(m.mapId)}
                          >
                            <Text
                              style={[
                                styles.choicePillText,
                                selected && styles.choicePillTextSelected,
                              ]}
                            >
                              🗺️ {m.mapName}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>

                    <Text style={[styles.fieldCaption, { marginTop: 12 }]}>Robot tuần tra</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.horizontalPills}
                    >
                      {physicalRobots.map((r) => {
                        const selected = r.robotId === robotId;
                        return (
                          <TouchableOpacity
                            key={r.robotId}
                            style={[styles.choicePill, selected && styles.choicePillSelected]}
                            onPress={() => setRobotId(r.robotId)}
                          >
                            <Text
                              style={[
                                styles.choicePillText,
                                selected && styles.choicePillTextSelected,
                              ]}
                            >
                              🤖 {r.robotName && r.robotName !== 'string' ? r.robotName : r.robotCode}{' '}
                              · {r.status}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>

                  {/* BƯỚC 2: SỐ ĐIỂM & LỘ TRÌNH GHÉ (HỖ TRỢ NÉ CỬA ĐÓNG) */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderBetween}>
                      <Text style={styles.sectionLabel}>
                        2 · LỘ TRÌNH TUẦN TRA ({checkpointCount} ĐIỂM)
                      </Text>
                      <TouchableOpacity
                        style={styles.quickFillBtn}
                        onPress={handleAutoFillCheckpoints}
                      >
                        <SlidersHorizontal size={13} color={Colors.primaryDark} />
                        <Text style={styles.quickFillText}>Điền nhanh</Text>
                      </TouchableOpacity>
                    </View>

                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.horizontalPills}
                    >
                      {availableCheckpointCounts.map((cnt) => {
                        const selected = cnt === checkpointCount;
                        return (
                          <TouchableOpacity
                            key={cnt}
                            style={[styles.countChip, selected && styles.countChipSelected]}
                            onPress={() => handleChangeCheckpointCount(cnt)}
                          >
                            <Text
                              style={[
                                styles.countChipText,
                                selected && styles.countChipTextSelected,
                              ]}
                            >
                              {cnt} điểm
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>

                    {eligibleRoomGroups.length > 0 && (
                      <View style={styles.groupHintStrip}>
                        <ShieldCheck size={14} color="#0F766E" />
                        <Text style={styles.groupHintText}>
                          Có {eligibleRoomGroups.length} nhóm điểm phòng hỗ trợ tự chuyển sang điểm
                          dự phòng khi cửa đóng / vướng đường.
                        </Text>
                      </View>
                    )}

                    <View style={styles.checkpointList}>
                      {checkpoints.map((cp, idx) => {
                        const isSelected = Boolean(cp.endpointId || cp.endpointGroupId);
                        const isGroupMode = cp.targetType === 'group';
                        return (
                          <View key={cp.key} style={styles.checkpointRow}>
                            <View style={styles.checkpointIndexCircle}>
                              <Text style={styles.checkpointIndexText}>{idx + 1}</Text>
                            </View>

                            <View style={{ flex: 1 }}>
                              {eligibleRoomGroups.length > 0 && (
                                <View style={styles.modeMiniRow}>
                                  <TouchableOpacity
                                    style={[
                                      styles.modeMiniPill,
                                      !isGroupMode && styles.modeMiniPillActive,
                                    ]}
                                    onPress={() =>
                                      setCheckpoints((prev) =>
                                        prev.map((item) =>
                                          item.key === cp.key
                                            ? {
                                                ...item,
                                                targetType: 'endpoint',
                                                endpointGroupId: '',
                                              }
                                            : item
                                        )
                                      )
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.modeMiniText,
                                        !isGroupMode && styles.modeMiniTextActive,
                                      ]}
                                    >
                                      Điểm đơn
                                    </Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    style={[
                                      styles.modeMiniPill,
                                      isGroupMode && styles.modeMiniPillActive,
                                    ]}
                                    onPress={() =>
                                      setCheckpoints((prev) =>
                                        prev.map((item) =>
                                          item.key === cp.key
                                            ? {
                                                ...item,
                                                targetType: 'group',
                                                endpointId: '',
                                              }
                                            : item
                                        )
                                      )
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.modeMiniText,
                                        isGroupMode && styles.modeMiniTextActive,
                                      ]}
                                    >
                                      Nhóm phòng · Né cửa đóng
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              )}

                              <TouchableOpacity
                                style={[
                                  styles.checkpointSelectBox,
                                  isSelected && styles.checkpointSelectBoxFilled,
                                ]}
                                onPress={() => setPickerCheckpointKey(cp.key)}
                                activeOpacity={0.75}
                              >
                                <MapPin
                                  size={14}
                                  color={isSelected ? Colors.primaryDark : Colors.textMuted}
                                />
                                <Text
                                  style={[
                                    styles.checkpointSelectText,
                                    !isSelected && { color: Colors.textMuted },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {resolveCheckpointDisplayLabel(cp)}
                                </Text>
                                <ChevronRight size={15} color={Colors.textMuted} />
                              </TouchableOpacity>
                            </View>

                            <View style={styles.reorderCol}>
                              <TouchableOpacity
                                style={styles.reorderBtn}
                                disabled={idx === 0}
                                onPress={() => handleMoveCheckpoint(idx, -1)}
                              >
                                <ChevronUp
                                  size={14}
                                  color={idx === 0 ? '#CBD5E1' : Colors.textSecondary}
                                />
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.reorderBtn}
                                disabled={idx === checkpoints.length - 1}
                                onPress={() => handleMoveCheckpoint(idx, 1)}
                              >
                                <ChevronDown
                                  size={14}
                                  color={
                                    idx === checkpoints.length - 1
                                      ? '#CBD5E1'
                                      : Colors.textSecondary
                                  }
                                />
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>

                  {/* BƯỚC 3: VÒNG LẶP, TỐC ĐỘ & LỊCH CHẠY */}
                  <View style={styles.card}>
                    <Text style={styles.sectionLabel}>3 · CHẾ ĐỘ VÒNG LẶP & LỊCH CHẠY</Text>

                    <Text style={styles.fieldCaption}>Số vòng tuần tra mỗi lượt</Text>
                    <View style={styles.wrapPills}>
                      {[
                        { label: '1 vòng', value: 1 },
                        { label: '2 vòng', value: 2 },
                        { label: '3 vòng', value: 3 },
                        { label: '5 vòng', value: 5 },
                        { label: 'Liên tục', value: 0 },
                      ].map((opt) => {
                        const active = repeatCount === opt.value;
                        return (
                          <TouchableOpacity
                            key={opt.value}
                            style={[styles.smallPill, active && styles.smallPillActive]}
                            onPress={() => setRepeatCount(opt.value)}
                          >
                            <Text
                              style={[styles.smallPillText, active && styles.smallPillTextActive]}
                            >
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    <Text style={[styles.fieldCaption, { marginTop: 12 }]}>Tốc độ di chuyển</Text>
                    <View style={styles.wrapPills}>
                      {[
                        { label: '0.20 m/s · Êm', value: 0.2 },
                        { label: '0.25 m/s · Chuẩn', value: 0.25 },
                        { label: '0.35 m/s · Nhanh', value: 0.35 },
                      ].map((opt) => {
                        const active = Math.abs(maxSpeedMps - opt.value) < 0.005;
                        return (
                          <TouchableOpacity
                            key={opt.value}
                            style={[styles.smallPill, active && styles.smallPillActive]}
                            onPress={() => setMaxSpeedMps(opt.value)}
                          >
                            <Text
                              style={[styles.smallPillText, active && styles.smallPillTextActive]}
                            >
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    <Text style={[styles.fieldCaption, { marginTop: 14 }]}>
                      Hình thức kích hoạt
                    </Text>
                    <View style={styles.timingModeGrid}>
                      {(
                        [
                          { id: 'NOW', label: '⚡ Chạy ngay' },
                          { id: 'ONCE', label: '🕒 Hẹn 1 lần' },
                          { id: 'INTERVAL', label: '🔁 Định kỳ' },
                          { id: 'CRON', label: '📅 Hằng ngày' },
                        ] as const
                      ).map((m) => {
                        const active = timing === m.id;
                        return (
                          <TouchableOpacity
                            key={m.id}
                            style={[styles.timingCard, active && styles.timingCardActive]}
                            onPress={() => {
                              setTiming(m.id);
                              setFormErrors([]);
                            }}
                          >
                            <Text
                              style={[
                                styles.timingCardText,
                                active && styles.timingCardTextActive,
                              ]}
                            >
                              {m.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {timing === 'NOW' ? (
                      !isAdmin ? (
                        <View style={[styles.readinessBox, styles.readinessBoxReady]}>
                          <Text style={[styles.readinessTitle, { color: '#166534' }]}>
                            ✓ Chế độ Nhân viên: Tự động đưa lộ trình vào hàng đợi Robot (FIFO)
                          </Text>
                          <Text style={[styles.readinessReason, { color: '#15803D' }]}>
                            • Kể cả khi robot đang bận, robot sẽ tự lần lượt đi qua từng điểm tuần
                            tra và cập nhật vị trí trực tiếp trên bản đồ.
                          </Text>
                        </View>
                      ) : (
                      <View
                        style={[
                          styles.readinessBox,
                          immediateReadiness.ready
                            ? styles.readinessBoxReady
                            : styles.readinessBoxWarn,
                        ]}
                      >
                        <Text
                          style={[
                            styles.readinessTitle,
                            { color: immediateReadiness.ready ? '#166534' : '#92400E' },
                          ]}
                        >
                          {immediateReadiness.ready
                            ? '✓ Robot sẵn sàng chạy ngay hoặc vào hàng đợi (QUEUED)'
                            : 'Điều kiện chạy trực tiếp chưa đủ (Có thể chuyển sang Đặt lịch)'}
                        </Text>
                        {!immediateReadiness.ready &&
                          immediateReadiness.reasons.map((r, i) => (
                            <Text key={i} style={styles.readinessReason}>
                              • {r}
                            </Text>
                          ))}
                      </View>
                      )
                    ) : (
                      <View style={styles.scheduleSubForm}>
                        {timing === 'ONCE' && (
                          <>
                            <Text style={styles.fieldCaption}>Chọn nhanh mốc bắt đầu</Text>
                            <View style={styles.wrapPills}>
                              {ONCE_OFFSET_PRESETS_MIN.map((p) => (
                                <TouchableOpacity
                                  key={p.minutes}
                                  style={styles.presetChip}
                                  onPress={() => applyOnceOffsetMinutes(p.minutes)}
                                >
                                  <Text style={styles.presetChipText}>{p.label}</Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                          </>
                        )}

                        {timing === 'INTERVAL' && (
                          <>
                            <Text style={styles.fieldCaption}>Chu kỳ lặp lại</Text>
                            <View style={styles.wrapPills}>
                              {INTERVAL_PRESETS_SEC.map((p) => {
                                const mins = String(p.seconds / 60);
                                const active = intervalMinutesText.trim() === mins;
                                return (
                                  <TouchableOpacity
                                    key={p.seconds}
                                    style={[styles.smallPill, active && styles.smallPillActive]}
                                    onPress={() => setIntervalMinutesText(mins)}
                                  >
                                    <Text
                                      style={[
                                        styles.smallPillText,
                                        active && styles.smallPillTextActive,
                                      ]}
                                    >
                                      Mỗi {p.label}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                            <Text style={[styles.fieldCaption, { marginTop: 8 }]}>
                              Số phút lặp lại (tối thiểu 1 phút)
                            </Text>
                            <TextInput
                              style={styles.textInput}
                              value={intervalMinutesText}
                              onChangeText={setIntervalMinutesText}
                              keyboardType="number-pad"
                              placeholder="Ví dụ: 60"
                            />
                          </>
                        )}

                        {timing === 'CRON' && (
                          <>
                            <Text style={styles.fieldCaption}>Khung giờ cố định mỗi ngày</Text>
                            <View style={styles.wrapPills}>
                              {DAILY_CRON_PRESETS.map((p) => {
                                const active = cronExpression.trim() === p.cron;
                                return (
                                  <TouchableOpacity
                                    key={p.id}
                                    style={[styles.smallPill, active && styles.smallPillActive]}
                                    onPress={() => setCronExpression(p.cron)}
                                  >
                                    <Text
                                      style={[
                                        styles.smallPillText,
                                        active && styles.smallPillTextActive,
                                      ]}
                                    >
                                      {p.label}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                            <Text style={[styles.fieldCaption, { marginTop: 8 }]}>
                              Biểu thức Cron 6 trường (giây phút giờ ngày tháng thứ)
                            </Text>
                            <TextInput
                              style={styles.textInput}
                              value={cronExpression}
                              onChangeText={setCronExpression}
                              autoCapitalize="none"
                              placeholder="0 0 7 * * *"
                            />
                          </>
                        )}

                        <Text style={[styles.fieldCaption, { marginTop: 10 }]}>
                          Thời điểm bắt đầu hiệu lực (YYYY-MM-DD HH:mm · Asia/Ho_Chi_Minh)
                        </Text>
                        <TextInput
                          style={styles.textInput}
                          value={startsAtText}
                          onChangeText={setStartsAtText}
                          placeholder="2026-11-28 08:00"
                        />

                        <Text style={[styles.fieldCaption, { marginTop: 10 }]}>
                          Tên lịch tuần tra (tùy chọn)
                        </Text>
                        <TextInput
                          style={styles.textInput}
                          value={scheduleName}
                          onChangeText={setScheduleName}
                          placeholder={`Tuần tra ${checkpointCount} điểm · ${
                            selectedMapObj?.mapName || 'Bệnh viện'
                          }`}
                        />
                      </View>
                    )}
                  </View>

                  {formErrors.length > 0 && (
                    <View style={styles.errorBanner}>
                      <AlertCircle size={16} color="#B91C1C" />
                      <View style={{ flex: 1 }}>
                        {formErrors.map((err, i) => (
                          <Text key={i} style={styles.errorBannerText}>
                            • {err}
                          </Text>
                        ))}
                      </View>
                    </View>
                  )}

                  {submitError && (
                    <View style={styles.errorBanner}>
                      <AlertCircle size={16} color="#B91C1C" />
                      <Text style={styles.errorBannerText}>{submitError}</Text>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[styles.primarySubmitBtn, isSubmitting && { opacity: 0.65 }]}
                    onPress={() => void executeSubmission(null)}
                    disabled={isSubmitting}
                    activeOpacity={0.85}
                  >
                    {isSubmitting ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        {timing === 'NOW' ? (
                          <Play size={17} color="#FFFFFF" />
                        ) : (
                          <Clock size={17} color="#FFFFFF" />
                        )}
                        <Text style={styles.primarySubmitText}>
                          {timing === 'NOW'
                            ? 'Phát lệnh tuần tra / Đưa vào hàng đợi'
                            : 'Tạo & Kích hoạt lịch tuần tra'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {/* =========================================================
                  TAB 2: DANH SÁCH LỊCH TUẦN TRA ĐÃ ĐẶT
              ========================================================= */}
              {tab === 'schedules' && (
                <>
                  {activeSchedules.length === 0 ? (
                    <View style={styles.emptyCard}>
                      <Clock size={28} color={Colors.textMuted} />
                      <Text style={styles.emptyTitle}>Chưa có lịch tuần tra đang mở</Text>
                      <Text style={styles.emptyDesc}>
                        Chuyển sang tab Thiết lập để hẹn lịch tuần tra một lần, định kỳ hoặc hằng
                        ngày cho robot.
                      </Text>
                    </View>
                  ) : (
                    activeSchedules.map((sch) => {
                      const isActive = sch.status === 'ACTIVE';
                      const isBusy = busyScheduleId === sch.scheduleId;
                      const inputs = sch.inputTemplateJson || {};
                      const mapName =
                        availableMaps.find((m) => m.mapId === inputs.map_id)?.mapName ||
                        'Bản đồ đã lưu';
                      const rName =
                        physicalRobots.find((r) => r.robotId === sch.robotId)?.robotCode ||
                        'Robot đã gán';
                      const cpLen = Array.isArray(inputs.checkpoints)
                        ? inputs.checkpoints.length
                        : null;

                      return (
                        <View key={sch.scheduleId} style={styles.card}>
                          <View style={styles.cardHeaderBetween}>
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <Text style={styles.scheduleTitleText} numberOfLines={2}>
                                {sch.scheduleName}
                              </Text>
                              <Text style={styles.scheduleMetaLine}>
                                {formatScheduleRecurrenceVi(sch)} · {mapName} · {rName}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.statusBadge,
                                {
                                  backgroundColor: isActive ? '#DCFCE7' : '#FEF3C7',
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

                          <View style={styles.scheduleTimeBox}>
                            <Text style={styles.scheduleTimeItem}>
                              Lượt tiếp theo:{' '}
                              <Text style={{ fontWeight: '700', color: Colors.textPrimary }}>
                                {formatDateTimeVi(sch.nextRunAt || sch.startsAt)}
                              </Text>
                            </Text>
                            {cpLen !== null && (
                              <Text style={styles.scheduleTimeItem}>
                                Cấu hình: {cpLen} điểm ·{' '}
                                {inputs.patrol_repeat_count === 0
                                  ? 'Lặp liên tục'
                                  : `${inputs.patrol_repeat_count ?? 1} vòng`}{' '}
                                · {inputs.max_speed_mps ?? 0.25} m/s
                              </Text>
                            )}
                          </View>

                          <View style={styles.scheduleActionsRow}>
                            <TouchableOpacity
                              style={[
                                styles.scheduleActionBtn,
                                isActive ? styles.btnAmberOutline : styles.btnGreenSolid,
                              ]}
                              disabled={isBusy}
                              onPress={() => void handleToggleSchedule(sch)}
                            >
                              {isBusy ? (
                                <ActivityIndicator
                                  size="small"
                                  color={isActive ? '#92400E' : '#FFFFFF'}
                                />
                              ) : (
                                <>
                                  {isActive ? (
                                    <Pause size={14} color="#92400E" />
                                  ) : (
                                    <Play size={14} color="#FFFFFF" />
                                  )}
                                  <Text
                                    style={[
                                      styles.scheduleActionText,
                                      { color: isActive ? '#92400E' : '#FFFFFF' },
                                    ]}
                                  >
                                    {isActive ? 'Tạm ngừng lịch' : 'Kích hoạt lịch'}
                                  </Text>
                                </>
                              )}
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.scheduleRetireBtn}
                              disabled={isBusy}
                              onPress={() => handleRetireSchedule(sch)}
                            >
                              <Trash2 size={14} color="#B91C1C" />
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })
                  )}
                </>
              )}

              {/* =========================================================
                  TAB 3: TIẾN TRÌNH TRỰC TIẾP (SSE) & CHÍNH SÁCH PIN / SẠC
              ========================================================= */}
              {tab === 'live' && (
                <>
                  {/* PHẦN A: CHÍNH SÁCH PIN <= 10% & TRẠM SẠC / PARK */}
                  <View
                    style={[
                      styles.card,
                      batteryPolicyInfo.isAlert && styles.batteryAlertCardBorder,
                    ]}
                  >
                    <View style={styles.cardHeaderBetween}>
                      <Text style={styles.sectionLabel}>CHÍNH SÁCH PIN & TRẠM SẠC TỰ ĐỘNG</Text>
                      <View
                        style={[
                          styles.statusBadge,
                          {
                            backgroundColor: batteryPolicyInfo.isAlert ? '#FEE2E2' : '#EAF6EC',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusBadgeText,
                            { color: batteryPolicyInfo.isAlert ? '#B91C1C' : '#166534' },
                          ]}
                        >
                          {batteryDisplay.badgeText}
                        </Text>
                      </View>
                    </View>

                    <Text style={styles.batteryHeadline}>{batteryPolicyInfo.headline}</Text>
                    <Text style={styles.batteryDetailText}>{batteryPolicyInfo.detail}</Text>

                    <View style={styles.thresholdRow}>
                      <View style={styles.thresholdChip}>
                        <Text style={styles.thresholdLabel}>Tự hủy chờ & về sạc</Text>
                        <Text style={styles.thresholdVal}>
                          &lt;= {batteryPolicyInfo.lowThreshold}%
                        </Text>
                      </View>
                      <View style={styles.thresholdChip}>
                        <Text style={styles.thresholdLabel}>Pin khẩn cấp</Text>
                        <Text style={styles.thresholdVal}>
                          &lt;= {batteryPolicyInfo.criticalThreshold}%
                        </Text>
                      </View>
                      <View style={styles.thresholdChip}>
                        <Text style={styles.thresholdLabel}>Nhận việc lại</Text>
                        <Text style={styles.thresholdVal}>
                          &gt;= {batteryPolicyInfo.rearmThreshold}%
                        </Text>
                      </View>
                    </View>

                    {(chargers.length > 0 || parkEndpoints.length > 0) && (
                      <View style={styles.facilityMetaBox}>
                        {chargers.length > 0 && (
                          <Text style={styles.facilityMetaLine}>
                            🔌 Trạm sạc (CHARGER):{' '}
                            {chargers.map((c) => c.endpointName || c.endpointCode).join(', ')}
                          </Text>
                        )}
                        {parkEndpoints.length > 0 && (
                          <Text style={styles.facilityMetaLine}>
                            🅿️ Điểm đỗ khởi tạo (PARK):{' '}
                            {parkEndpoints
                              .map((p) => p.endpointName || p.endpointCode)
                              .join(', ')}
                          </Text>
                        )}
                      </View>
                    )}

                    {isAdmin && robotId ? (
                      <TouchableOpacity
                        style={[
                          styles.chargerActionBtn,
                          returningToCharger && { opacity: 0.65 },
                        ]}
                        disabled={returningToCharger}
                        onPress={() => handleReturnToCharger(chargers[0]?.endpointId)}
                      >
                        {returningToCharger ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <RotateCcw size={15} color="#FFFFFF" />
                            <Text style={styles.chargerActionText}>
                              Đưa robot về trạm sạc ngay
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  {/* PHẦN B: TIẾN TRÌNH JOB TUẦN TRA QUA SSE */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderBetween}>
                      <Text style={styles.sectionLabel}>THEO DÕI LƯỢT TUẦN TRA (SSE)</Text>
                      <View
                        style={[
                          styles.ssePill,
                          jobSseConnected ? styles.ssePillLive : styles.ssePillIdle,
                        ]}
                      >
                        <View
                          style={[
                            styles.sseDot,
                            { backgroundColor: jobSseConnected ? '#16A34A' : '#94A3B8' },
                          ]}
                        />
                        <Text style={styles.ssePillText}>
                          {jobSseConnected ? 'LIVE SSE' : 'REST SYNC'}
                        </Text>
                      </View>
                    </View>

                    {patrolJobs.length === 0 ? (
                      <Text style={styles.emptyDesc}>
                        Chưa ghi nhận lượt tuần tra nào trong danh sách hiện tại.
                      </Text>
                    ) : (
                      <>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.horizontalPills}
                        >
                          {patrolJobs.slice(0, 12).map((j) => {
                            const selected = j.jobId === monitoredJobId;
                            const badge = formatPatrolJobStatusVi(j);
                            return (
                              <TouchableOpacity
                                key={j.jobId}
                                style={[
                                  styles.choicePill,
                                  selected && styles.choicePillSelected,
                                ]}
                                onPress={() => setMonitoredJobId(j.jobId)}
                              >
                                <Text
                                  style={[
                                    styles.choicePillText,
                                    selected && styles.choicePillTextSelected,
                                  ]}
                                >
                                  #{j.jobCode || j.jobId.slice(0, 6)} · {badge.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>

                        {isLoadingJobDetail && !currentMonitoredDetail ? (
                          <ActivityIndicator
                            size="small"
                            color={Colors.primaryDark}
                            style={{ marginVertical: 16 }}
                          />
                        ) : currentMonitoredDetail ? (
                          <View style={styles.jobMonitorBox}>
                            {(() => {
                              const j = currentMonitoredDetail.job;
                              const p = currentMonitoredDetail.patrol;
                              const statusBadge = formatPatrolJobStatusVi(j);
                              const stopPending = isPatrolJobStopPending(j);
                              const canSuspend =
                                !stopPending &&
                                !j.cancelRequestedAt &&
                                ['QUEUED', 'ACCEPTED', 'RUNNING'].includes(j.status);
                              const canResume =
                                !stopPending &&
                                !j.cancelRequestedAt &&
                                j.status === 'SUSPENDED' &&
                                (monitoredHolds.hasManualHold || !monitoredHolds.hasExternalHold);
                              const canCancel =
                                !stopPending &&
                                !j.cancelRequestedAt &&
                                OPEN_PATROL_JOB_STATUSES.has(j.status);

                              return (
                                <>
                                  <View style={styles.cardHeaderBetween}>
                                    <View>
                                      <Text style={styles.jobCodeTitle}>
                                        #{j.jobCode || j.jobId.slice(0, 8)}
                                      </Text>
                                      <Text style={styles.scheduleMetaLine}>
                                        {p
                                          ? p.continuous
                                            ? `Vòng ${p.round ?? 1} · Lặp liên tục`
                                            : `Vòng ${p.round ?? 1} / ${p.repeatCount ?? 1}`
                                          : `Tạo lúc ${formatDateTimeVi(j.queuedAt)}`}
                                      </Text>
                                    </View>
                                    <View
                                      style={[
                                        styles.statusBadge,
                                        { backgroundColor: statusBadge.bg },
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.statusBadgeText,
                                          { color: statusBadge.color },
                                        ]}
                                      >
                                        {statusBadge.label}
                                      </Text>
                                    </View>
                                  </View>

                                  {monitoredHolds.labels.length > 0 && (
                                    <View style={styles.holdWarningBox}>
                                      <AlertTriangle size={14} color="#B45309" />
                                      <View style={{ flex: 1 }}>
                                        <Text style={styles.holdWarningTitle}>
                                          Đang nhường ưu tiên: {monitoredHolds.labels.join(' · ')}
                                        </Text>
                                        {monitoredHolds.blockedMessage && (
                                          <Text style={styles.holdWarningSub}>
                                            {monitoredHolds.blockedMessage}
                                          </Text>
                                        )}
                                      </View>
                                    </View>
                                  )}

                                  {monitoredCheckpoints.length > 0 && (
                                    <View style={styles.progressTimeline}>
                                      {monitoredCheckpoints.map((cp) => (
                                        <View key={cp.index} style={styles.progressRow}>
                                          <View
                                            style={[
                                              styles.progressDot,
                                              cp.completed && { backgroundColor: '#16A34A' },
                                              cp.current && { backgroundColor: '#0284C7' },
                                              cp.failed && { backgroundColor: '#DC2626' },
                                            ]}
                                          >
                                            <Text style={styles.progressDotText}>{cp.index}</Text>
                                          </View>
                                          <View style={{ flex: 1 }}>
                                            <Text style={styles.progressLabel} numberOfLines={1}>
                                              {cp.label}
                                            </Text>
                                            <Text style={styles.progressSub}>
                                              {cp.phaseLabel}
                                              {cp.isGroup && cp.resolvedEndpointName
                                                ? ` → Đỗ tại ${cp.resolvedEndpointName}`
                                                : ''}
                                            </Text>
                                          </View>
                                        </View>
                                      ))}
                                    </View>
                                  )}

                                  {(canSuspend || canResume || canCancel) && (
                                    <View style={styles.controlActionRow}>
                                      {canSuspend && (
                                        <TouchableOpacity
                                          style={[
                                            styles.scheduleActionBtn,
                                            styles.btnAmberOutline,
                                          ]}
                                          onPress={() => {
                                            setControlReason('');
                                            setControlDialog({ kind: 'suspend', jobId: j.jobId });
                                          }}
                                        >
                                          <Pause size={14} color="#92400E" />
                                          <Text
                                            style={[
                                              styles.scheduleActionText,
                                              { color: '#92400E' },
                                            ]}
                                          >
                                            Tạm dừng
                                          </Text>
                                        </TouchableOpacity>
                                      )}
                                      {canResume && (
                                        <TouchableOpacity
                                          style={[styles.scheduleActionBtn, styles.btnGreenSolid]}
                                          onPress={() => {
                                            setControlReason('');
                                            setControlDialog({ kind: 'resume', jobId: j.jobId });
                                          }}
                                        >
                                          <Play size={14} color="#FFFFFF" />
                                          <Text
                                            style={[
                                              styles.scheduleActionText,
                                              { color: '#FFFFFF' },
                                            ]}
                                          >
                                            Tiếp tục
                                          </Text>
                                        </TouchableOpacity>
                                      )}
                                      {canCancel && (
                                        <TouchableOpacity
                                          style={styles.cancelJobBtn}
                                          onPress={() => {
                                            setControlReason('');
                                            setControlDialog({ kind: 'cancel', jobId: j.jobId });
                                          }}
                                        >
                                          <Trash2 size={14} color="#B91C1C" />
                                          <Text style={styles.cancelJobText}>Kết thúc</Text>
                                        </TouchableOpacity>
                                      )}
                                    </View>
                                  )}
                                </>
                              );
                            })()}
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                </>
              )}
            </ScrollView>

            {/* MODAL CHỌN ĐIỂM HOẶC NHÓM ĐIỂM PHÒNG */}
            <SwipeableOverlaySheet
              visible={Boolean(pickerCheckpoint)}
              onClose={() => setPickerCheckpointKey(null)}
              variant="bottom"
              backdropColor="rgba(15, 23, 42, 0.55)"
              showHandle
              handleColor="#CBD5E1"
              sheetStyle={[
                styles.subModalCard,
                {
                  borderBottomLeftRadius: 0,
                  borderBottomRightRadius: 0,
                  paddingBottom: Math.max(insets.bottom + 16, 24),
                },
              ]}
            >
              {({ onScroll: onPickerScroll, headerPanHandlers: pickerHeaderHandlers, requestDismiss: dismissPicker }) => (
                <>
                  <View {...pickerHeaderHandlers} style={styles.cardHeaderBetween}>
                    <Text style={styles.subModalTitle}>
                      {pickerCheckpoint?.targetType === 'group'
                        ? 'Chọn nhóm điểm phòng (Né cửa đóng)'
                        : 'Chọn điểm ghé tuần tra'}
                    </Text>
                    <TouchableOpacity onPress={dismissPicker}>
                      <X size={20} color={Colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  <ScrollView
                    style={{ maxHeight: SCREEN_HEIGHT * 0.52 }}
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
                              style={[styles.pickerRow, active && styles.pickerRowSelected]}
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
                              <View style={{ flex: 1 }}>
                                <Text style={styles.pickerRowTitle}>{item.label}</Text>
                                <Text style={styles.pickerRowSub}>
                                  Tự chuyển điểm dự phòng khi vướng cửa đóng · Bán kính{' '}
                                  {item.group.fallbackRadiusM}m
                                </Text>
                              </View>
                              {active && <Check size={18} color={Colors.primaryDark} />}
                            </TouchableOpacity>
                          );
                        })
                      )
                    ) : eligibleEndpoints.length === 0 ? (
                      <Text style={styles.emptyDesc}>
                        Chưa có điểm đến khả dụng trên bản đồ này.
                      </Text>
                    ) : (
                      eligibleEndpoints.map((ep) => {
                        const active = pickerCheckpoint?.endpointId === ep.endpointId;
                        const typeUpper = String(ep.endpointType || 'WAYPOINT').toUpperCase();
                        return (
                          <TouchableOpacity
                            key={ep.endpointId}
                            style={[styles.pickerRow, active && styles.pickerRowSelected]}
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
                            <View style={{ flex: 1 }}>
                              <Text style={styles.pickerRowTitle}>
                                {ep.endpointName || ep.endpointCode}
                              </Text>
                              <Text style={styles.pickerRowSub}>
                                Mã: {ep.endpointCode} · Loại: {typeUpper}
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

            {/* MODAL NHẬP LÝ DO TẠM DỪNG / TIẾP TỤC / KẾT THÚC JOB TUẦN TRA */}
            <SwipeableOverlaySheet
              visible={Boolean(controlDialog)}
              onClose={() => setControlDialog(null)}
              dismissEnabled={!isSendingControl}
              variant="center"
              backdropColor="rgba(15, 23, 42, 0.55)"
              showHandle
              handleColor="#CBD5E1"
              keyboardAvoiding
              sheetStyle={[styles.subModalCard, { paddingTop: 6 }]}
            >
              {({ requestDismiss: dismissControl }) => (
                <>
                  <Text style={styles.subModalTitle}>
                    {controlDialog?.kind === 'suspend'
                      ? 'Tạm dừng lượt tuần tra'
                      : controlDialog?.kind === 'resume'
                      ? 'Tiếp tục lượt tuần tra'
                      : 'Kết thúc lượt tuần tra'}
                  </Text>
                  <Text style={styles.pickerRowSub}>
                    Ghi chú lý do vận hành gửi lên máy chủ:
                  </Text>
                  <TextInput
                    style={[styles.textInput, { marginTop: 10 }]}
                    value={controlReason}
                    onChangeText={setControlReason}
                    placeholder="Nhập lý do (để trống sẽ dùng lý do mặc định)"
                  />
                  <View style={[styles.scheduleActionsRow, { marginTop: 14 }]}>
                    <TouchableOpacity
                      style={[styles.scheduleActionBtn, styles.btnNeutralOutline]}
                      onPress={dismissControl}
                      disabled={isSendingControl}
                    >
                      <Text style={[styles.scheduleActionText, { color: Colors.textSecondary }]}>
                        Đóng
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.scheduleActionBtn,
                        controlDialog?.kind === 'cancel'
                          ? styles.btnDangerSolid
                          : styles.btnGreenSolid,
                      ]}
                      onPress={() => void handleSubmitJobControl()}
                      disabled={isSendingControl}
                    >
                      {isSendingControl ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={[styles.scheduleActionText, { color: '#FFFFFF' }]}>
                          Xác nhận gửi
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </SwipeableOverlaySheet>
        </>
      )}
    </SwipeableOverlaySheet>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'flex-end',
  },
  sheetWrapper: {
    width: '100%',
    maxHeight: SCREEN_HEIGHT * 0.92,
  },
  sheet: {
    flex: 1,
    width: '100%',
    backgroundColor: Colors.background,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
  },
  heroHeader: {
    backgroundColor: Colors.heroSurface,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 14,
  },
  heroDragHandleWrap: {
    alignItems: 'center',
    paddingBottom: 8,
  },
  heroDragPill: {
    width: 40,
    height: 4.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    color: '#7DD3FC',
    letterSpacing: 0.7,
  },
  heroTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
  },
  heroHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  heroInfoPill: {
    backgroundColor: Colors.darkRaised,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  heroRoleAdminPill: {
    backgroundColor: '#15803D',
  },
  heroRoleStaffPill: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroInfoPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 14,
    marginTop: 12,
    marginBottom: 4,
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabItemActive: {
    backgroundColor: Colors.heroSurface,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 34,
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.sm,
  },
  batteryAlertCardBorder: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FFFBFB',
  },
  cardHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  fieldCaption: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  horizontalPills: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  choicePill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#F4F4F5',
    borderWidth: 1,
    borderColor: '#E4E4E7',
  },
  choicePillSelected: {
    backgroundColor: '#E0F2FE',
    borderColor: '#0284C7',
  },
  choicePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  choicePillTextSelected: {
    color: '#0369A1',
  },
  quickFillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  quickFillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  countChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F4F4F5',
  },
  countChipSelected: {
    backgroundColor: Colors.heroSurface,
  },
  countChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  countChipTextSelected: {
    color: '#FFFFFF',
  },
  groupHintStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#CCFBF1',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    marginTop: 10,
  },
  groupHintText: {
    flex: 1,
    fontSize: 11,
    color: '#0F766E',
    fontWeight: '500',
  },
  checkpointList: {
    marginTop: 10,
    gap: 8,
  },
  checkpointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  checkpointIndexCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.heroSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkpointIndexText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modeMiniRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 5,
  },
  modeMiniPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
  },
  modeMiniPillActive: {
    backgroundColor: '#0284C7',
  },
  modeMiniText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#475569',
  },
  modeMiniTextActive: {
    color: '#FFFFFF',
  },
  checkpointSelectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  checkpointSelectBoxFilled: {
    borderColor: '#7DD3FC',
  },
  checkpointSelectText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  reorderCol: {
    gap: 2,
  },
  reorderBtn: {
    padding: 3,
  },
  wrapPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  smallPill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F4F4F5',
    borderWidth: 1,
    borderColor: '#E4E4E7',
  },
  smallPillActive: {
    backgroundColor: Colors.heroSurface,
    borderColor: Colors.heroSurface,
  },
  smallPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  smallPillTextActive: {
    color: '#FFFFFF',
  },
  timingModeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  timingCard: {
    width: '48.4%',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  timingCardActive: {
    backgroundColor: '#E0F2FE',
    borderColor: '#0284C7',
  },
  timingCardText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  timingCardTextActive: {
    color: '#0369A1',
  },
  readinessBox: {
    marginTop: 12,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  readinessBoxReady: {
    backgroundColor: '#EAF6EC',
    borderColor: '#86EFAC',
  },
  readinessBoxWarn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  readinessTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  readinessReason: {
    fontSize: 11,
    color: '#92400E',
    marginTop: 3,
  },
  scheduleSubForm: {
    marginTop: 12,
  },
  presetChip: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0369A1',
  },
  textInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: Colors.textPrimary,
    fontWeight: '500',
  },
  primarySubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.heroSurface,
    paddingVertical: 14,
    borderRadius: 16,
    ...Shadows.button,
  },
  primarySubmitText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  roleInfoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#E0F2FE',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  roleInfoText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: '#0369A1',
  },
  openStaffWorkspaceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: Colors.heroSurface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  openStaffWorkspaceText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pendingBanner: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
    gap: 8,
  },
  pendingTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  pendingDesc: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 2,
  },
  pendingBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pendingRetryBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  pendingRetryText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pendingClearBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  pendingClearText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 11,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#B91C1C',
    lineHeight: 18,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 12,
    padding: 11,
  },
  successBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 8,
  },
  emptyDesc: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },
  scheduleTitleText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  scheduleMetaLine: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  scheduleTimeBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginVertical: 8,
    gap: 3,
  },
  scheduleTimeItem: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  scheduleActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scheduleActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 11,
  },
  btnAmberOutline: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  btnGreenSolid: {
    backgroundColor: '#0F766E',
  },
  btnDangerSolid: {
    backgroundColor: '#DC2626',
  },
  btnNeutralOutline: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  scheduleActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  scheduleRetireBtn: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  batteryHeadline: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  batteryDetailText: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 4,
    lineHeight: 18,
  },
  thresholdRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  thresholdChip: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  thresholdLabel: {
    fontSize: 10,
    color: Colors.textMuted,
    fontWeight: '600',
  },
  thresholdVal: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  facilityMetaBox: {
    marginTop: 10,
    backgroundColor: '#F0F9FF',
    borderRadius: 10,
    padding: 9,
    gap: 4,
  },
  facilityMetaLine: {
    fontSize: 11,
    color: '#0369A1',
    fontWeight: '600',
  },
  chargerActionBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0284C7',
    paddingVertical: 11,
    borderRadius: 12,
  },
  chargerActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  ssePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ssePillLive: {
    backgroundColor: '#DCFCE7',
  },
  ssePillIdle: {
    backgroundColor: '#F1F5F9',
  },
  sseDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  ssePillText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  jobMonitorBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 10,
  },
  jobCodeTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  holdWarningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  holdWarningTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  holdWarningSub: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 2,
  },
  progressTimeline: {
    gap: 8,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
    padding: 9,
    borderRadius: 10,
  },
  progressDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressDotText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  progressLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  progressSub: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  controlActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  cancelJobBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 11,
  },
  cancelJobText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  subModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  subModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
  },
  subModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    borderRadius: 8,
  },
  pickerRowSelected: {
    backgroundColor: '#F0F9FF',
  },
  pickerRowTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  pickerRowSub: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
});
