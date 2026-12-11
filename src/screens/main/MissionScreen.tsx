import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Modal,
  BackHandler,
  Keyboard,
  RefreshControl,
} from 'react-native';
import { Alert } from '../../components/common/AppAlert';
import { RouteProp, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MainTabParamList } from '../../types/navigation';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { deliveryApi, type AuthVerificationPurpose, type DeliveryResponse } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { facilityApi } from '../../api/modules/facility.api';
import { staffApi } from '../../api/modules/staff.api';
import {
  getMissionPollingPlan,
  getMissionTrackingListPollingPlan,
} from '../../api/pollingPolicy';
import {
  EndpointResponse,
  JobResponse,
  MapResponse,
  OnDutyStaffResponse,
  RoomDto,
  ShiftResponse,
  StaffFaceStatusResponse,
  StaffMeResponse,
  UserProfileResponse,
} from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useDeliveryNotificationStore } from '../../store/useDeliveryNotificationStore';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import { StaffOnDutyPicker } from '../../components/staff/StaffOnDutyPicker';
import { DeliveryCancelAction } from '../../components/delivery/DeliveryCancelAction';
import { DeliverySosHandoverCard } from '../../components/delivery/DeliverySosHandoverCard';
import { hasSosHandover } from './deliverySosHandover';

import {
  ScanLine,
  ArrowLeft,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  FileText,
  Plus,
  SlidersHorizontal,
  Check,
  MapPin,
  CheckCircle2,
  X,
  RefreshCw,
  PackageCheck,
  User,
  Camera,
  QrCode,
  Package,
  Bell,
  ShieldCheck,
  AlertCircle,
  UserCheck,
  Clock,
  Compass,
  Truck,
  Trash2,
} from 'lucide-react-native';
import { QRScannerModal } from '../../components/scanning/QRScannerModal';
import { QuantityStepper } from '../../components/common/QuantityStepper';
import { MobileBottomSheet } from '../../components/common/MobileBottomSheet';
import {
  validateQuantity,
  getItemCategoryAndUnit,
} from '../../components/delivery/quantityHelper';
import {
  continueDeliverySubmission,
  deliveryPhase,
  evaluateDeliveryFaceReadiness,
  evaluateFaceAuthRuntimeState,
  expectedDeliveryAccount,
  faceAuthContext,
  getDeliveryStepLabel,
  qrStepFeedback,
  handoffResponse,
  handoffResponseKey,
  isAuthStepCompleted,
  isCurrentStepFaceStage,
  jobAuthenticationMethod,
  loadPairFaceReadiness,
  prepareDeliveryAttempt,
  receiverTimeoutGuidance,
  resolveAuthenticationMethod,
  scanContext,
  selectedRunningStep,
  shouldDiscardAttemptForMethodChange,
  UUID_PATTERN,
  verificationMatches,
  type DeliveryAttempt,
  type DeliveryScanContext,
} from './deliveryHandoff';
import { robotDeliveryProof } from './robotDeliveryProof';
import { loadDeliveryAttempt, saveDeliveryAttempt } from './deliveryAttemptStorage';
import { enrichDeliveryNotificationsWithCatalog } from './deliveryNotifications';
import { isPastCalendarDay } from './deliveryNotificationOrganizer';
import {
  formatJobStatusVi,
  formatPriorityVi,
  formatServiceRequestStatusVi,
  groupDeliveryHistoryByMonthAndDay,
  organizeMissionTrackingFeed,
  resolveDeliveryRequestId,
} from './deliveryQueueHelper';
import { StaffPatrolWorkspace } from '../../components/patrol/StaffPatrolWorkspace';
import {
  aggregatePatrolMissions,
  isPatrolJob,
  type PausedPatrolBatchState,
} from './staffPatrolMissionHelper';
import { loadPausedPatrolBatches } from './staffPatrolStateStorage';

interface JobSnapshot {
  job: JobResponse;
  delivery?: DeliveryResponse;
}

async function loadJobSnapshot(
  jobId: string,
  cachedDelivery?: DeliveryResponse | null
): Promise<JobSnapshot> {
  const job = await dispatchApi.getJobDetail(jobId);
  let delivery =
    cachedDelivery && cachedDelivery.request?.serviceRequestId === job.serviceRequestId
      ? cachedDelivery
      : undefined;
  if (!delivery && job.serviceRequestId) {
    delivery = await deliveryApi.getDeliveryById(job.serviceRequestId);
  }
  if (!delivery || delivery.request.requestType !== 'DELIVERY') throw new Error('Nhiệm vụ này không phải giao hàng trong phạm vi tài khoản.');
  return { job, delivery };
}

const submissionApi = {
  create: deliveryApi.createDeliveryRequest,
  submit: dispatchApi.submitServiceRequest,
  getRequest: dispatchApi.getServiceRequest,
  findJob: async (requestId: string) => {
    const page = await dispatchApi.getJobs({ requestId, size: 1 });
    if (page.content?.[0]) return page.content[0];
    await new Promise((resolve) => setTimeout(resolve, 350));
    const retryPage = await dispatchApi.getJobs({ requestId, size: 1 });
    return retryPage.content?.[0];
  },
};

// ===== Kiểu dữ liệu =====
export type DeliveryAuthMode = 'no_auth' | 'qr' | 'face';

type TaskType =
  | 'dan_benh_nhan'
  | 'ho_tro_chi_duong'
  | 'van_chuyen_tai_lieu'
  | 'van_chuyen_thuoc'
  | 'van_chuyen_mau'
  | 'van_chuyen_vat_tu'
  | 'dieu_robot_sos';

type PriorityLevel = 'high' | 'normal' | 'low';
type MissionSection = 'tracking' | 'create' | 'patrol' | 'detail';
const CREATE_STEPS = ['route', 'auth', 'items', 'review'] as const;
type CreateStep = (typeof CREATE_STEPS)[number];

const MISSION_TABS = [
  { id: 'tracking', label: 'Theo dõi', icon: ClipboardList },
  { id: 'create', label: 'Giao nhận', icon: Plus },
  { id: 'patrol', label: 'Tuần tra', icon: Compass },
] as const;

const AUTH_MODE_OPTIONS = [
  {
    id: 'qr',
    title: 'Xác thực bằng mã QR',
    description: 'Người gửi và người nhận hiển thị mã QR để robot quét.',
    icon: QrCode,
    color: Colors.primaryDark,
    background: Colors.primaryLight,
  },
  {
    id: 'face',
    title: 'Gửi bằng QR · Nhận bằng khuôn mặt',
    description: 'Người nhận cần có ảnh đã duyệt để xác thực trên camera robot.',
    icon: Camera,
    color: Colors.warningText,
    background: Colors.warningSurface,
  },
  {
    id: 'no_auth',
    title: 'Giao tài liệu · Mã QR',
    description: 'Dùng mã QR ở cả điểm lấy và điểm giao. Chọn sẵn loại hàng là tài liệu.',
    icon: FileText,
    color: Colors.primaryDark,
    background: Colors.primaryLight,
  },
] as const;

const PRIORITY_LABELS: Record<PriorityLevel, string> = { low: 'Thấp', normal: 'Bình thường', high: 'Cao' };

const DELIVERY_ITEM_TYPES: { id: TaskType; label: string }[] = [
  { id: 'van_chuyen_tai_lieu', label: 'Tài liệu' },
  { id: 'van_chuyen_thuoc', label: 'Thuốc' },
  { id: 'van_chuyen_mau', label: 'Mẫu máu xét nghiệm' },
  { id: 'van_chuyen_vat_tu', label: 'Vật tư y tế' },
];

const STEP_LABELS: Record<string, string> = {
  MOVE_SENDER: '1. Robot di chuyển đến Điểm lấy hàng (A)',
  AUTH_SENDER: '2. Robot quét mã QR từ điện thoại người gửi (Mở Servo)',
  UNLOCK_SENDER: '3. Robot đang mở khóa Servo ngăn tủ (A)',
  PAYLOAD_SENDER: '4. Đặt hàng vào ngăn tủ & Xác nhận',
  CLOSE_SENDER: '5. Đóng nắp ngăn tủ tại Điểm A',
  LOCK_SENDER: '6. Robot đang khóa Servo ngăn tủ (A)',
  VERIFY_SENDER: '7. Kiểm tra nắp tủ đã khóa chắc (A)',
  MOVE_RECEIVER: '8. Robot vận chuyển đến Điểm nhận hàng (B)',
  AUTH_RECEIVER: '9. Robot quét mã QR từ điện thoại người nhận (Mở Servo)',
  UNLOCK_RECEIVER: '10. Robot đang mở khóa Servo để lấy hàng (B)',
  PAYLOAD_RECEIVER: '11. Lấy hàng khỏi ngăn tủ & Xác nhận',
  CLOSE_RECEIVER: '12. Đóng nắp ngăn tủ tại Điểm B',
  LOCK_RECEIVER: '13. Robot đang khóa lại Servo (B)',
  VERIFY_RECEIVER: '14. Kiểm tra khóa tủ & Hoàn tất giao nhận',
};

export const MissionScreen: React.FC = () => {
  const route = useRoute<RouteProp<MainTabParamList, 'Explore'>>();
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList>>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const [section, setSection] = useState<MissionSection>('tracking');
  const [patrolSubView, setPatrolSubView] = useState<'monitor' | 'create'>('monitor');
  const [patrolViewNonce, setPatrolViewNonce] = useState(0);
  const [createStep, setCreateStep] = useState<CreateStep>('route');
  const [submitIssue, setSubmitIssue] = useState('');
  const createStepIndex = CREATE_STEPS.indexOf(createStep);
  const [showOptions, setShowOptions] = useState(false);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const handledFocusRequest = useRef('');
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppState(next));
    return () => sub.remove();
  }, []);

  const { user, fetchMe } = useAuthStore();
  const [activeAccount, setActiveAccount] = useState<UserProfileResponse | null>(user);
  const currentSenderAccount = activeAccount || user;

  const apiBaseUrl = apiClient.getBaseUrl();
  const scope = `${apiBaseUrl}:${currentSenderAccount?.accountId || ''}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  // Auto-fetch and sync user profile from staffApi / authApi
  useEffect(() => {
    if (user?.accountId) {
      setActiveAccount(user);
    }
  }, [user]);

  useEffect(() => {
    let mounted = true;
    const resolveSender = async () => {
      if (user?.accountId) {
        setActiveAccount(user);
        return;
      }
      try {
        const staffRes = await staffApi.getStaffMe();
        if (mounted && staffRes?.account?.accountId) {
          setActiveAccount(staffRes.account);
          useAuthStore.setState({ user: staffRes.account });
          return;
        }
      } catch {}

      try {
        await fetchMe();
        const me = useAuthStore.getState().user;
        if (mounted && me?.accountId) {
          setActiveAccount(me);
        }
      } catch {}
    };
    void resolveSender();
    return () => { mounted = false; };
  }, [user?.accountId, fetchMe]);

  useEffect(() => {
    scopeRef.current = scope;
    return () => { if (scopeRef.current === scope) scopeRef.current = ''; };
  }, [scope]);

  // ===== State tạo nhiệm vụ =====
  interface SenderDutyRoom {
    shift: ShiftResponse;
    room: RoomDto;
    endpoint: EndpointResponse;
  }

  const staffProfile = useStaffProfileStore((s) => s.staffMe?.staffProfile);

  const [authMode, setAuthMode] = useState<DeliveryAuthMode>('qr');
  const [showAuthGuideDetail, setShowAuthGuideDetail] = useState(false);
  const [showMapSheet, setShowMapSheet] = useState(false);
  const [receiverFaceStatus, setReceiverFaceStatus] = useState<StaffFaceStatusResponse | null>(null);
  const [receiverFaceError, setReceiverFaceError] = useState<string | null>(null);
  const [isLoadingFaceStatus, setIsLoadingFaceStatus] = useState(false);
  const [selectedTasks, setSelectedTasks] = useState<TaskType[]>(['van_chuyen_thuoc']);
  const [itemName, setItemName] = useState('Thuốc theo toa / Vật tư y tế');
  const [quantity, setQuantity] = useState('1');
  const [activeMap, setActiveMap] = useState<MapResponse | null>(null);
  const [availableMaps, setAvailableMaps] = useState<MapResponse[]>([]);
  const [allEndpoints, setAllEndpoints] = useState<EndpointResponse[]>([]);
  const [availableEndpoints, setAvailableEndpoints] = useState<EndpointResponse[]>([]);
  const [rooms, setRooms] = useState<RoomDto[]>([]);

  // Điểm lấy hàng (A): Tự điền theo ca trực của người gửi
  const [senderDutyRooms, setSenderDutyRooms] = useState<SenderDutyRoom[]>([]);
  const [selectedPickupDuty, setSelectedPickupDuty] = useState<SenderDutyRoom | null>(null);
  const [senderDutyReason, setSenderDutyReason] = useState<string | null>(null);
  const [showPickupRoomModal, setShowPickupRoomModal] = useState(false);
  const [pickupEndpoint, setPickupEndpoint] = useState<EndpointResponse | null>(null);

  // Điểm giao hàng (B): Liên kết phòng và nhân viên trực
  const [deliveryRoom, setDeliveryRoom] = useState<RoomDto | null>(null);
  const [deliveryEndpoint, setDeliveryEndpoint] = useState<EndpointResponse | null>(null);
  const [roomDutyWarning, setRoomDutyWarning] = useState<string | null>(null);
  const [isResolvingRoomDuty, setIsResolvingRoomDuty] = useState(false);
  const [showDeliveryRoomModal, setShowDeliveryRoomModal] = useState(false);
  const [isLoadingFacility, setIsLoadingFacility] = useState(false);

  const [receiver, setReceiver] = useState('');
  const [receiverAccountId, setReceiverAccountId] = useState('');
  const [receiverShiftId, setReceiverShiftId] = useState<string | undefined>(undefined);
  const [selectedReceiverStaff, setSelectedReceiverStaff] = useState<OnDutyStaffResponse | null>(null);
  const [useManualReceiver, setUseManualReceiver] = useState(false);
  const [priority, setPriority] = useState<PriorityLevel>('high');
  const [deadline, setDeadline] = useState('');
  const [notes, setNotes] = useState('');

  const [allServerJobs, setAllServerJobs] = useState<JobResponse[]>([]);
  const [recentJobs, setRecentJobs] = useState<JobResponse[]>([]);
  const [senderDeliveries, setSenderDeliveries] = useState<DeliveryResponse[]>([]);
  const [deliveriesMap, setDeliveriesMap] = useState<Record<string, DeliveryResponse>>({});
  const [trackingFilter, setTrackingFilter] = useState<'all' | 'active' | 'history'>('all');
  const [selectedHistoryMonth, setSelectedHistoryMonth] = useState<string>('ALL');
  const [collapsedHistoryMonths, setCollapsedHistoryMonths] = useState<Record<string, boolean>>({});
  const [collapsedHistoryDays, setCollapsedHistoryDays] = useState<Record<string, boolean>>({});
  const [submissionBanner, setSubmissionBanner] = useState<{
    kind: 'queued' | 'running';
    title: string;
    message: string;
    jobId?: string;
    requestId?: string;
    at: number;
  } | null>(null);
  const [cancellingRequestId, setCancellingRequestId] = useState<string | null>(null);
  const rawDeliveryNotifications = useDeliveryNotificationStore((s) => s.notifications);
  const notificationJobsById = useDeliveryNotificationStore((s) => s.jobsById);
  const notificationDeliveriesByRequestId = useDeliveryNotificationStore(
    (s) => s.deliveriesByRequestId
  );
  const syncDeliveryNotifications = useDeliveryNotificationStore((s) => s.syncNow);
  const [snapshot, setSnapshot] = useState<JobSnapshot | null>(null);
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [jobsError, setJobsError] = useState('');
  const [jobError, setJobError] = useState('');
  const [attemptError, setAttemptError] = useState('');
  const [isSendingStepResponse, setIsSendingStepResponse] = useState(false);
  const [respondedStepId, setRespondedStepId] = useState('');
  const [scan, setScan] = useState<DeliveryScanContext | null>(null);
  const [recentQrVerified, setRecentQrVerified] = useState<{
    jobId: string;
    purpose: AuthVerificationPurpose;
    at: number;
  } | null>(null);
  const [recentFaceVerified, setRecentFaceVerified] = useState<{
    jobId: string;
    purpose: AuthVerificationPurpose;
    at: number;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingDeliveryLabel, setPendingDeliveryLabel] = useState('');
  const [attemptReady, setAttemptReady] = useState(false);
  const selectedJobId = useRef<string | null>(null);
  const jobReadRevision = useRef(0);
  const faceStatusReqIdRef = useRef(0);
  const roomDutyRequestId = useRef(0);
  const editedItem = useRef(false);
  const submitCheckInFlight = useRef(false);
  const stepInFlight = useRef(false);
  const submitInFlight = useRef(false);
  const attemptRef = useRef<DeliveryAttempt | null>(null);
  const trackingScrollOffset = useRef(0);
  const handoffScrollRef = useRef<React.ElementRef<typeof ScrollView> | null>(null);
  const handoffCardYRef = useRef<number>(0);
  const handoffActionOffsetYRef = useRef<number>(0);
  const deliveriesMapRef = useRef<Record<string, DeliveryResponse>>({});
  const recentJobsRef = useRef<JobResponse[]>([]);
  const snapshotRef = useRef<JobSnapshot | null>(null);
  const loadRecentJobsRef = useRef<((preferredJobId?: string, opts?: { silent?: boolean }) => Promise<void>) | null>(null);
  const wasMissionPollingRef = useRef(false);
  const prevIsFocusedRef = useRef(isFocused);
  const prevAppStateRef = useRef<AppStateStatus>(appState);

  useEffect(() => {
    deliveriesMapRef.current = deliveriesMap;
  }, [deliveriesMap]);
  useEffect(() => {
    recentJobsRef.current = recentJobs;
  }, [recentJobs]);
  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const activeJob = snapshot?.job || null;

  const scrollToHandoffControls = useCallback(() => {
    setTimeout(() => {
      const y = Math.max(0, handoffCardYRef.current + handoffActionOffsetYRef.current - 16);
      handoffScrollRef.current?.scrollTo({ y, animated: true });
    }, 140);
  }, []);

  // Danh sách phòng trên bản đồ đang sử dụng cho Điểm giao hàng (B)
  const availableDeliveryRooms = React.useMemo(() => {
    if (!activeMap || activeMap.status !== 'ACTIVE') return [];
    return rooms.filter((r) => {
      return r.active !== false && r.operational !== false
        && (!r.floorId || r.floorId === activeMap.floorId)
        && availableEndpoints.some((e) => e.mapId === activeMap.mapId && e.active !== false && e.roomId === r.roomId);
    });
  }, [activeMap, rooms, availableEndpoints]);

  // Phân giải ca trực đang hiệu lực của người gửi trên bản đồ hiện tại
  const resolveSenderDutyRooms = useCallback(
    async (
      map: MapResponse | null,
      allRooms: RoomDto[],
      mapEndpoints: EndpointResponse[]
    ) => {
      if (!map) {
        setSenderDutyRooms([]);
        setSelectedPickupDuty(null);
        setPickupEndpoint(null);
        setSenderDutyReason('Chưa chọn bản đồ hoạt động.');
        return;
      }

      try {
        let staffMe: StaffMeResponse | null = null;
        try {
          const cachedProfile = await useStaffProfileStore.getState().ensureLoaded(false);
          staffMe = cachedProfile.staffMe;
        } catch (meErr) {
          console.warn('Unable to load staff profile for duty rooms.');
        }

        const activeShifts = staffMe?.activeShifts || [];
        if (activeShifts.length === 0) {
          setSenderDutyRooms([]);
          setSelectedPickupDuty(null);
          setPickupEndpoint(null);
          setSenderDutyReason('Bạn chưa có ca trực nào đang hoạt động trên hệ thống.');
          return;
        }

        const validRooms: SenderDutyRoom[] = [];
        let hasShiftOnMap = false;

        for (const shift of activeShifts) {
          if (!shift.roomId) continue;

          const matchedRoom = allRooms.find((r) => r.roomId === shift.roomId && r.active !== false && r.operational !== false);
          if (!matchedRoom) continue;

          const isRoomOnFloor = !matchedRoom.floorId || matchedRoom.floorId === map.floorId;
          const hasEndpointOnMap = mapEndpoints.some((e) => e.roomId === shift.roomId && e.mapId === map.mapId && e.active !== false);

          if (isRoomOnFloor && hasEndpointOnMap) {
            hasShiftOnMap = true;
            const ep = mapEndpoints.find(
              (e) => e.roomId === shift.roomId && e.active !== false
            );
            if (ep) {
              validRooms.push({
                shift,
                room: matchedRoom,
                endpoint: ep,
              });
            }
          }
        }

        if (validRooms.length === 0) {
          setSenderDutyRooms([]);
          setSelectedPickupDuty(null);
          setPickupEndpoint(null);
          if (!hasShiftOnMap) {
            setSenderDutyReason('Ca trực của bạn không thuộc bản đồ này.');
          } else {
            const firstShift = activeShifts[0];
            setSenderDutyReason(
              `Phòng trực của bạn (${firstShift?.roomCode || ''}) chưa có điểm robot tiếp cận trên bản đồ này.`
            );
          }
          return;
        }

        setSenderDutyRooms(validRooms);
        setSenderDutyReason(null);

        setSelectedPickupDuty((prev) => {
          if (prev && validRooms.some((v) => v.shift.shiftId === prev.shift.shiftId)) {
            return prev;
          }
          return validRooms[0];
        });
        setPickupEndpoint((prev) => {
          if (prev && validRooms.some((v) => v.endpoint.endpointId === prev.endpointId)) {
            return prev;
          }
          return validRooms[0].endpoint;
        });
      } catch (err: any) {
        console.warn('Unable to resolve sender duty rooms.');
        setSenderDutyReason('Không thể xác thực ca trực của bạn.');
        setSenderDutyRooms([]);
        setSelectedPickupDuty(null);
        setPickupEndpoint(null);
      }
    },
    []
  );

  // Chọn nhân viên trực -> Tự động điền phòng đang trực của người đó vào Điểm giao hàng (B)
  const handleStaffSelect = useCallback(
    (staff: OnDutyStaffResponse) => {
      roomDutyRequestId.current += 1;
      setIsResolvingRoomDuty(false);
      setSubmitIssue('');
      const senderIdLower = (currentSenderAccount?.accountId || user?.accountId || '')
        .trim()
        .toLowerCase();
      if (senderIdLower && String(staff.accountId || '').trim().toLowerCase() === senderIdLower) {
        setRoomDutyWarning(
          'Người gửi không thể đồng thời là người nhận hàng. Vui lòng chọn nhân viên khác.'
        );
        return;
      }
      const matchedRoom = availableDeliveryRooms.find((room) => room.roomId === staff.roomId);
      if (!matchedRoom) {
        setDeliveryRoom(null);
        setDeliveryEndpoint(null);
        setRoomDutyWarning(
          'Phòng trực không còn thuộc bản đồ đang hoạt động. Vui lòng chọn lại người nhận.'
        );
        return;
      }
      setSelectedReceiverStaff(staff);
      setReceiver(staff.fullName);
      setReceiverAccountId(staff.accountId);
      setReceiverShiftId(staff.shiftId);
      setUseManualReceiver(false);
      setRoomDutyWarning(null);

      if (staff.roomId) {
        setDeliveryRoom(matchedRoom);

        const ep =
          (staff.endpointId && availableEndpoints.find((e) => e.endpointId === staff.endpointId)) ||
          availableEndpoints.find((e) => e.roomId === staff.roomId && e.active !== false) ||
          null;
        setDeliveryEndpoint(ep);
      }
    },
    [availableDeliveryRooms, availableEndpoints, currentSenderAccount?.accountId, user?.accountId]
  );

  const handleClearStaff = useCallback(() => {
    roomDutyRequestId.current += 1;
    setIsResolvingRoomDuty(false);
    setSelectedReceiverStaff(null);
    setReceiver('');
    setReceiverAccountId('');
    setReceiverShiftId(undefined);
    setUseManualReceiver(true);
    setRoomDutyWarning(null);
  }, []);

  // Chọn phòng nhận hàng (Điểm B) -> Lọc nhân viên trực tại phòng đó
  const handleSelectDeliveryRoom = useCallback(
    async (room: RoomDto) => {
      const requestId = ++roomDutyRequestId.current;
      const requestScope = scopeRef.current;
      const isCurrent = () => scopeRef.current === requestScope && roomDutyRequestId.current === requestId;
      setRoomDutyWarning(null);
      setSubmitIssue('');
      setDeliveryRoom(room);
      setShowDeliveryRoomModal(false);

      const ep =
        availableEndpoints.find((e) => e.roomId === room.roomId && e.active !== false) || null;
      setDeliveryEndpoint(ep);

      // Khi đổi phòng, bỏ người nhận cũ nếu họ không thuộc phòng mới
      if (selectedReceiverStaff && selectedReceiverStaff.roomId !== room.roomId) {
        setSelectedReceiverStaff(null);
        setReceiver('');
        setReceiverAccountId('');
        setReceiverShiftId(undefined);
      }

      // Lọc danh sách Staff để chỉ hiện người đang trực tại phòng đó
      if (activeMap) {
        setIsResolvingRoomDuty(true);
        try {
          const res = await staffApi.getOnDutyStaff({
            mapId: activeMap.mapId,
            roomId: room.roomId,
          });
          if (!isCurrent()) return;
          const senderIdLower = (currentSenderAccount?.accountId || user?.accountId || '')
            .trim()
            .toLowerCase();
          const allStaffInRoom = (res.content || []).filter((staff) => staff.roomId === room.roomId);
          const staffInRoom = allStaffInRoom.filter(
            (staff) =>
              !senderIdLower || String(staff.accountId || '').trim().toLowerCase() !== senderIdLower
          );

          if (staffInRoom.length === 0) {
            setRoomDutyWarning(
              allStaffInRoom.length > 0
                ? 'Phòng này chỉ có bạn đang trực (người gửi không thể tự nhận hàng). Vui lòng chọn phòng hoặc người nhận khác.'
                : 'Phòng này chưa có nhân viên đang trực.'
            );
            setSelectedReceiverStaff(null);
            setReceiver('');
            setReceiverAccountId('');
            setReceiverShiftId(undefined);
          } else if (staffInRoom.length === 1) {
            const singleStaff = staffInRoom[0];
            setSelectedReceiverStaff(singleStaff);
            setReceiver(singleStaff.fullName);
            setReceiverAccountId(singleStaff.accountId);
            setReceiverShiftId(singleStaff.shiftId);
            setRoomDutyWarning(null);

            if (singleStaff.endpointId) {
              const staffEp = availableEndpoints.find((e) => e.endpointId === singleStaff.endpointId);
              if (staffEp) setDeliveryEndpoint(staffEp);
            }
          } else {
            setRoomDutyWarning(
              `Phòng này có ${staffInRoom.length} nhân viên đang trực. Vui lòng chọn người nhận cụ thể.`
            );
            if (
              !selectedReceiverStaff ||
              !staffInRoom.some((s) => s.accountId === selectedReceiverStaff.accountId)
            ) {
              setSelectedReceiverStaff(null);
              setReceiver('');
              setReceiverAccountId('');
              setReceiverShiftId(undefined);
            }
          }
        } catch (err) {
          console.warn('Unable to load staff for selected room.');
        } finally {
          if (isCurrent()) setIsResolvingRoomDuty(false);
        }
      }
    },
    [availableEndpoints, selectedReceiverStaff, activeMap, currentSenderAccount?.accountId, user?.accountId]
  );

  // Đổi bản đồ -> Cập nhật lại các lựa chọn theo bản đồ mới
  const handleSelectMap = useCallback(
    (map: MapResponse) => {
      roomDutyRequestId.current += 1;
      setIsResolvingRoomDuty(false);
      const endpoints = allEndpoints.filter(
        (endpoint) => endpoint.mapId === map.mapId && endpoint.active !== false
      );
      setActiveMap(map);
      setAvailableEndpoints(endpoints);

      // Reset điểm giao hàng và người nhận
      setDeliveryRoom(null);
      setDeliveryEndpoint(null);
      setSelectedReceiverStaff(null);
      setReceiver('');
      setReceiverAccountId('');
      setReceiverShiftId(undefined);
      setRoomDutyWarning(null);

      void resolveSenderDutyRooms(map, rooms, endpoints);
    },
    [allEndpoints, rooms, resolveSenderDutyRooms]
  );

  // Load danh mục Map & Endpoints từ Backend
  useEffect(() => {
    let mounted = true;
    const loadFacility = async () => {
      setIsLoadingFacility(true);
      try {
        const [maps, endpoints, roomList] = await Promise.all([
          facilityApi.getAllMaps(),
          facilityApi.getAllEndpoints(),
          facilityApi.getAllRooms(),
        ]);
        if (!mounted) return;
        const activeMaps = maps.filter((item) => item.status === 'ACTIVE');
        const map = activeMaps[0] || null;
        setAvailableMaps(activeMaps);
        setAllEndpoints(endpoints);
        const mapEndpoints = map
          ? endpoints.filter((endpoint) => endpoint.mapId === map.mapId && endpoint.active !== false)
          : [];
        setActiveMap(map);
        setAvailableEndpoints(mapEndpoints);
        setRooms(roomList);

        // Tự động phân giải phòng trực của người gửi trên bản đồ này
        void resolveSenderDutyRooms(map, roomList, mapEndpoints);
      } catch (err: any) {
        if (mounted) {
          Alert.alert('Không tải được danh mục', userMessage(err, 'Không thể lấy bản đồ và điểm đến.'));
        }
      } finally {
        if (mounted) setIsLoadingFacility(false);
      }
    };
    loadFacility();
    return () => {
      mounted = false;
    };
  }, [scope, resolveSenderDutyRooms]);

  const refreshSelectedJob = useCallback(
    async (jobId: string, options?: { forceDeliveryRefresh?: boolean }): Promise<JobSnapshot> => {
      const revision = ++jobReadRevision.current;
      const requestScope = scopeRef.current;
      const prevSnap = snapshotRef.current;
      const cachedDelivery =
        !options?.forceDeliveryRefresh
          ? (prevSnap?.job?.jobId === jobId ? prevSnap.delivery : undefined) ||
            (prevSnap?.job?.serviceRequestId
              ? deliveriesMapRef.current[prevSnap.job.serviceRequestId]
              : undefined)
          : undefined;
      const detail = await loadJobSnapshot(jobId, cachedDelivery);
      if (
        scopeRef.current === requestScope &&
        selectedJobId.current === jobId &&
        jobReadRevision.current === revision
      ) {
        const previousStatus = prevSnap?.job?.jobId === jobId ? prevSnap.job.status : undefined;
        setSnapshot(detail);
        setJobError('');
        setRecentJobs((prev) =>
          prev.some((j) => j.jobId === detail.job.jobId)
            ? prev.map((j) => (j.jobId === detail.job.jobId ? { ...j, ...detail.job } : j))
            : [detail.job, ...prev]
        );
        const reqId = detail.job.serviceRequestId;
        if (reqId && detail.delivery && !deliveriesMapRef.current[reqId]) {
          setDeliveriesMap((prev) => ({ ...prev, [reqId]: detail.delivery! }));
        }
        if (
          previousStatus &&
          previousStatus !== detail.job.status &&
          ['RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'RECOVERY_REQUIRED'].includes(detail.job.status)
        ) {
          void loadRecentJobsRef.current?.(undefined, { silent: true });
        }
      }
      return detail;
    },
    []
  );

  const followJob = useCallback(async (jobId: string) => {
    const target = jobId.trim().toLowerCase();
    if (!UUID_PATTERN.test(target)) {
      setJobError('Nhập Job ID hợp lệ (UUID).');
      return;
    }
    if (selectedJobId.current !== target) {
      selectedJobId.current = target;
      handoffActionOffsetYRef.current = 0;
      setScan(null);
      setRecentQrVerified(null);
      setRecentFaceVerified(null);
      setSnapshot(null);
      setRespondedStepId('');
    }
    setJobError('');
    const requestScope = scopeRef.current;
    try {
      await refreshSelectedJob(target, { forceDeliveryRefresh: true });
    } catch (error) {
      if (scopeRef.current === requestScope && selectedJobId.current === target) {
        setJobError(userMessage(error, 'Không tải được nhiệm vụ đã chọn.'));
      }
    }
  }, [refreshSelectedJob]);

  const openJob = useCallback((jobId: string) => {
    Keyboard.dismiss();
    setSection('detail');
    handoffScrollRef.current?.scrollTo({ y: 0, animated: false });
    void followJob(jobId);
  }, [followJob]);

  const showTracking = useCallback(() => {
    Keyboard.dismiss();
    setSection('tracking');
  }, []);

  const goToCreateStep = useCallback((step: CreateStep) => {
    if (submitCheckInFlight.current || submitInFlight.current) return;
    Keyboard.dismiss();
    setSubmitIssue('');
    setCreateStep(step);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isFocused || section === 'tracking') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (submitCheckInFlight.current || submitInFlight.current) return true;
      if (section === 'create' && !pendingDeliveryLabel && createStepIndex > 0) {
        goToCreateStep(CREATE_STEPS[createStepIndex - 1]);
      } else {
        showTracking();
      }
      return true;
    });
    return () => subscription.remove();
  }, [isFocused, section, createStepIndex, pendingDeliveryLabel, goToCreateStep, showTracking]);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true)
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const organizedFeed = useMemo(
    () => organizeMissionTrackingFeed(recentJobs, senderDeliveries),
    [recentJobs, senderDeliveries]
  );

  const historyTimeline = useMemo(
    () =>
      groupDeliveryHistoryByMonthAndDay(organizedFeed.historyJobs, {
        selectedMonthKey: selectedHistoryMonth,
      }),
    [organizedFeed.historyJobs, selectedHistoryMonth]
  );

  const getJobDisplayInfo = useCallback(
    (job: JobResponse) => {
      const d = job.serviceRequestId ? deliveriesMap[job.serviceRequestId] : undefined;
      const input = (job.inputJson || {}) as Record<string, any>;
      const authMethod = jobAuthenticationMethod(job, d);
      const authMethodLabel = authMethod === 'FACE_VERIFICATION' ? 'Gửi QR · Nhận khuôn mặt' : 'Mã QR';

      // 1. Tên hàng hoặc loại giao hàng
      let title = 'Nhiệm vụ giao hàng';
      if (d?.items && d.items.length > 0 && d.items[0]?.itemName) {
        title = d.items[0].itemName;
      } else if (d?.items && d.items.length > 0 && d.items[0]?.itemCode) {
        title = 'Vật tư y tế';
      } else if (d?.request?.requestNote) {
        title = d.request.requestNote;
      } else if (Array.isArray(input.items) && input.items[0]?.item_name) {
        title = input.items[0].item_name;
      } else if (Array.isArray(input.items) && input.items[0]?.itemName) {
        title = input.items[0].itemName;
      }

      // 2. Điểm lấy -> Điểm giao
      let fromText = 'Điểm lấy hàng';
      if (d?.pickupRoomId) {
        const r = rooms.find((room) => room.roomId === d.pickupRoomId);
        fromText = r ? r.roomName : 'Phòng lấy hàng';
      } else if (d?.pickupEndpointId) {
        const ep = allEndpoints.find((e) => e.endpointId === d.pickupEndpointId);
        fromText = ep?.endpointName || 'Điểm lấy hàng';
      } else if (input.pickup_endpoint_id) {
        const ep = allEndpoints.find((e) => e.endpointId === input.pickup_endpoint_id);
        fromText = ep?.endpointName || 'Điểm lấy hàng';
      }

      let toText = 'Điểm giao hàng';
      if (d?.deliveryRoomId) {
        const r = rooms.find((room) => room.roomId === d.deliveryRoomId);
        toText = r ? r.roomName : 'Phòng giao hàng';
      } else if (d?.deliveryEndpointId) {
        const ep = allEndpoints.find((e) => e.endpointId === d.deliveryEndpointId);
        toText = ep?.endpointName || 'Điểm giao hàng';
      } else if (d?.recipientName) {
        toText = d.recipientName;
      } else if (input.delivery_endpoint_id) {
        const ep = allEndpoints.find((e) => e.endpointId === input.delivery_endpoint_id);
        toText = ep?.endpointName || 'Điểm giao hàng';
      }

      const route = `${fromText} → ${toText}`;
      const recipientName = d?.recipientName || undefined;

      // 3. Trạng thái & độ ưu tiên bằng tiếng Việt từ helper đồng bộ BE
      const queuePosition = organizedFeed.queuePositions[job.jobId];
      const statusBadge = formatJobStatusVi(job.status, {
        cancelRequestedAt: job.cancelRequestedAt,
        queuePosition,
      });
      const priorityBadge = formatPriorityVi(job.priority);

      return {
        title,
        route,
        fromText,
        toText,
        recipientName,
        queuePosition,
        statusLabel: statusBadge.label,
        statusColor: statusBadge.color,
        statusBg: statusBadge.bg,
        statusBorder: statusBadge.borderColor,
        priorityLabel: priorityBadge.label,
        priorityColor: priorityBadge.color,
        priorityBg: priorityBadge.bg,
        authMethod,
        authMethodLabel,
      };
    },
    [deliveriesMap, rooms, allEndpoints, organizedFeed.queuePositions]
  );

  const loadRecentJobsAndDetail = useCallback(
    async (preferredJobId?: string, options?: { silent?: boolean }) => {
      const requestScope = scopeRef.current;
      const silent = Boolean(options?.silent);
      if (!silent) {
        setIsLoadingJobs(true);
      }
      try {
        if (preferredJobId) await followJob(preferredJobId);
        if (scopeRef.current !== requestScope) return;
        const effectiveSenderId = (currentSenderAccount?.accountId || user?.accountId || '').trim().toLowerCase();
        const [page, senderPage] = await Promise.all([
          dispatchApi.getJobs({ page: 0, size: 40 }),
          UUID_PATTERN.test(effectiveSenderId)
            ? deliveryApi
                .getDeliveryRequests({ senderId: effectiveSenderId, page: 0, size: 25 })
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (scopeRef.current !== requestScope) return;

        const allJobs = page?.content || [];
        setAllServerJobs(allJobs);
        // Lọc các nhiệm vụ giao nhận mà tài khoản được BE cho phép xem (loại trừ nhiệm vụ tuần tra)
        const deliveryJobs = allJobs.filter(
          (j) =>
            !isPatrolJob(j) &&
            (j.serviceRequestId ||
              Boolean((j.inputJson as any)?.items) ||
              Boolean((j.inputJson as any)?.pickup_endpoint_id))
        );
        setRecentJobs(deliveryJobs);
        setJobsError('');

        const senderList = senderPage?.content || [];
        if (senderPage) {
          setSenderDeliveries(senderList);
        }

        const preloadedEntries: Record<string, DeliveryResponse> = {};
        for (const item of senderList) {
          const reqId = resolveDeliveryRequestId(item);
          if (reqId) {
            preloadedEntries[reqId] = item as DeliveryResponse;
          }
        }
        if (Object.keys(preloadedEntries).length > 0) {
          setDeliveriesMap((prev) => {
            const next = { ...prev, ...preloadedEntries };
            deliveriesMapRef.current = next;
            return next;
          });
        }

        // Nạp chi tiết DeliveryResponse cho các job có serviceRequestId chưa có trong cache
        const missingIds = Array.from(
          new Set(
            deliveryJobs
              .map((j) => j.serviceRequestId)
              .filter((id): id is string => typeof id === 'string' && id.length > 0)
              .filter((id) => !deliveriesMapRef.current[id] && !preloadedEntries[id])
          )
        );

        if (missingIds.length > 0) {
          void Promise.allSettled(
            missingIds.map((id) => deliveryApi.getDeliveryById(id))
          ).then((results) => {
            if (scopeRef.current !== requestScope) return;
            const newEntries: Record<string, DeliveryResponse> = {};
            results.forEach((r, idx) => {
              if (r.status === 'fulfilled' && r.value) {
                newEntries[missingIds[idx]] = r.value;
              }
            });
            if (Object.keys(newEntries).length > 0) {
              setDeliveriesMap((prev) => ({ ...prev, ...newEntries }));
            }
          });
        }
      } catch (error) {
        if (scopeRef.current === requestScope && !silent) {
          setJobsError(userMessage(error, 'Không tải được danh sách nhiệm vụ.'));
        }
      } finally {
        if (scopeRef.current === requestScope && !silent) setIsLoadingJobs(false);
      }
    },
    [followJob, currentSenderAccount?.accountId, user?.accountId]
  );

  useEffect(() => {
    loadRecentJobsRef.current = loadRecentJobsAndDetail;
  }, [loadRecentJobsAndDetail]);

  const handleRefreshPatrolParentJobs = useCallback(
    () => loadRecentJobsRef.current?.(undefined, { silent: true }),
    []
  );

  const handleOpenFullMapFromPatrol = useCallback(
    () => navigation.navigate('Home'),
    [navigation]
  );

  const roomsById = useMemo(() => {
    const map: Record<string, RoomDto> = {};
    for (const r of rooms) map[r.roomId] = r;
    return map;
  }, [rooms]);

  const endpointsById = useMemo(() => {
    const map: Record<string, EndpointResponse> = {};
    for (const ep of allEndpoints) map[ep.endpointId] = ep;
    return map;
  }, [allEndpoints]);

  useEffect(() => {
    const incoming = Object.entries(notificationDeliveriesByRequestId);
    if (incoming.length === 0) return;
    setDeliveriesMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [reqId, deliv] of incoming) {
        if (!next[reqId]) {
          next[reqId] = deliv;
          changed = true;
        }
      }
      if (!changed) return prev;
      deliveriesMapRef.current = next;
      return next;
    });
  }, [notificationDeliveriesByRequestId, scope]);

  const deliveryNotifications = useMemo(
    () =>
      enrichDeliveryNotificationsWithCatalog({
        notifications: rawDeliveryNotifications.filter((n) => !isPastCalendarDay(n.createdAt)),
        jobsById: notificationJobsById,
        deliveriesByRequestId: notificationDeliveriesByRequestId,
        roomsById,
        endpointsById,
      }),
    [
      rawDeliveryNotifications,
      notificationJobsById,
      notificationDeliveriesByRequestId,
      roomsById,
      endpointsById,
    ]
  );

  const loadDeliveryNotifications = useCallback(
    () => syncDeliveryNotifications(),
    [syncDeliveryNotifications]
  );

  const senderAccountId = (currentSenderAccount?.accountId || user?.accountId || '').trim().toLowerCase();
  const normalizedReceiverId = receiverAccountId.trim().toLowerCase();

  const faceReadiness = useMemo(
    () =>
      evaluateDeliveryFaceReadiness({
        senderAccountId,
        receiverAccountId: normalizedReceiverId,
        receiverStatus: receiverFaceStatus,
        receiverError: receiverFaceError,
      }),
    [senderAccountId, normalizedReceiverId, receiverFaceStatus, receiverFaceError]
  );

  const refreshFaceReadiness = useCallback(async () => {
    const reqId = ++faceStatusReqIdRef.current;
    const requestScope = scopeRef.current;
    const effectiveSenderId = (currentSenderAccount?.accountId || user?.accountId || '').trim().toLowerCase();
    const effectiveReceiverId = receiverAccountId.trim().toLowerCase();

    setIsLoadingFaceStatus(true);
    setReceiverFaceError(null);

    try {
      const result = await loadPairFaceReadiness({
        senderAccountId: effectiveSenderId,
        receiverAccountId: effectiveReceiverId,
        fetchFaceStatus: (accountId) => staffApi.getFaceStatus(accountId),
        stillCurrent: () =>
          scopeRef.current === requestScope && faceStatusReqIdRef.current === reqId,
      });

      if (result.stale) return null;

      setReceiverFaceStatus(result.receiverStatus);
      setReceiverFaceError(
        result.evaluation.receiver?.status === 'ERROR' ? result.evaluation.receiver.guidance : null
      );
      return result.evaluation;
    } finally {
      if (scopeRef.current === requestScope && faceStatusReqIdRef.current === reqId) {
        setIsLoadingFaceStatus(false);
      }
    }
  }, [currentSenderAccount?.accountId, user?.accountId, receiverAccountId]);

  useEffect(() => {
    selectedJobId.current = null;
    attemptRef.current = null;
    faceStatusReqIdRef.current += 1;
    roomDutyRequestId.current += 1;
    submitCheckInFlight.current = false;
    deliveriesMapRef.current = {};
    setDeliveriesMap({});
    setAttemptReady(false);
    submitInFlight.current = false;
    stepInFlight.current = false;
    setSnapshot(null);
    setScan(null);
    setRecentQrVerified(null);
    setRecentFaceVerified(null);
    setAllServerJobs([]);
    setRecentJobs([]);
    setSenderDeliveries([]);
    setSubmissionBanner(null);
    setCancellingRequestId(null);
    setTrackingFilter('all');
    setSelectedHistoryMonth('ALL');
    setCollapsedHistoryMonths({});
    setCollapsedHistoryDays({});
    trackingScrollOffset.current = 0;
    setSection('tracking');
    setCreateStep('route');
    setSubmitIssue('');
    setIsResolvingRoomDuty(false);
    setDeliveryRoom(null);
    setDeliveryEndpoint(null);
    setReceiverShiftId(undefined);
    setRoomDutyWarning(null);
    setJobsError('');
    setJobError('');
    setAttemptError('');
    setPendingDeliveryLabel('');
    setIsSubmitting(false);
    setIsSendingStepResponse(false);
    setRespondedStepId('');
    setReceiverAccountId('');
    setReceiver('');
    setSelectedReceiverStaff(null);
    setUseManualReceiver(false);
    setReceiverFaceStatus(null);
    setReceiverFaceError(null);
    setIsLoadingFaceStatus(false);
    void loadDeliveryAttempt(scope).then(attempt => {
      if (scopeRef.current !== scope) return;
      attemptRef.current = attempt;
      if (attempt?.payload?.authenticationMethod) {
        setAuthMode(attempt.payload.authenticationMethod === 'FACE_VERIFICATION' ? 'face' : 'qr');
      }
      setPendingDeliveryLabel(attempt ? attempt.submitted ? 'Tìm lại nhiệm vụ' : attempt.requestId ? 'Gửi lại yêu cầu đã tạo' : 'Thử lại yêu cầu' : '');
      setAttemptReady(true);
    }).catch(error => {
      if (scopeRef.current === scope) {
        setAttemptError(userMessage(error, 'Không đọc được yêu cầu đang chờ.'));
      }
    });
    void loadRecentJobsAndDetail();
  }, [scope, user?.accountId, loadRecentJobsAndDetail]);

  const openPatrolSection = useCallback((mode: 'monitor' | 'create' = 'monitor') => {
    Keyboard.dismiss();
    setPatrolSubView(mode);
    setPatrolViewNonce((n) => n + 1);
    setSection('patrol');
  }, []);

  const [pausedPatrolBatches, setPausedPatrolBatches] = useState<
    Record<string, PausedPatrolBatchState>
  >({});
  const patrolStorageScope = useMemo(
    () => `${apiClient.getBaseUrl()}::${user?.accountId || user?.username || 'staff'}`,
    [user?.accountId, user?.username]
  );

  const syncQuickPatrolState = useCallback(async () => {
    setPausedPatrolBatches(await loadPausedPatrolBatches(patrolStorageScope));
  }, [patrolStorageScope]);

  useEffect(() => {
    void syncQuickPatrolState();
  }, [syncQuickPatrolState]);

  const quickPatrolSummaries = useMemo(
    () =>
      aggregatePatrolMissions({
        jobs: allServerJobs,
        endpoints: allEndpoints,
        rooms,
        pausedBatchesById: pausedPatrolBatches,
      }),
    [allServerJobs, allEndpoints, rooms, pausedPatrolBatches]
  );

  const activePatrolMissionsCount = useMemo(
    () =>
      quickPatrolSummaries.filter(
        (m) =>
          m.overallStatus === 'RUNNING' ||
          m.overallStatus === 'PAUSED' ||
          m.overallStatus === 'QUEUED'
      ).length,
    [quickPatrolSummaries]
  );

  useEffect(() => {
    if (!isFocused || !route.params?.openPatrol) return;
    const reqKey = JSON.stringify(['openPatrol', route.params.patrolMode, route.params.focusJobNonce]);
    if (handledFocusRequest.current === reqKey) return;
    handledFocusRequest.current = reqKey;
    openPatrolSection(route.params.patrolMode || 'monitor');
  }, [isFocused, openPatrolSection, route.params?.openPatrol, route.params?.patrolMode, route.params?.focusJobNonce]);

  useEffect(() => {
    const incomingJobId = route.params?.focusJobId;
    if (!isFocused || !incomingJobId || !currentSenderAccount?.accountId) return;
    const request = JSON.stringify([incomingJobId, route.params?.focusJobNonce]);
    if (handledFocusRequest.current === request) return;
    handledFocusRequest.current = request;

    const matchedJob = allServerJobs.find((j) => j.jobId === incomingJobId);
    if (matchedJob && isPatrolJob(matchedJob)) {
      openPatrolSection('monitor');
      return;
    }
    void dispatchApi
      .getJobDetail(incomingJobId)
      .then((detail) => {
        if (isPatrolJob(detail)) {
          openPatrolSection('monitor');
        } else {
          openJob(incomingJobId);
        }
      })
      .catch(() => {
        openJob(incomingJobId);
      });
  }, [
    allServerJobs,
    currentSenderAccount?.accountId,
    isFocused,
    openJob,
    openPatrolSection,
    route.params?.focusJobId,
    route.params?.focusJobNonce,
  ]);

  // Kiểm tra trạng thái khuôn mặt của người nhận khi chọn chế độ Face hoặc đổi người nhận
  useEffect(() => {
    if (authMode !== 'face' || !isFocused || appState !== 'active') return;
    void refreshFaceReadiness();
  }, [
    authMode,
    isFocused,
    appState,
    scope,
    normalizedReceiverId,
    selectedReceiverStaff?.avatarUrl,
    refreshFaceReadiness,
  ]);

  // Làm mới thông báo & danh sách nhiệm vụ khi mở lại tab Nhiệm vụ hoặc app quay lại foreground
  useEffect(() => {
    const becameFocused = !prevIsFocusedRef.current && isFocused;
    const becameForeground = prevAppStateRef.current !== 'active' && appState === 'active';
    prevIsFocusedRef.current = isFocused;
    prevAppStateRef.current = appState;

    if (isFocused && appState === 'active' && becameFocused) {
      void loadDeliveryNotifications();
    }
    if (isFocused && appState === 'active' && (becameFocused || becameForeground)) {
      void loadRecentJobsAndDetail(selectedJobId.current || undefined);
      if (authMode === 'face') {
        void refreshFaceReadiness();
      }
    }
  }, [isFocused, appState, authMode, loadDeliveryNotifications, loadRecentJobsAndDetail, refreshFaceReadiness]);

  const activeJobMethod = jobAuthenticationMethod(activeJob, snapshot?.delivery);
  const isFaceJob = activeJobMethod === 'FACE_VERIFICATION';
  const currentStep = activeJob?.steps?.find(step => step.jobStepId === activeJob.selectedJobStepId);
  const currentStepCode = currentStep?.stepCodeSnapshot;
  const isSosHandover = hasSosHandover(activeJob);
  const runningStep = selectedRunningStep(activeJob);
  const phase = deliveryPhase(runningStep);
  const assignedAccount = expectedDeliveryAccount(activeJob, phase, snapshot?.delivery);
  const myTurn = !assignedAccount || !user?.accountId || assignedAccount === user.accountId.toLowerCase();
  const qrContext = scanContext(activeJob, user?.accountId, snapshot?.delivery);
  const faceContext = isFaceJob ? faceAuthContext(activeJob, user?.accountId, snapshot?.delivery) : undefined;
  const isFaceStageActive = !isSosHandover && isFaceJob && isCurrentStepFaceStage(activeJob, snapshot?.delivery);
  const faceRuntimeState = isFaceStageActive
    ? evaluateFaceAuthRuntimeState({
        job: activeJob,
        delivery: snapshot?.delivery,
        currentAccountId: user?.accountId,
      })
    : null;
  const response = myTurn
    ? handoffResponse(runningStep)
    : undefined;

  const missionPollingPlan = getMissionPollingPlan({
    isFocused,
    appState,
    jobStatus: activeJob?.status,
    stepCode: currentStepCode,
    isQrModalOpen: Boolean(scan),
    hasRecentQrVerified: Boolean(
      (recentQrVerified && activeJob && recentQrVerified.jobId === activeJob.jobId) ||
      (recentFaceVerified && activeJob && recentFaceVerified.jobId === activeJob.jobId) ||
      isFaceStageActive
    ),
    hasPendingResponseButton: Boolean(response),
  });

  const trackingListPollingPlan = getMissionTrackingListPollingPlan({
    isFocused,
    appState,
    isModalOpen: Boolean(
      scan ||
        showPickupRoomModal ||
        showDeliveryRoomModal ||
        showMapSheet
    ),
    hasActiveOrQueuedItems:
      organizedFeed.summary.hasActiveOrQueued &&
      (section === 'tracking' || organizedFeed.summary.queuedCount > 0),
  });

  useEffect(() => {
    if (!trackingListPollingPlan.active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(async () => {
        if (stopped || scopeRef.current !== scope) return;
        await loadRecentJobsAndDetail(undefined, { silent: true });
        if (!stopped) schedule();
      }, trackingListPollingPlan.intervalMs);
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [
    trackingListPollingPlan.active,
    trackingListPollingPlan.intervalMs,
    loadRecentJobsAndDetail,
    scope,
  ]);

  useEffect(() => {
    const jobId = activeJob?.jobId;
    if (!jobId || !missionPollingPlan.active) {
      wasMissionPollingRef.current = false;
      return;
    }

    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    if (!wasMissionPollingRef.current) {
      wasMissionPollingRef.current = true;
      void refreshSelectedJob(jobId).catch(() => {});
    }

    const schedule = () => {
      timer = setTimeout(async () => {
        if (stopped || selectedJobId.current !== jobId || scopeRef.current !== scope) return;
        try {
          await refreshSelectedJob(jobId);
        } catch {
          if (!stopped) setJobError('Đang kết nối lại trạng thái nhiệm vụ.');
        }
        if (!stopped) schedule();
      }, missionPollingPlan.intervalMs);
    };
    schedule();
    return () => { stopped = true; clearTimeout(timer); };
  }, [
    activeJob?.jobId,
    missionPollingPlan.active,
    missionPollingPlan.intervalMs,
    refreshSelectedJob,
    scope,
  ]);

  const handleQrVerifiedRedirect = useCallback(
    (verifiedScan: DeliveryScanContext) => {
      setScan(null);
      setRecentQrVerified({
        jobId: verifiedScan.jobId,
        purpose: verifiedScan.purpose,
        at: Date.now(),
      });
      void refreshSelectedJob(verifiedScan.jobId).catch(() => {});
      scrollToHandoffControls();
    },
    [refreshSelectedJob, scrollToHandoffControls]
  );

  useEffect(() => {
    if (!recentQrVerified) return;
    if (
      !activeJob ||
      activeJob.jobId !== recentQrVerified.jobId ||
      activeJob.status !== 'RUNNING' ||
      currentStepCode === 'MOVE_RECEIVER' ||
      (currentStepCode === 'AUTH_RECEIVER' && recentQrVerified.purpose === 'DELIVERY_SENDER')
    ) {
      setRecentQrVerified(null);
    }
  }, [recentQrVerified, activeJob, currentStepCode]);

  useEffect(() => {
    if (!recentFaceVerified) return;
    if (
      !activeJob ||
      activeJob.jobId !== recentFaceVerified.jobId ||
      activeJob.status !== 'RUNNING' ||
      currentStepCode === 'MOVE_RECEIVER' ||
      (currentStepCode === 'AUTH_RECEIVER' && recentFaceVerified.purpose === 'DELIVERY_SENDER')
    ) {
      setRecentFaceVerified(null);
    }
  }, [recentFaceVerified, activeJob, currentStepCode]);

  // Đồng bộ banner đã xác thực khuôn mặt khi BE tự chuyển bước AUTH_RECEIVER -> SUCCEEDED lúc staff đang mở tab Nhiệm vụ
  useEffect(() => {
    if (!activeJob || !isFaceJob || activeJob.status !== 'RUNNING' || activeJob.cancelRequestedAt) return;
    if (!currentStepCode || !phase) return;
    if (!['UNLOCK_RECEIVER', 'PAYLOAD_RECEIVER', 'CLOSE_RECEIVER'].includes(currentStepCode)) {
      return;
    }
    const targetPurpose: AuthVerificationPurpose = 'DELIVERY_RECEIVER';
    const matchingAuthStep = (activeJob.steps || []).find(
      (s) =>
        s.stepTypeSnapshot === 'AUTHENTICATE' &&
        s.resolvedInputsJson?.method === 'FACE_VERIFICATION' &&
        s.resolvedInputsJson?.purpose === targetPurpose
    );
    if (
      matchingAuthStep &&
      isAuthStepCompleted(activeJob, matchingAuthStep.jobStepId, targetPurpose, 'FACE_VERIFICATION')
    ) {
      setRecentFaceVerified((prev) => {
        if (prev && prev.jobId === activeJob.jobId && prev.purpose === targetPurpose) return prev;
        return { jobId: activeJob.jobId, purpose: targetPurpose, at: Date.now() };
      });
    }
  }, [activeJob, isFaceJob, currentStepCode, phase]);

  useEffect(() => {
    const activeVerified =
      (recentQrVerified && activeJob?.jobId === recentQrVerified.jobId) ||
      (recentFaceVerified && activeJob?.jobId === recentFaceVerified.jobId);
    if (activeVerified && response) {
      scrollToHandoffControls();
    }
  }, [
    recentQrVerified,
    recentFaceVerified,
    activeJob?.jobId,
    response?.responseType,
    runningStep?.jobStepId,
    scrollToHandoffControls,
  ]);

  const verifyDeliveryQr = async (context: DeliveryScanContext, raw: string) => {
    const proof = robotDeliveryProof(raw, context);
    const current = () => scopeRef.current === scope && selectedJobId.current === context.jobId;
    if (!current()) throw new Error('Nhiệm vụ hoặc tài khoản đã thay đổi.');
    const latest = await refreshSelectedJob(context.jobId);
    const active = scanContext(latest.job, context.accountId, latest.delivery);
    if (!current() || active?.stepId !== context.stepId || active.purpose !== context.purpose) {
      throw new Error('Robot không còn chờ bạn xác thực ở chặng này.');
    }
    try {
      const verified = await deliveryApi.verifyQr(context.jobId, proof);
      if (!verificationMatches(verified, context)) {
        throw new Error('Máy chủ trả về xác thực cho nhiệm vụ hoặc chặng khác.');
      }
    } finally {
      if (current()) void refreshSelectedJob(context.jobId).catch(() => {});
    }
  };

  const handleRespondStep = async () => {
    if (!activeJob || !runningStep || !response || !user?.accountId || stepInFlight.current) return;
    const jobId = activeJob.jobId;
    const stepId = runningStep.jobStepId;
    const accountId = user.accountId;
    const current = () => scopeRef.current === scope && selectedJobId.current === jobId;
    if (!current()) return;
    stepInFlight.current = true;
    setIsSendingStepResponse(true);
    try {
      const latest = await refreshSelectedJob(jobId);
      if (!current()) return;
      const step = selectedRunningStep(latest.job);
      const latestResponse = handoffResponse(step);
      const latestAccount = expectedDeliveryAccount(latest.job, deliveryPhase(step), latest.delivery);
      if (step?.jobStepId !== stepId || latestAccount !== accountId.toLowerCase() ||
          latestResponse?.responseType !== response.responseType) {
        throw new Error('Bước hoặc tài khoản được phân công đã thay đổi. Hãy xem trạng thái nhiệm vụ.');
      }
      await deliveryApi.respondJobStep(stepId, latestResponse, handoffResponseKey(stepId, accountId, latestResponse.responseType));
      if (current()) setRespondedStepId(stepId);
    } catch (error) {
      if (current()) {
        Alert.alert(
          'Chưa xác nhận được thao tác',
          userMessage(error, 'Hãy làm mới trạng thái và thử lại.')
        );
      }
    } finally {
      if (scopeRef.current === scope) {
        stepInFlight.current = false;
        setIsSendingStepResponse(false);
        if (current()) void refreshSelectedJob(jobId).catch(() => {});
      }
    }
  };

  const currentCategoryAndUnit = getItemCategoryAndUnit(selectedTasks);
  const currentItemUnit = currentCategoryAndUnit.unit;
  const quantityCheck = validateQuantity(quantity);

  const routeValidationMessage = useMemo(() => {
    if (isLoadingFacility) return 'Đang tải bản đồ và danh sách phòng…';
    if (!activeMap) return 'Chưa chọn bản đồ hoạt động.';
    if (senderDutyReason) return senderDutyReason;
    if (!selectedPickupDuty || !pickupEndpoint) return 'Chưa xác định phòng trực lấy hàng.';
    if (!deliveryRoom || !deliveryEndpoint) return 'Chọn phòng giao hàng để tiếp tục.';
    if (selectedPickupDuty.room.roomId === deliveryRoom.roomId || pickupEndpoint.endpointId === deliveryEndpoint.endpointId) {
      return 'Điểm lấy hàng và điểm giao hàng phải là hai vị trí khác nhau.';
    }
    if (isResolvingRoomDuty) return 'Đang tìm nhân viên trực tại phòng nhận…';
    if (!receiver.trim() || !selectedReceiverStaff || selectedReceiverStaff.roomId !== deliveryRoom.roomId ||
        !UUID_PATTERN.test(normalizedReceiverId)) {
      return 'Chọn nhân viên nhận hàng đang trực.';
    }
    if (!user?.accountId || !UUID_PATTERN.test(senderAccountId)) {
      return 'Chưa xác định được tài khoản người gửi.';
    }
    return null;
  }, [
    isLoadingFacility, activeMap, senderDutyReason, selectedPickupDuty, pickupEndpoint,
    deliveryRoom, deliveryEndpoint, isResolvingRoomDuty, receiver, selectedReceiverStaff,
    normalizedReceiverId, senderAccountId, user?.accountId,
  ]);
  const authValidationMessage = authMode !== 'face'
    ? null
    : isLoadingFaceStatus
      ? 'Đang kiểm tra trạng thái khuôn mặt…'
      : faceReadiness.ready ? null : faceReadiness.blockingReason || 'Cần kiểm tra khuôn mặt người nhận.';
  const itemsValidationMessage = !itemName.trim()
    ? 'Nhập tên hàng cần vận chuyển.'
    : !quantityCheck.valid
      ? quantityCheck.error || 'Nhập số lượng hợp lệ.'
      : null;
  const stepValidation = {
    route: routeValidationMessage,
    auth: authValidationMessage,
    items: itemsValidationMessage,
    review: routeValidationMessage || authValidationMessage || itemsValidationMessage,
  };

  const hasMatchingPendingAttempt = Boolean(
    attemptRef.current &&
      pendingDeliveryLabel &&
      !shouldDiscardAttemptForMethodChange(attemptRef.current, resolveAuthenticationMethod(authMode))
  );

  const canSubmit = !isSubmitting && attemptReady && (hasMatchingPendingAttempt || !stepValidation.review);

  const handleSelectAuthMode = useCallback((mode: DeliveryAuthMode) => {
    setAuthMode(mode);
    const nextMethod = resolveAuthenticationMethod(mode);
    if (shouldDiscardAttemptForMethodChange(attemptRef.current, nextMethod)) {
      attemptRef.current = null;
      setPendingDeliveryLabel('');
      void saveDeliveryAttempt(scopeRef.current, null).catch(() => {});
    }
    if (editedItem.current) return;
    if (mode === 'no_auth') {
      setSelectedTasks(['van_chuyen_tai_lieu']);
      setItemName('Tài liệu y tế / Hồ sơ bệnh án');
    } else if (mode === 'qr') {
      setSelectedTasks(['van_chuyen_thuoc']);
      setItemName('Thuốc theo toa / Vật tư y tế');
    } else if (mode === 'face') {
      setSelectedTasks(['van_chuyen_mau']);
      setItemName('Mẫu máu xét nghiệm / Thuốc đặc trị');
    }
  }, []);

  const handleDiscardPendingAttempt = useCallback(() => {
    attemptRef.current = null;
    setPendingDeliveryLabel('');
    setSubmitIssue('');
    setCreateStep('route');
    void saveDeliveryAttempt(scopeRef.current, null).catch(() => {});
  }, []);

  const resetCreateFormAfterSubmit = useCallback(() => {
    const currentTask = selectedTasks[0] || 'van_chuyen_thuoc';
    const defaultItemName =
      currentTask === 'van_chuyen_tai_lieu'
        ? 'Tài liệu y tế / Hồ sơ bệnh án'
        : currentTask === 'van_chuyen_mau'
          ? 'Mẫu máu xét nghiệm / Thuốc đặc trị'
          : currentTask === 'van_chuyen_vat_tu'
            ? 'Vật tư y tế'
            : 'Thuốc theo toa / Vật tư y tế';
    editedItem.current = false;
    setItemName(defaultItemName);
    setQuantity('1');
    setNotes('');
    setShowOptions(false);
    setDeliveryRoom(null);
    setDeliveryEndpoint(null);
    setSelectedReceiverStaff(null);
    setReceiver('');
    setReceiverAccountId('');
    setReceiverShiftId(undefined);
    setRoomDutyWarning(null);
    setReceiverFaceStatus(null);
    setReceiverFaceError(null);
    setSubmitIssue('');
    setCreateStep('route');
  }, [selectedTasks]);

  const sendDelivery = async (attempt: DeliveryAttempt) => {
    if (submitInFlight.current || scopeRef.current !== scope) return;
    submitInFlight.current = true;
    attemptRef.current = attempt;
    setIsSubmitting(true);
    setSubmitIssue('');
    const current = () => scopeRef.current === scope && attemptRef.current === attempt;
    try {
      await saveDeliveryAttempt(scope, attempt);
      const job = await continueDeliverySubmission(attempt, submissionApi, current, () => saveDeliveryAttempt(scope, attempt));
      if (!current()) return;
      if (!job?.jobId) {
        const queuedReq = attempt.requestId
          ? await submissionApi.getRequest(attempt.requestId).catch(() => undefined)
          : undefined;
        if (!current()) return;
        if (queuedReq && ['SUBMITTED', 'QUEUED', 'IN_PROGRESS'].includes(queuedReq.status)) {
          await saveDeliveryAttempt(scope, null);
          if (!current()) return;
          attemptRef.current = null;
          setPendingDeliveryLabel('');
          resetCreateFormAfterSubmit();
          setSubmissionBanner({
            kind: 'queued',
            title: 'Đơn đã vào hàng đợi điều phối',
            message: 'Robot đang xử lý đơn khác. Hệ thống đã xếp đơn này vào hàng đợi và sẽ tự động chạy ngay khi tới lượt.',
            requestId: attempt.requestId,
            at: Date.now(),
          });
          setSection('tracking');
          void loadRecentJobsAndDetail();
          return;
        }
        setSubmitIssue('Yêu cầu đã được gửi. Bấm Tìm lại nhiệm vụ để kiểm tra kết quả.');
        return;
      }
      await saveDeliveryAttempt(scope, null);
      if (!current()) return;
      attemptRef.current = null;
      setPendingDeliveryLabel('');
      resetCreateFormAfterSubmit();
      setSubmissionBanner(
        job.status === 'QUEUED'
          ? {
              kind: 'queued',
              title: 'Đơn đã vào hàng đợi điều phối',
              message: 'Robot sẽ tự động nhận và chạy đơn này theo thứ tự ưu tiên ngay sau khi hoàn tất đơn trước.',
              jobId: job.jobId,
              at: Date.now(),
            }
          : {
              kind: 'running',
              title: 'Đã gửi nhiệm vụ tới robot',
              message: 'Robot đang bắt đầu đến điểm lấy hàng (A). Bạn có thể bấm Tạo tiếp đơn mới vào hàng đợi bất cứ lúc nào.',
              jobId: job.jobId,
              at: Date.now(),
            }
      );
      openJob(job.jobId);
      void loadRecentJobsAndDetail();
    } catch (error) {
      if (!current()) return;
      const problem = error as { status?: number; message?: string };
      if (!attempt.requestId && [400, 403, 404, 422].includes(problem.status || 0)) {
        try {
          await saveDeliveryAttempt(scope, null);
          attemptRef.current = null;
          setPendingDeliveryLabel('');
        } catch { /* Keep the attempt until local persistence can be reconciled. */ }
      }
      setSubmitIssue(userMessage(problem, 'Chưa gửi được nhiệm vụ. Vui lòng thử lại.'));
    } finally {
      if (scopeRef.current === scope) {
        if (attemptRef.current === attempt) {
          setPendingDeliveryLabel(attempt.submitted ? 'Tìm lại nhiệm vụ' : attempt.requestId ? 'Gửi lại yêu cầu đã tạo' : 'Thử lại yêu cầu');
        }
        submitInFlight.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const handleCancelQueuedRequest = useCallback(
    (reqId: string) => {
      if (!reqId || cancellingRequestId) return;
      Alert.alert(
        'Hủy đơn đang xếp hàng',
        'Đơn này chưa được robot xuất phát. Bạn có chắc muốn hủy yêu cầu giao hàng trong hàng đợi?',
        [
          { text: 'Giữ lại', style: 'cancel' },
          {
            text: 'Hủy đơn',
            style: 'destructive',
            onPress: async () => {
              const requestScope = scopeRef.current;
              setCancellingRequestId(reqId);
              try {
                await dispatchApi.cancelServiceRequest(
                  reqId,
                  'Nhân viên hủy đơn đang chờ trong hàng đợi'
                );
                if (scopeRef.current !== requestScope) return;
                setSubmissionBanner(null);
                await loadRecentJobsAndDetail();
              } catch (err: any) {
                if (scopeRef.current === requestScope) {
                  Alert.alert('Không thể hủy đơn', userMessage(err, 'Vui lòng thử lại sau.'));
                }
              } finally {
                if (scopeRef.current === requestScope) {
                  setCancellingRequestId(null);
                }
              }
            },
          },
        ]
      );
    },
    [cancellingRequestId, loadRecentJobsAndDetail]
  );

  const handleSubmit = async () => {
    if (submitCheckInFlight.current || submitInFlight.current || !canSubmit) return;
    if (hasMatchingPendingAttempt && attemptRef.current) {
      void sendDelivery(attemptRef.current);
      return;
    }
    if (createStep !== 'review' || !activeMap || !selectedPickupDuty || !pickupEndpoint ||
        !deliveryRoom || !deliveryEndpoint || quantityCheck.value === undefined) return;

    submitCheckInFlight.current = true;
    setIsSubmitting(true);
    setSubmitIssue('');
    const targetMethod = resolveAuthenticationMethod(authMode);
    const itemQuantity = quantityCheck.value;
    const current = () => scopeRef.current === scope;
    try {
      if (authMode === 'face') {
        const latestReadiness = await refreshFaceReadiness();
        if (!current()) return;
        if (!latestReadiness?.ready) {
          setCreateStep('auth');
          setSubmitIssue(latestReadiness?.blockingReason || 'Chưa xác minh được khuôn mặt người nhận. Vui lòng thử lại.');
          return;
        }
      }

      if (selectedReceiverStaff?.shiftId) {
        try {
          const dutyCheck = await staffApi.getOnDutyStaff({
            mapId: activeMap.mapId,
            roomId: deliveryRoom.roomId,
          });
          if (!current()) return;
          const stillOnDuty = (dutyCheck.content || []).some(
            (staff) => staff.accountId.toLowerCase() === normalizedReceiverId &&
              staff.shiftId === selectedReceiverStaff.shiftId && staff.roomId === deliveryRoom.roomId
          );
          if (!stillOnDuty) {
            handleClearStaff();
            setCreateStep('route');
            setSubmitIssue('Ca trực của người nhận đã thay đổi. Hãy chọn lại nhân viên đang trực.');
            return;
          }
        } catch (error) {
          if (!current()) return;
          console.warn('Unable to verify receiver duty.');
        }
      }
      if (!current()) return;

      const { category: itemCategory, unit } = getItemCategoryAndUnit(selectedTasks);

      const modeTag =
        authMode === 'no_auth'
          ? '[CHẾ ĐỘ: GIAO TÀI LIỆU · XÁC NHẬN QR]'
          : authMode === 'qr'
          ? '[CHẾ ĐỘ: CẦN XÁC NHẬN QR - MỞ KHÓA SERVO]'
          : `[CHẾ ĐỘ: HÀNG QUAN TRỌNG · GỬI QR / NHẬN KHUÔN MẶT (${receiver.trim()})]`;
      const deliveryNote = notes.trim() ? `${modeTag} ${notes.trim()}` : modeTag;

      const payload = {
        mapId: activeMap.mapId,
        targetMode: 'ENDPOINT' as const,
        pickupRoomId: selectedPickupDuty.room.roomId,
        pickupEndpointId: pickupEndpoint.endpointId,
        deliveryRoomId: deliveryRoom.roomId,
        deliveryEndpointId: deliveryEndpoint.endpointId,
        expectedSenderAccountId: senderAccountId,
        expectedReceiverAccountId: normalizedReceiverId,
        receiverShiftId: receiverShiftId || selectedReceiverStaff?.shiftId || undefined,
        recipientName: receiver.trim(),
        requiresConfirmation: true,
        authenticationMethod: targetMethod,
        priority: { high: 80, normal: 50, low: 20 }[priority],
        deliveryNote,
        items: [
          {
            itemCode: 'ITEM-01',
            itemName: itemName.trim(),
            itemCategory,
            unit,
            quantity: itemQuantity,
            sensitive: targetMethod === 'FACE_VERIFICATION',
          },
        ],
      };

      const nextAttempt = prepareDeliveryAttempt(
        null,
        payload,
        () => globalThis.crypto?.randomUUID?.() ||
          'delivery-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      );
      void sendDelivery(nextAttempt);
    } catch (error) {
      if (current()) {
        setSubmitIssue(userMessage(error, 'Chưa gửi được nhiệm vụ. Vui lòng thử lại.'));
      }
    } finally {
      if (current()) {
        submitCheckInFlight.current = false;
        if (!submitInFlight.current) setIsSubmitting(false);
      }
    }
  };

  const responseLabel = response?.responseType === 'PAYLOAD_CONFIRMED'
    ? phase === 'sender' ? 'Xác nhận đã bỏ hàng vào thùng' : 'Xác nhận đã lấy / giao hàng'
    : response?.responseType === 'DOOR_CLOSED' ? 'Đã đóng nắp — Đóng khóa Servo'
    : 'Đã kiểm tra thùng khóa chắc';
  const canRespond = !!response && !!runningStep && !jobError && respondedStepId !== runningStep.jobStepId;
  const isVerifiedForActiveJob = Boolean(
    activeJob && recentQrVerified && recentQrVerified.jobId === activeJob.jobId
  );
  const isFaceVerifiedForActiveJob = Boolean(
    isFaceJob && activeJob && recentFaceVerified && recentFaceVerified.jobId === activeJob.jobId
  );

  const listContentOffset = useMemo(() => section === 'tracking'
    ? { x: 0, y: trackingScrollOffset.current }
    : undefined, [section]);
  const activeJobInfo = activeJob ? getJobDisplayInfo(activeJob) : null;
  const activeAuthOption = AUTH_MODE_OPTIONS.find(({ id }) => id === authMode) ?? AUTH_MODE_OPTIONS[0];
  const dockClearance = Platform.OS === 'ios' ? Math.max(insets.bottom - 4, 12) + 76 : 92;
  const showCreateFooter = section === 'create' && !isKeyboardVisible;
  const showHandoffFooter = section === 'detail' && Boolean(qrContext || response);
  const isFinalCreateStep = createStep === 'review' || hasMatchingPendingAttempt;
  const canContinueCreate = isFinalCreateStep ? canSubmit : !isSubmitting && !stepValidation[createStep];
  const submitLabel = hasMatchingPendingAttempt ? pendingDeliveryLabel : 'Tạo nhiệm vụ giao hàng';
  const formFeedback = submitIssue || (hasMatchingPendingAttempt
    ? attemptError
    : isFinalCreateStep
      ? attemptError || stepValidation.review
      : stepValidation[createStep]);
  const reviewSections = [
    {
      step: 'route',
      title: 'Lộ trình và người nhận',
      icon: MapPin,
      fields: [
        ...(availableMaps.length > 1 ? [{ label: 'Bản đồ', value: activeMap?.mapName }] : []),
        {
          label: 'Điểm lấy hàng',
          value: selectedPickupDuty ? selectedPickupDuty.room.roomName : null,
        },
        {
          label: 'Điểm giao hàng',
          value: deliveryRoom ? deliveryRoom.roomName : null,
        },
        { label: 'Người nhận', value: receiver },
      ],
    },
    {
      step: 'auth',
      title: 'Phương thức xác thực',
      icon: ShieldCheck,
      fields: [{ label: 'Xác nhận', value: activeAuthOption.title }],
    },
    {
      step: 'items',
      title: 'Thông tin hàng',
      icon: Package,
      fields: [
        { label: 'Loại hàng', value: DELIVERY_ITEM_TYPES.find(({ id }) => selectedTasks.includes(id))?.label },
        { label: 'Vật phẩm', value: itemName.trim() },
        { label: 'Số lượng', value: `${quantityCheck.value ?? quantity} ${currentItemUnit}` },
        { label: 'Ưu tiên', value: PRIORITY_LABELS[priority] },
        ...(notes.trim() ? [{ label: 'Ghi chú', value: notes.trim() }] : []),
      ],
    },
  ] as const;

  const refreshTracking = () => {
    if (isLoadingJobs) return;
    void loadRecentJobsAndDetail();
    void loadDeliveryNotifications();
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StaffHeader />
      {section === 'detail' ? (
        <View style={[styles.shell, styles.detailTopBar]}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={showTracking}
            accessibilityRole="button"
            accessibilityLabel="Quay về danh sách nhiệm vụ"
            activeOpacity={0.75}
          >
            <ArrowLeft size={22} color={Colors.heroSurface} />
          </TouchableOpacity>
          <Text style={styles.detailHeading} accessibilityRole="header">Chi tiết giao nhận</Text>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => { if (selectedJobId.current) void followJob(selectedJobId.current); }}
            accessibilityRole="button"
            accessibilityLabel="Làm mới trạng thái nhiệm vụ"
            activeOpacity={0.75}
          >
            <RefreshCw size={18} color={Colors.heroSurface} />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.missionHeader}>
          <View style={styles.shell}>
            {(section === 'tracking' || section === 'patrol') && <View style={styles.missionTitleRow}>
              <View style={styles.flex}>
                <Text style={styles.title} accessibilityRole="header">Nhiệm vụ</Text>
                <Text style={styles.missionSubtitle}>
                  {section === 'patrol' ? 'Tuần tra & giám sát bản đồ robot' : 'Giao nhận & tuần tra bằng robot'}
                </Text>
              </View>
              <View style={styles.missionIcon}>
                {section === 'patrol' ? (
                  <Compass size={24} color={Colors.primaryDark} strokeWidth={1.8} />
                ) : (
                  <Truck size={24} color={Colors.primaryDark} strokeWidth={1.8} />
                )}
              </View>
            </View>}
            <View style={styles.missionTabs}>
              {MISSION_TABS.map(({ id, label, icon: Icon }) => {
                const selected = section === id;
                return (
                  <TouchableOpacity
                    key={id}
                    style={[styles.missionTab, selected && styles.missionTabSelected]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (id === 'tracking') showTracking();
                      else if (id === 'patrol') openPatrolSection('monitor');
                      else setSection('create');
                    }}
                    activeOpacity={0.8}
                  >
                    <Icon size={16} color={selected ? Colors.primaryDark : Colors.textMuted} />
                    <Text
                      style={[styles.missionTabLabel, selected && styles.missionTabLabelSelected]}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                    {id === 'patrol' && activePatrolMissionsCount > 0 && (
                      <View style={styles.patrolTabCountBadge}>
                        <Text style={styles.patrolTabCountText}>{activePatrolMissionsCount}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      )}
      <ScrollView
        key={section === 'create' ? hasMatchingPendingAttempt ? 'create-pending' : createStep : section}
        ref={section === 'detail' ? handoffScrollRef : undefined}
        style={styles.flex}
        contentOffset={listContentOffset}
        onScroll={section === 'tracking' ? (event) => {
          trackingScrollOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
        } : undefined}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.shell, styles.content, {
          paddingBottom: showCreateFooter || showHandoffFooter || isKeyboardVisible ? 20 : dockClearance + 20,
        }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        refreshControl={section === 'tracking' ? (
          <RefreshControl refreshing={isLoadingJobs && recentJobs.length > 0} onRefresh={refreshTracking} tintColor={Colors.actionSurface} colors={[Colors.actionSurface]} />
        ) : undefined}
      >
        {section === 'tracking' && <>
          {submissionBanner && (
            <View
              style={[
                styles.submissionBanner,
                submissionBanner.kind === 'queued'
                  ? styles.submissionBannerQueued
                  : styles.submissionBannerRunning,
              ]}
            >
              <View style={styles.submissionBannerHeader}>
                <View style={styles.submissionBannerIcon}>
                  {submissionBanner.kind === 'queued' ? (
                    <Clock size={18} color="#B45309" />
                  ) : (
                    <CheckCircle2 size={18} color="#047857" />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.submissionBannerTitle}>{submissionBanner.title}</Text>
                  <Text style={styles.submissionBannerDesc}>{submissionBanner.message}</Text>
                </View>
                <TouchableOpacity
                  onPress={() => setSubmissionBanner(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Đóng thông báo gửi đơn"
                  style={styles.submissionDismissBtn}
                  activeOpacity={0.7}
                >
                  <X size={16} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <View style={styles.submissionBannerActions}>
                <TouchableOpacity
                  style={styles.submissionPrimaryBtn}
                  onPress={() => {
                    setSubmissionBanner(null);
                    setCreateStep('route');
                    setSection('create');
                  }}
                  accessibilityRole="button"
                  activeOpacity={0.85}
                >
                  <Plus size={15} color="#FFFFFF" />
                  <Text style={styles.submissionPrimaryBtnText}>Tạo tiếp đơn mới</Text>
                </TouchableOpacity>
                {submissionBanner.jobId && (
                  <TouchableOpacity
                    style={styles.submissionSecondaryBtn}
                    onPress={() => openJob(submissionBanner.jobId!)}
                    accessibilityRole="button"
                    activeOpacity={0.8}
                  >
                    <Text style={styles.submissionSecondaryBtnText}>Xem chi tiết</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
          <View style={styles.queueDashboardCard}>
            <View style={styles.queueDashboardTop}>
              <View style={styles.flex}>
                <Text style={styles.queueDashboardEyebrow}>ĐIỀU PHỐI HÀNG ĐỢI ROBOT</Text>
                <Text style={styles.queueDashboardTitle}>Theo dõi giao nhận</Text>
              </View>
              <TouchableOpacity
                style={styles.queueDashboardAddBtn}
                onPress={() => {
                  setCreateStep('route');
                  setSection('create');
                }}
                accessibilityRole="button"
                activeOpacity={0.85}
              >
                <Plus size={16} color="#FFFFFF" />
                <Text style={styles.queueDashboardAddText}>Tạo đơn</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.queueKpiRow}>
              <View style={styles.queueKpiBox}>
                <View style={styles.queueKpiLabelRow}>
                  <View style={[styles.queueKpiDot, { backgroundColor: '#38BDF8' }]} />
                  <Text style={styles.queueKpiLabel}>Đang chạy</Text>
                </View>
                <Text style={styles.queueKpiValue}>{organizedFeed.summary.runningCount}</Text>
              </View>
              <View style={styles.queueKpiBox}>
                <View style={styles.queueKpiLabelRow}>
                  <View style={[styles.queueKpiDot, { backgroundColor: '#FBBF24' }]} />
                  <Text style={styles.queueKpiLabel}>Hàng đợi</Text>
                </View>
                <Text style={styles.queueKpiValue}>{organizedFeed.summary.queuedCount}</Text>
              </View>
              <View style={styles.queueKpiBox}>
                <View style={styles.queueKpiLabelRow}>
                  <View style={[styles.queueKpiDot, { backgroundColor: '#34D399' }]} />
                  <Text style={styles.queueKpiLabel}>Hoàn tất</Text>
                </View>
                <Text style={styles.queueKpiValue}>{organizedFeed.summary.completedCount}</Text>
              </View>
            </View>
          </View>

          {/* Thẻ nhanh Tuần tra khu vực — gắn liền trạng thái & bản đồ robot */}
          <View style={styles.patrolQuickCard}>
            <TouchableOpacity
              style={styles.patrolQuickMain}
              onPress={() =>
                openPatrolSection(quickPatrolSummaries.length > 0 ? 'monitor' : 'create')
              }
              activeOpacity={0.85}
            >
              <View style={styles.patrolQuickIconBox}>
                <Compass size={20} color="#0284C7" />
              </View>
              <View style={styles.flex}>
                <View style={styles.patrolQuickHeaderRow}>
                  <Text style={styles.patrolQuickTitle}>Nhiệm vụ tuần tra</Text>
                  {quickPatrolSummaries[0] && (
                    <View
                      style={[
                        styles.patrolQuickStatusPill,
                        { backgroundColor: quickPatrolSummaries[0].statusBg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.patrolQuickStatusText,
                          { color: quickPatrolSummaries[0].statusColor },
                        ]}
                      >
                        {quickPatrolSummaries[0].statusLabel}
                      </Text>
                    </View>
                  )}
                </View>
              <Text style={styles.patrolQuickDesc} numberOfLines={1}>
                  {quickPatrolSummaries[0]
                    ? `${userMessage(quickPatrolSummaries[0].statusDetail, 'Đang cập nhật tiến độ')} · Xem vị trí trên bản đồ`
                    : 'Chọn tuyến đã xuất bản để chạy ngay hoặc đặt lịch'}
                </Text>
              </View>
            </TouchableOpacity>

            <View style={styles.patrolQuickActionsRow}>
              <TouchableOpacity
                style={styles.patrolQuickSecondaryBtn}
                onPress={() => openPatrolSection('monitor')}
                activeOpacity={0.82}
              >
                <MapPin size={14} color={Colors.primaryDark} />
                <Text style={styles.patrolQuickSecondaryText}>Tiến độ & Bản đồ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.patrolQuickPrimaryBtn}
                onPress={() => openPatrolSection('create')}
                activeOpacity={0.85}
              >
                <Plus size={14} color="#FFFFFF" />
                <Text style={styles.patrolQuickPrimaryText}>Chạy hoặc đặt lịch</Text>
              </TouchableOpacity>
            </View>
          </View>
          {deliveryNotifications.length > 0 && (
            <View style={styles.deliveryNoticeSection}>
              <View style={styles.deliveryNoticeHeader}>
                <Bell size={17} color={Colors.primaryDark} />
                <Text style={styles.deliveryNoticeHeaderText} accessibilityRole="header">
                  Bạn có đơn giao hàng cần theo dõi
                </Text>
                <Text style={styles.noticeCount}>{deliveryNotifications.length}</Text>
              </View>
              {deliveryNotifications.map((notif, index) => (
                <TouchableOpacity
                  key={notif.alertId}
                  style={[styles.deliveryNoticeCard, index > 0 && styles.rowDivider]}
                  onPress={() => {
                    setSection('detail');
                    void followJob(notif.jobId);
                  }}
                  accessibilityRole="button"
                  activeOpacity={0.8}
                >
                  <View style={styles.deliveryNoticeBody}>
                    <Text style={styles.deliveryNoticeTitle} numberOfLines={2}>{notif.title}</Text>
                    <Text style={styles.deliveryNoticeRoute} numberOfLines={2}>{notif.routeSummary}</Text>
                    <Text style={styles.deliveryNoticeMsg} numberOfLines={2}>{notif.message}</Text>
                  </View>
                  <ChevronRight size={20} color={Colors.primaryDark} />
                </TouchableOpacity>
              ))}
            </View>
          )}
          <View style={styles.deliveryJobList}>
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.heading} accessibilityRole="header">Danh sách giao nhận</Text>
                {organizedFeed.summary.queuedCount > 0 && (
                  <Text style={styles.queueHintSubtext}>
                    Tự động cập nhật hàng đợi khi robot hoàn tất đơn trước
                  </Text>
                )}
              </View>
              <TouchableOpacity
                style={styles.iconButton}
                disabled={isLoadingJobs}
                onPress={refreshTracking}
                accessibilityRole="button"
                accessibilityLabel="Làm mới danh sách nhiệm vụ"
                accessibilityState={{ disabled: isLoadingJobs, busy: isLoadingJobs }}
                activeOpacity={0.75}
              >
                {isLoadingJobs
                  ? <ActivityIndicator size="small" color={Colors.actionSurface} />
                  : <RefreshCw size={18} color={Colors.heroSurface} />}
              </TouchableOpacity>
            </View>
            <View style={styles.filterPillsRow}>
              {[
                {
                  id: 'all' as const,
                  label: `Tất cả (${organizedFeed.activeJobs.length + organizedFeed.unlinkedQueuedRequests.length + organizedFeed.historyJobs.length})`,
                },
                {
                  id: 'active' as const,
                  label: `Đang xử lý (${organizedFeed.activeJobs.length + organizedFeed.unlinkedQueuedRequests.length})`,
                },
                {
                  id: 'history' as const,
                  label: `Lịch sử (${organizedFeed.historyJobs.length})`,
                },
              ].map((tab) => {
                const isSelected = trackingFilter === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.filterPill, isSelected && styles.filterPillActive]}
                    onPress={() => setTrackingFilter(tab.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.filterPillText, isSelected && styles.filterPillTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {!!jobsError && <Text accessibilityRole="alert" style={styles.error}>{jobsError}</Text>}
            {organizedFeed.activeJobs.length === 0 &&
              organizedFeed.unlinkedQueuedRequests.length === 0 &&
              organizedFeed.historyJobs.length === 0 &&
              !jobsError && (
              <View style={styles.emptyJobsBox}>
                <View style={styles.emptyJobsIcon}>
                  {isLoadingJobs
                    ? <ActivityIndicator color={Colors.actionSurface} />
                    : <Package size={24} color={Colors.actionSurface} />}
                </View>
                <Text style={styles.emptyJobsTitle}>
                  {isLoadingJobs ? 'Đang tải nhiệm vụ…' : 'Chưa có nhiệm vụ giao nhận'}
                </Text>
                {!isLoadingJobs && (
                  <TouchableOpacity
                    style={styles.emptyJobsAction}
                    onPress={() => setSection('create')}
                    accessibilityRole="button"
                    activeOpacity={0.75}
                  >
                    <Plus size={17} color={Colors.primaryDark} />
                    <Text style={styles.emptyJobsActionText}>Tạo giao nhận</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            {(trackingFilter === 'all' || trackingFilter === 'active') &&
              (organizedFeed.activeJobs.length > 0 || organizedFeed.unlinkedQueuedRequests.length > 0) && (
              <View style={styles.pipelineSectionGroup}>
                <Text style={styles.pipelineSectionLabel}>ĐANG VẬN HÀNH & HÀNG ĐỢI</Text>
                <View style={styles.jobListSurface}>
                  {organizedFeed.activeJobs.map((job, index) => {
                    const effectiveJob = activeJob?.jobId === job.jobId ? activeJob : job;
                    const info = getJobDisplayInfo(effectiveJob);
                    const MethodIcon = info.authMethod === 'FACE_VERIFICATION' ? Camera : QrCode;
                    const isQueuedJob = effectiveJob.status === 'QUEUED';
                    const isCancelling = Boolean(effectiveJob.cancelRequestedAt);
                    return (
                      <TouchableOpacity
                        key={job.jobId}
                        style={[styles.jobItemCard, index > 0 && styles.rowDivider]}
                        onPress={() => openJob(job.jobId)}
                        accessibilityRole="button"
                        activeOpacity={0.75}
                      >
                        <View
                          style={[
                            styles.jobItemIconBox,
                            isQueuedJob
                              ? styles.jobItemIconBoxQueued
                              : styles.jobItemIconBoxRunning,
                          ]}
                        >
                          {isQueuedJob ? (
                            <Clock size={19} color="#B45309" strokeWidth={1.9} />
                          ) : (
                            <Truck size={19} color="#0369A1" strokeWidth={1.9} />
                          )}
                        </View>
                        <View style={styles.jobItemBody}>
                          <View style={styles.jobTitleTopRow}>
                            <Text style={[styles.jobItemTitle, styles.flex]} numberOfLines={2}>
                              {userMessage(info.title, 'Nhiệm vụ giao hàng')}
                            </Text>
                            <View style={[styles.priorityMiniBadge, { backgroundColor: info.priorityBg }]}>
                              <Text style={[styles.priorityMiniText, { color: info.priorityColor }]}>
                                {info.priorityLabel}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.jobItemRouteText} numberOfLines={2}>
                            {info.route}
                            {info.recipientName ? ` · Nhận: ${info.recipientName}` : ''}
                          </Text>
                          <Text style={styles.pipelineHintText} numberOfLines={1}>
                            {isCancelling
                              ? 'Đang gửi yêu cầu hủy tới hệ thống...'
                              : isQueuedJob
                                ? 'Chờ robot hoàn tất đơn trước để tự xuất phát'
                                : 'Đang điều phối quy trình giao nhận'}
                          </Text>
                          <View style={styles.jobMeta}>
                            <View style={[styles.jobItemStatusBadge, { backgroundColor: info.statusBg }]}>
                              <View style={[styles.jobStatusDot, { backgroundColor: info.statusColor }]} />
                              <Text style={[styles.jobItemStatusText, { color: info.statusColor }]}>{info.statusLabel}</Text>
                            </View>
                            <View style={styles.jobMethod}>
                              <MethodIcon size={13} color={Colors.textSecondary} />
                              <Text style={styles.jobMethodText}>
                                {info.authMethod === 'FACE_VERIFICATION' ? 'QR + khuôn mặt' : 'Mã QR'}
                              </Text>
                            </View>
                          </View>
                        </View>
                        <ChevronRight size={17} color={Colors.textMuted} />
                      </TouchableOpacity>
                    );
                  })}
                  {organizedFeed.unlinkedQueuedRequests.map((req, reqIdx) => {
                    const reqId = resolveDeliveryRequestId(req) || `pending-${reqIdx}`;
                    const itemTitle = req.items?.[0]?.itemName || req.request?.requestNote || 'Đơn giao hàng mới';
                    const fromRoom = req.pickupRoomId ? roomsById[req.pickupRoomId]?.roomName : undefined;
                    const fromEp = req.pickupEndpointId ? endpointsById[req.pickupEndpointId]?.endpointName : undefined;
                    const toRoom = req.deliveryRoomId ? roomsById[req.deliveryRoomId]?.roomName : undefined;
                    const toEp = req.deliveryEndpointId ? endpointsById[req.deliveryEndpointId]?.endpointName : undefined;
                    const routeText = `${fromRoom || fromEp || 'Điểm lấy hàng'} → ${toRoom || toEp || req.recipientName || 'Điểm giao hàng'}`;
                    const reqBadge = formatServiceRequestStatusVi(req.request?.status);
                    const reqPriority = formatPriorityVi(
                      typeof req.request?.priority === 'number' ? req.request.priority : 50
                    );
                    const isBusyCancel = cancellingRequestId === reqId;
                    return (
                      <View
                        key={reqId}
                        style={[
                          styles.jobItemCard,
                          (organizedFeed.activeJobs.length > 0 || reqIdx > 0) && styles.rowDivider,
                        ]}
                      >
                        <View style={[styles.jobItemIconBox, styles.jobItemIconBoxQueued]}>
                          <Clock size={19} color="#B45309" strokeWidth={1.9} />
                        </View>
                        <View style={styles.jobItemBody}>
                          <View style={styles.jobTitleTopRow}>
                            <Text style={[styles.jobItemTitle, styles.flex]} numberOfLines={2}>
                              {itemTitle}
                            </Text>
                            <View style={[styles.priorityMiniBadge, { backgroundColor: reqPriority.bg }]}>
                              <Text style={[styles.priorityMiniText, { color: reqPriority.color }]}>
                                {reqPriority.label}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.jobItemRouteText} numberOfLines={2}>
                            {routeText}
                            {req.recipientName ? ` · Nhận: ${req.recipientName}` : ''}
                          </Text>
                          <Text style={styles.pipelineHintText} numberOfLines={2}>
                            Đang chờ hệ thống khởi tạo Job & phân công robot
                          </Text>
                          <View style={styles.unlinkedReqFooterRow}>
                            <View style={[styles.jobItemStatusBadge, { backgroundColor: reqBadge.bg }]}>
                              <View style={[styles.jobStatusDot, { backgroundColor: reqBadge.color }]} />
                              <Text style={[styles.jobItemStatusText, { color: reqBadge.color }]}>{reqBadge.label}</Text>
                            </View>
                            <TouchableOpacity
                              style={[styles.cancelQueuedBtn, isBusyCancel && styles.disabled]}
                              disabled={isBusyCancel}
                              onPress={() => handleCancelQueuedRequest(reqId)}
                              accessibilityRole="button"
                              activeOpacity={0.75}
                            >
                              {isBusyCancel ? (
                                <ActivityIndicator size="small" color="#B42318" />
                              ) : (
                                <>
                                  <Trash2 size={13} color="#B42318" />
                                  <Text style={styles.cancelQueuedBtnText}>Hủy đơn chờ</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}
            {trackingFilter === 'active' &&
              organizedFeed.activeJobs.length === 0 &&
              organizedFeed.unlinkedQueuedRequests.length === 0 &&
              organizedFeed.historyJobs.length > 0 && (
              <View style={styles.emptyJobsBox}>
                <Text style={styles.emptyJobsTitle}>Hiện không có đơn nào đang chạy hoặc xếp hàng</Text>
                <TouchableOpacity
                  style={styles.emptyJobsAction}
                  onPress={() => setSection('create')}
                  accessibilityRole="button"
                  activeOpacity={0.75}
                >
                  <Plus size={17} color={Colors.primaryDark} />
                  <Text style={styles.emptyJobsActionText}>Tạo đơn giao nhận mới</Text>
                </TouchableOpacity>
              </View>
            )}
            {(trackingFilter === 'all' || trackingFilter === 'history') && organizedFeed.historyJobs.length > 0 && (
              <View style={styles.pipelineSectionGroup}>
                <View style={styles.historySectionHeaderRow}>
                  <Text style={styles.pipelineSectionLabel}>LỊCH SỬ THEO THÁNG & NGÀY</Text>
                  <Text style={styles.historyHeaderMeta}>
                    {historyTimeline.monthGroups.length} tháng · {organizedFeed.historyJobs.length} đợt
                  </Text>
                </View>

                {historyTimeline.availableMonths.length > 1 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.monthFilterRow}
                  >
                    <TouchableOpacity
                      style={[
                        styles.monthFilterChip,
                        selectedHistoryMonth === 'ALL' && styles.monthFilterChipActive,
                      ]}
                      onPress={() => setSelectedHistoryMonth('ALL')}
                      accessibilityRole="button"
                      accessibilityState={{ selected: selectedHistoryMonth === 'ALL' }}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.monthFilterChipText,
                          selectedHistoryMonth === 'ALL' && styles.monthFilterChipTextActive,
                        ]}
                      >
                        Tất cả tháng ({organizedFeed.historyJobs.length})
                      </Text>
                    </TouchableOpacity>
                    {historyTimeline.availableMonths.map((monthOpt) => {
                      const active = selectedHistoryMonth === monthOpt.monthKey;
                      return (
                        <TouchableOpacity
                          key={monthOpt.monthKey}
                          style={[styles.monthFilterChip, active && styles.monthFilterChipActive]}
                          onPress={() => setSelectedHistoryMonth(monthOpt.monthKey)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.monthFilterChipText,
                              active && styles.monthFilterChipTextActive,
                            ]}
                          >
                            {monthOpt.shortMonthLabel} ({monthOpt.count})
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                <View style={styles.historyMonthsStack}>
                  {(() => {
                    let visibleDayOrdinal = 0;
                    return historyTimeline.visibleMonthGroups.map((monthGroup) => {
                      const isMonthCollapsed = Boolean(collapsedHistoryMonths[monthGroup.monthKey]);
                      const MonthChevron = isMonthCollapsed ? ChevronDown : ChevronUp;
                      return (
                        <View key={monthGroup.monthKey} style={styles.historyMonthBlock}>
                          <TouchableOpacity
                            style={styles.historyMonthHeader}
                            onPress={() =>
                              setCollapsedHistoryMonths((prev) => ({
                                ...prev,
                                [monthGroup.monthKey]: !isMonthCollapsed,
                              }))
                            }
                            accessibilityRole="button"
                            accessibilityState={{ expanded: !isMonthCollapsed }}
                            activeOpacity={0.82}
                          >
                            <View style={styles.historyMonthHeaderLeft}>
                              <View style={styles.historyMonthIconBadge}>
                                <Calendar size={15} color={Colors.primaryDark} />
                              </View>
                              <View style={styles.flex}>
                                <Text style={styles.historyMonthTitle} numberOfLines={1}>
                                  {monthGroup.monthLabel}
                                </Text>
                                <Text style={styles.historyMonthSub} numberOfLines={1}>
                                  {monthGroup.dayCount} ngày · {monthGroup.totalCount} đợt giao
                                </Text>
                              </View>
                            </View>
                            <View style={styles.historyMonthHeaderRight}>
                              {monthGroup.succeededCount > 0 && (
                                <View style={styles.historyMonthKpiSuccess}>
                                  <Text style={styles.historyMonthKpiSuccessText}>
                                    ✓ {monthGroup.succeededCount}
                                  </Text>
                                </View>
                              )}
                              {monthGroup.attentionCount > 0 && (
                                <View style={styles.historyMonthKpiWarn}>
                                  <Text style={styles.historyMonthKpiWarnText}>
                                    ! {monthGroup.attentionCount}
                                  </Text>
                                </View>
                              )}
                              {monthGroup.cancelledOrFailedCount > 0 && (
                                <View style={styles.historyMonthKpiMuted}>
                                  <Text style={styles.historyMonthKpiMutedText}>
                                    {monthGroup.cancelledOrFailedCount} hủy/lỗi
                                  </Text>
                                </View>
                              )}
                              <MonthChevron size={16} color={Colors.textSecondary} />
                            </View>
                          </TouchableOpacity>

                          {!isMonthCollapsed && (
                            <View style={styles.historyDaysStack}>
                              {monthGroup.days.map((dayGroup) => {
                                const dayOrderIdx = visibleDayOrdinal;
                                visibleDayOrdinal += 1;
                                const isDayCollapsed =
                                  collapsedHistoryDays[dayGroup.dateKey] ?? dayOrderIdx >= 4;
                                const DayChevron = isDayCollapsed ? ChevronDown : ChevronUp;
                                const daySummaryParts = [
                                  dayGroup.isToday || dayGroup.isYesterday ? dayGroup.shortDateLabel : '',
                                  dayGroup.succeededCount > 0 ? `${dayGroup.succeededCount} hoàn tất` : '',
                                  dayGroup.attentionCount > 0 ? `${dayGroup.attentionCount} cần kiểm tra` : '',
                                  dayGroup.cancelledOrFailedCount > 0
                                    ? `${dayGroup.cancelledOrFailedCount} hủy/lỗi`
                                    : '',
                                ].filter(Boolean);
                                const dayCompactSubtitle =
                                  daySummaryParts.length > 0 ? daySummaryParts.join(' · ') : dayGroup.subtitle;

                                return (
                                  <View key={dayGroup.dateKey} style={styles.historyDayCard}>
                                    <TouchableOpacity
                                      style={[
                                        styles.historyDayHeader,
                                        !isDayCollapsed && styles.historyDayHeaderExpanded,
                                        dayGroup.isToday && styles.historyDayHeaderToday,
                                      ]}
                                      onPress={() =>
                                        setCollapsedHistoryDays((prev) => ({
                                          ...prev,
                                          [dayGroup.dateKey]: !isDayCollapsed,
                                        }))
                                      }
                                      accessibilityRole="button"
                                      accessibilityState={{ expanded: !isDayCollapsed }}
                                      activeOpacity={0.82}
                                    >
                                      <View
                                        style={[
                                          styles.historyDayCalLeaf,
                                          dayGroup.isToday && styles.historyDayCalLeafToday,
                                        ]}
                                      >
                                        <Text
                                          style={[
                                            styles.historyDayCalWeekday,
                                            dayGroup.isToday && styles.historyDayCalWeekdayToday,
                                          ]}
                                        >
                                          {dayGroup.weekdayShortLabel}
                                        </Text>
                                        <Text
                                          style={[
                                            styles.historyDayCalNumber,
                                            dayGroup.isToday && styles.historyDayCalNumberToday,
                                          ]}
                                        >
                                          {dayGroup.dayNumberLabel}
                                        </Text>
                                      </View>

                                      <View style={styles.flex}>
                                        <Text style={styles.historyDayTitle} numberOfLines={1}>
                                          {dayGroup.title}
                                        </Text>
                                        <Text style={styles.historyDaySub} numberOfLines={1}>
                                          {dayCompactSubtitle}
                                        </Text>
                                      </View>

                                      <View style={styles.historyDayHeaderRight}>
                                        <View style={styles.historyDayCountPill}>
                                          <Text style={styles.historyDayCountText}>
                                            {dayGroup.totalCount} đợt
                                          </Text>
                                        </View>
                                        <DayChevron size={15} color={Colors.textSecondary} />
                                      </View>
                                    </TouchableOpacity>

                                    {!isDayCollapsed &&
                                      dayGroup.entries.map((entry, idx) => {
                                        const effectiveJob =
                                          activeJob?.jobId === entry.job.jobId ? activeJob : entry.job;
                                        const info = getJobDisplayInfo(effectiveJob);
                                        const MethodIcon =
                                          info.authMethod === 'FACE_VERIFICATION' ? Camera : QrCode;
                                        const st = String(effectiveJob.status || '').toUpperCase();
                                        const iconBg =
                                          st === 'SUCCEEDED'
                                            ? '#ECFDF5'
                                            : st === 'CANCELLED'
                                            ? '#F1F5F9'
                                            : st === 'FAILED'
                                            ? '#FEF2F2'
                                            : st === 'RECOVERY_REQUIRED'
                                            ? '#FFF7ED'
                                            : '#EDF5FA';

                                        return (
                                          <TouchableOpacity
                                            key={entry.job.jobId}
                                            style={[styles.historyEntryRow, idx > 0 && styles.rowDivider]}
                                            onPress={() => openJob(entry.job.jobId)}
                                            accessibilityRole="button"
                                            activeOpacity={0.75}
                                          >
                                            <View style={[styles.historyEntryIconBox, { backgroundColor: iconBg }]}>
                                              {st === 'SUCCEEDED' ? (
                                                <CheckCircle2 size={16} color="#047857" strokeWidth={2.1} />
                                              ) : st === 'CANCELLED' ? (
                                                <X size={16} color="#64748B" strokeWidth={2.1} />
                                              ) : st === 'FAILED' ? (
                                                <AlertCircle size={16} color="#B42318" strokeWidth={2.1} />
                                              ) : st === 'RECOVERY_REQUIRED' ? (
                                                <AlertCircle size={16} color="#C2410C" strokeWidth={2.1} />
                                              ) : (
                                                <Package size={16} color={Colors.primaryDark} strokeWidth={1.9} />
                                              )}
                                            </View>

                                            <View style={styles.jobItemBody}>
                                              <View style={styles.historyEntryTopRow}>
                                                <Text style={styles.historyEntryTitle} numberOfLines={1}>
                                                  {userMessage(info.title, 'Nhiệm vụ giao hàng')}
                                                </Text>
                                                {!!entry.timeLabel && (
                                                  <View style={styles.historyEntryTimeWrap}>
                                                    <Clock size={11} color="#64748B" />
                                                    <Text style={styles.historyEntryTimeText}>
                                                      {entry.timeLabel}
                                                    </Text>
                                                  </View>
                                                )}
                                              </View>

                                              <Text style={styles.historyEntryRoute} numberOfLines={1}>
                                                {info.route}
                                                {info.recipientName ? ` · ${info.recipientName}` : ''}
                                              </Text>

                                              <View style={styles.jobMeta}>
                                                <View
                                                  style={[
                                                    styles.jobItemStatusBadge,
                                                    { backgroundColor: info.statusBg },
                                                  ]}
                                                >
                                                  <View
                                                    style={[
                                                      styles.jobStatusDot,
                                                      { backgroundColor: info.statusColor },
                                                    ]}
                                                  />
                                                  <Text
                                                    style={[
                                                      styles.jobItemStatusText,
                                                      { color: info.statusColor },
                                                    ]}
                                                  >
                                                    {info.statusLabel}
                                                  </Text>
                                                </View>
                                                <View style={styles.jobMethod}>
                                                  <MethodIcon size={12} color="#64748B" />
                                                  <Text style={styles.jobMethodText}>
                                                    {info.authMethod === 'FACE_VERIFICATION'
                                                      ? 'QR + khuôn mặt'
                                                      : 'Mã QR'}
                                                  </Text>
                                                </View>
                                              </View>
                                            </View>

                                            <ChevronRight size={16} color="#94A3B8" />
                                          </TouchableOpacity>
                                        );
                                      })}
                                  </View>
                                );
                              })}
                            </View>
                          )}
                        </View>
                      );
                    });
                  })()}
                </View>
              </View>
            )}
          </View>
        </>}
        {section === 'detail' && <View
          style={styles.detailBody}
          onLayout={(event) => {
            handoffCardYRef.current = event.nativeEvent.layout.y;
          }}
        >
          {submissionBanner && (
            <View
              style={[
                styles.submissionBanner,
                submissionBanner.kind === 'queued'
                  ? styles.submissionBannerQueued
                  : styles.submissionBannerRunning,
              ]}
            >
              <View style={styles.submissionBannerHeader}>
                <View style={styles.submissionBannerIcon}>
                  {submissionBanner.kind === 'queued' ? (
                    <Clock size={18} color="#B45309" />
                  ) : (
                    <CheckCircle2 size={18} color="#047857" />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.submissionBannerTitle}>{submissionBanner.title}</Text>
                  <Text style={styles.submissionBannerDesc}>{submissionBanner.message}</Text>
                </View>
                <TouchableOpacity
                  onPress={() => setSubmissionBanner(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Đóng thông báo gửi đơn"
                  style={styles.submissionDismissBtn}
                  activeOpacity={0.7}
                >
                  <X size={16} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <View style={styles.submissionBannerActions}>
                <TouchableOpacity
                  style={styles.submissionPrimaryBtn}
                  onPress={() => {
                    setSubmissionBanner(null);
                    setCreateStep('route');
                    setSection('create');
                  }}
                  accessibilityRole="button"
                  activeOpacity={0.85}
                >
                  <Plus size={15} color="#FFFFFF" />
                  <Text style={styles.submissionPrimaryBtnText}>Tạo tiếp đơn mới</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
          {!!jobError && <Text accessibilityRole="alert" style={styles.error}>{jobError}</Text>}
          {activeJob && activeJobInfo ? <>
            <View style={styles.jobDetailOverview}>
              <View style={styles.jobDetailStatusRow}>
                <View style={styles.detailBadgesRow}>
                  <View style={[styles.priorityMiniBadge, { backgroundColor: activeJobInfo.priorityBg }]}>
                    <Text style={[styles.priorityMiniText, { color: activeJobInfo.priorityColor }]}>
                      {activeJobInfo.priorityLabel}
                    </Text>
                  </View>
                  <View style={[styles.jobItemStatusBadge, { backgroundColor: activeJobInfo.statusBg }]}>
                    <View style={[styles.jobStatusDot, { backgroundColor: activeJobInfo.statusColor }]} />
                    <Text style={[styles.jobItemStatusText, { color: activeJobInfo.statusColor }]}>{activeJobInfo.statusLabel}</Text>
                  </View>
                </View>
              </View>
              <Text style={styles.detailTitle} accessibilityRole="header">
                {userMessage(activeJobInfo.title, 'Nhiệm vụ giao hàng')}
              </Text>
              <View style={styles.detailRoute}>
                <View style={styles.detailRouteRow}>
                  <Text style={styles.detailRouteMarker}>A</Text>
                  <View style={styles.flex}>
                    <Text style={styles.detailRouteLabel}>Điểm lấy hàng</Text>
                    <Text style={styles.detailRouteName}>{activeJobInfo.fromText}</Text>
                  </View>
                </View>
                <View style={styles.detailRouteRow}>
                  <Text style={styles.detailRouteMarker}>B</Text>
                  <View style={styles.flex}>
                    <Text style={styles.detailRouteLabel}>Điểm giao hàng</Text>
                    <Text style={styles.detailRouteName}>{activeJobInfo.toText}</Text>
                  </View>
                </View>
              </View>
              <View style={styles.jobMethod}>
                {isFaceJob ? <Camera size={14} color="#BDD3E2" /> : <QrCode size={14} color="#BDD3E2" />}
                <Text style={styles.detailCode}>{activeJobInfo.authMethodLabel}</Text>
              </View>
            </View>
            {isSosHandover ? (
              isFocused && appState === 'active' && <DeliverySosHandoverCard key={scope + activeJob.jobId} jobId={activeJob.jobId} />
            ) : <>
            <View style={styles.stepProgressCard}>
              {!!qrStepFeedback(currentStep) && <Text accessibilityRole="alert" style={styles.error}>{qrStepFeedback(currentStep)}</Text>}
              {currentStepCode === 'AUTH_RECEIVER' && activeJob.steps?.some(s => s.stepCodeSnapshot === 'PREPARE_SOS') && (
                <Text style={styles.small}>{receiverTimeoutGuidance(currentStep)}</Text>
              )}
              <View style={styles.stepProgressHeader}>
                <View style={styles.stepProgressIcon}>
                  {activeJob.status === 'QUEUED' || activeJob.status === 'SUSPENDED' || activeJob.status === 'SUSPENDING' ? (
                    <Clock size={20} color={Colors.warningText} />
                  ) : activeJob.status === 'SUCCEEDED' ? (
                    <CheckCircle2 size={20} color={Colors.successText} />
                  ) : faceContext ? (
                    <Camera size={20} color={Colors.primaryDark} />
                  ) : qrContext ? (
                    <QrCode size={20} color={Colors.primaryDark} />
                  ) : (
                    <Truck size={20} color={Colors.primaryDark} />
                  )}
                </View>
                <Text style={styles.stepProgressTitle} accessibilityRole="header">
                  {activeJob.status === 'SUCCEEDED'
                    ? 'Nhiệm vụ đã hoàn tất'
                    : activeJob.status === 'RECOVERY_REQUIRED'
                    ? 'Cần kiểm tra robot và thùng hàng'
                    : activeJob.cancelRequestedAt
                    ? 'Đang xử lý yêu cầu hủy'
                    : activeJob.status === 'FAILED'
                    ? 'Nhiệm vụ gặp lỗi'
                    : activeJob.status === 'CANCELLED'
                    ? 'Nhiệm vụ đã hủy'
                    : activeJob.status === 'SUSPENDING'
                    ? 'Đang tạm dừng nhiệm vụ'
                    : activeJob.status === 'SUSPENDED'
                    ? 'Nhiệm vụ đang tạm hoãn'
                    : currentStepCode === 'AUTH_SENDER'
                    ? 'Xác thực người gửi bằng mã QR'
                    : currentStepCode === 'AUTH_RECEIVER'
                    ? isFaceJob ? 'Xác thực người nhận bằng khuôn mặt' : 'Xác thực người nhận bằng mã QR'
                    : currentStep
                    ? getDeliveryStepLabel(
                        currentStep.stepCodeSnapshot,
                        activeJobMethod,
                        currentStep.stepTypeSnapshot
                      ).replace(/^\d+\.\s*/, '')
                    : activeJob.status === 'ACCEPTED'
                    ? 'Robot đã nhận nhiệm vụ'
                    : activeJobInfo.queuePosition
                    ? `Đơn đang ở vị trí ${activeJobInfo.statusLabel}`
                    : 'Chờ điều phối robot'}
                </Text>
              </View>
              <Text style={styles.stepProgressDesc}>
                {activeJob.status === 'SUCCEEDED'
                  ? 'Hàng đã được bàn giao tại điểm nhận.'
                  : activeJob.status === 'FAILED' || activeJob.status === 'CANCELLED'
                  ? 'Đã kết thúc luồng bàn giao.'
                  : activeJob.status === 'SUSPENDING' || activeJob.status === 'SUSPENDED'
                  ? 'Hệ thống đang tạm giữ nhiệm vụ và sẽ tiếp tục khi robot sẵn sàng.'
                  : activeJob.status === 'QUEUED'
                  ? 'Hệ thống sẽ điều robot đến điểm lấy hàng ngay khi robot hoàn thành nhiệm vụ ưu tiên trước đó.'
                  : currentStep?.stepCodeSnapshot === 'MOVE_SENDER'
                  ? 'Robot đang tự hành di chuyển đến Điểm lấy hàng A. Vui lòng đợi Robot tới nơi, nút hiện mã QR sẽ tự động kích hoạt.'
                  : currentStep?.stepCodeSnapshot === 'AUTH_SENDER'
                  ? 'Robot đã đến điểm lấy hàng. Đưa mã QR trước camera robot để mở ngăn hàng.'
                  : currentStep?.stepCodeSnapshot === 'UNLOCK_SENDER'
                  ? 'Quét QR thành công! Robot đang mở khóa Servo ngăn tủ để bạn đặt hàng vào...'
                  : currentStep?.stepCodeSnapshot === 'PAYLOAD_SENDER'
                  ? 'Hãy đặt đủ hàng vào thùng rồi bấm nút "Xác nhận đã bỏ hàng vào thùng" bên dưới.'
                  : currentStep?.stepCodeSnapshot === 'CLOSE_SENDER'
                  ? 'Hãy đóng nắp ngăn tủ, để tay ra khỏi cơ cấu khóa rồi bấm nút bên dưới để Robot đóng Servo.'
                  : currentStep?.stepCodeSnapshot === 'LOCK_SENDER'
                  ? 'Robot đang điều khiển đóng & khóa Servo ngăn tủ (A)...'
                  : currentStep?.stepCodeSnapshot === 'VERIFY_SENDER'
                  ? 'Hãy kiểm tra nắp tủ đã khóa chắc chắn và bấm xác nhận bên dưới.'
                  : currentStep?.stepCodeSnapshot === 'MOVE_RECEIVER'
                  ? isFaceJob
                    ? 'Robot đang vận chuyển hàng đến Điểm giao hàng B. Khi tới nơi, camera robot sẽ bật xác thực khuôn mặt người nhận.'
                    : 'Robot đang vận chuyển hàng đến Điểm giao hàng B...'
                  : currentStep?.stepCodeSnapshot === 'AUTH_RECEIVER'
                  ? isFaceJob
                    ? `Robot đã đến Điểm B! ${
                        faceRuntimeState?.expectedPersonName || 'Người nhận'
                      } vui lòng đứng trước Camera Robot để xác thực khuôn mặt mở tủ lấy hàng.`
                    : 'Robot đã đến điểm giao hàng. Người nhận đưa mã QR trước camera robot để mở ngăn hàng.'
                  : currentStep?.stepCodeSnapshot === 'UNLOCK_RECEIVER'
                  ? isFaceJob
                    ? 'Xác thực khuôn mặt người nhận thành công! Robot đang mở khóa Servo ngăn tủ để bạn lấy hàng...'
                    : 'Quét QR thành công! Robot đang mở khóa Servo ngăn tủ để bạn lấy hàng...'
                  : currentStep?.stepCodeSnapshot === 'PAYLOAD_RECEIVER'
                  ? 'Hãy lấy hàng khỏi thùng rồi bấm nút "Xác nhận đã lấy / giao hàng" bên dưới.'
                  : currentStep?.stepCodeSnapshot === 'CLOSE_RECEIVER'
                  ? 'Hãy đóng nắp ngăn tủ, để tay ra khỏi cơ cấu khóa rồi bấm nút bên dưới để Robot đóng Servo.'
                  : currentStep?.stepCodeSnapshot === 'LOCK_RECEIVER'
                  ? 'Robot đang điều khiển đóng & khóa Servo ngăn tủ (B)...'
                  : currentStep?.stepCodeSnapshot === 'VERIFY_RECEIVER'
                  ? 'Hãy kiểm tra nắp tủ đã khóa chắc chắn và bấm xác nhận hoàn tất giao nhận.'
                  : 'Theo dõi chỉ dẫn hiển thị trên màn hình.'}
              </Text>
              {activeJob.status === 'QUEUED' && !activeJob.cancelRequestedAt && (
                <View style={styles.queuedTimelineBox}>
                  <View style={styles.queuedStepsRow}>
                    <View style={styles.queuedStepItem}>
                      <View style={[styles.queuedStepDot, styles.queuedStepDotDone]} />
                      <Text style={styles.queuedStepLabelDone}>Đã xếp hàng</Text>
                    </View>
                    <View style={styles.queuedStepConnector} />
                    <View style={styles.queuedStepItem}>
                      <View style={[styles.queuedStepDot, styles.queuedStepDotActive]} />
                      <Text style={styles.queuedStepLabelActive}>Chờ robot rảnh</Text>
                    </View>
                    <View style={styles.queuedStepConnector} />
                    <View style={styles.queuedStepItem}>
                      <View style={styles.queuedStepDot} />
                      <Text style={styles.queuedStepLabel}>Xuất phát tới A</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    style={styles.detailCreateAnotherBtn}
                    onPress={() => {
                      setCreateStep('route');
                      setSection('create');
                    }}
                    accessibilityRole="button"
                    activeOpacity={0.8}
                  >
                    <Plus size={15} color={Colors.primaryDark} />
                    <Text style={styles.detailCreateAnotherText}>Tạo thêm đơn vào hàng đợi</Text>
                  </TouchableOpacity>
                </View>
              )}

              {!!activeJob.failureReason && <Text style={styles.error}>{activeJob.failureReason}</Text>}
              {runningStep && !!assignedAccount && (
                <View style={styles.stepAssignee}>
                  <User size={15} color={Colors.primaryDark} />
                  <Text style={styles.stepAssigneeText}>
                    {phase === 'sender'
                      ? `Người gửi: ${myTurn ? 'Bạn' : 'Nhân viên gửi'}`
                      : `Người nhận: ${myTurn ? 'Bạn' : snapshot?.delivery?.recipientName || 'Nhân viên nhận hàng'}`}
                  </Text>
                </View>
              )}
              {snapshot?.delivery?.expectedReceiverAccountId &&
                senderAccountId &&
                snapshot.delivery.expectedReceiverAccountId.toLowerCase() === senderAccountId &&
                ['QUEUED', 'ACCEPTED', 'RUNNING'].includes(activeJob.status) &&
                phase !== 'receiver' && (
                  <View style={styles.receiverWaitingStrip}>
                    <Clock size={14} color="#0369A1" />
                    <Text style={styles.receiverWaitingText}>
                      Bạn là người nhận đơn này · Màn hình đang tự động theo dõi robot và sẽ mở bước quét mã / nhận hàng ngay khi robot tới điểm giao.
                    </Text>
                  </View>
                )}
              {runningStep && !myTurn && <Text style={styles.muted}>Đang chờ nhân viên được phân công thực hiện bước này.</Text>}
            </View>

            <View
              onLayout={(event) => {
                handoffActionOffsetYRef.current = event.nativeEvent.layout.y;
              }}
              style={styles.handoffControlAnchor}
            >
              {(isVerifiedForActiveJob || isFaceVerifiedForActiveJob) && (
                <View style={styles.qrVerifiedBanner}>
                  <CheckCircle2 size={18} color="#16A34A" />
                  <View style={styles.flex}>
                    <Text style={styles.qrVerifiedBannerTitle}>
                      {isFaceVerifiedForActiveJob
                        ? recentFaceVerified?.purpose === 'DELIVERY_SENDER'
                          ? 'Đã xác thực khuôn mặt người gửi thành công'
                          : 'Đã xác thực khuôn mặt người nhận thành công'
                        : recentQrVerified?.purpose === 'DELIVERY_SENDER'
                        ? 'Đã quét QR nhận hàng thành công'
                        : 'Đã quét QR giao hàng thành công'}
                    </Text>
                    <Text style={styles.qrVerifiedBannerSub}>
                      {response
                        ? 'Hãy bấm nút xác nhận và đóng Servo bên dưới.'
                        : 'Robot đang mở khóa Servo, nút xác nhận sẽ hiển thị ngay bên dưới...'}
                    </Text>
                  </View>
                </View>
              )}

              {/* Nhánh FACE_VERIFICATION ở chặng người nhận (Điểm B): không hiển thị nút QR */}
              {isFaceStageActive && !response && faceRuntimeState && faceRuntimeState.stage !== 'VERIFIED' && (
                <View
                  style={[
                    styles.faceRuntimeCard,
                    (faceRuntimeState.stage === 'MISMATCH' ||
                      faceRuntimeState.stage === 'EXPIRED' ||
                      faceRuntimeState.stage === 'FAILED') &&
                      styles.faceRuntimeCardWarn,
                  ]}
                >
                  <View style={styles.faceRuntimeHeader}>
                    <Camera
                      size={18}
                      color={
                        faceRuntimeState.stage === 'MISMATCH' ||
                        faceRuntimeState.stage === 'EXPIRED' ||
                        faceRuntimeState.stage === 'FAILED'
                          ? '#DC2626'
                          : '#0369A1'
                      }
                    />
                    <Text style={styles.faceRuntimeTitle}>
                      {userMessage(faceRuntimeState.title, 'Trạng thái xác thực khuôn mặt')}
                    </Text>
                  </View>
                  <Text style={styles.faceRuntimeActor}>
                    Người cần đứng trước Camera Robot: {faceRuntimeState.expectedPersonName}
                  </Text>
                  <Text style={styles.faceRuntimeMessage}>{faceRuntimeState.message}</Text>
                  {faceRuntimeState.remainingSeconds !== null && (
                    <Text style={styles.faceRuntimeTimer}>
                      {faceRuntimeState.remainingSeconds > 0
                        ? `Thời gian cửa sổ quét khuôn mặt còn: ${faceRuntimeState.remainingSeconds}s`
                        : 'Cửa sổ quét khuôn mặt đã hết hạn.'}
                    </Text>
                  )}
                  <View style={styles.faceRuntimeActions}>
                    <TouchableOpacity
                      style={[styles.smallButton, { minHeight: 44, paddingHorizontal: 14 }]}
                      onPress={() => {
                        void refreshSelectedJob(activeJob.jobId).catch(() => {});
                      }}
                      activeOpacity={0.8}
                    >
                      <RefreshCw size={15} color={Colors.primary} />
                      <Text style={styles.link}>Làm mới</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {!isFaceStageActive && !qrContext && !response && runningStep?.stepTypeSnapshot === 'AUTHENTICATE' && myTurn && (
                <Text style={styles.small}>Đang chờ bước xác thực bằng mã QR sẵn sàng.</Text>
              )}

              {response && <View style={styles.handoffActionHighlight}>
                <Text style={styles.handoffActionCaption}>
                  {response.responseType === 'PAYLOAD_CONFIRMED'
                    ? (phase === 'sender'
                      ? 'Đặt hàng vào thùng rồi xác nhận.'
                      : 'Lấy hàng khỏi thùng rồi xác nhận.')
                    : response.responseType === 'DOOR_CLOSED'
                    ? 'Đóng nắp thùng và rút tay khỏi cơ cấu khóa.'
                    : 'Kiểm tra nắp thùng đã khóa chắc.'}
                </Text>
                {response.responseType === 'PAYLOAD_CONFIRMED' && Array.isArray(response.data?.items) &&
                  response.data.items.map((item: any, index: number) => <Text key={index} style={styles.small}>{item.item_name || item.item_code || 'Hàng được giao'} · {item.quantity} {item.unit || ''}</Text>)}
              </View>}
            </View>
            </>}
            <DeliveryCancelAction
              key={`${scope}:${activeJob.jobId}`}
              snapshot={{ job: activeJob, delivery: snapshot?.delivery }}
              accountId={user?.accountId || ''}
              refresh={refreshSelectedJob}
              unavailable={!!jobError || isSendingStepResponse}
            />
          </> : !jobError && (
            <View style={styles.emptyJobsBox}>
              <ActivityIndicator color={Colors.actionSurface} />
              <Text style={styles.emptyJobsText}>Đang tải chi tiết giao nhận…</Text>
            </View>
          )}
        </View>}
        {section === 'create' && (hasMatchingPendingAttempt ? (
            <View style={styles.groupCard}>
              <Text style={styles.heading} accessibilityRole="header">Yêu cầu đang chờ</Text>
              <Text style={styles.muted}>
                Lần thử lại sẽ dùng thông tin đã gửi trong yêu cầu trước đó.
              </Text>
              <Text selectable style={styles.small}>
                {attemptRef.current?.requestId || 'Đang xác định kết quả tạo yêu cầu...'}
              </Text>
              <TouchableOpacity
                style={[styles.smallButton, { alignSelf: 'flex-start' }]}
                onPress={handleDiscardPendingAttempt}
                disabled={isSubmitting}
              >
                <X size={14} color={Colors.danger} />
                <Text style={[styles.link, { color: Colors.danger }]}>Bỏ lần thử lại và tạo mới</Text>
              </TouchableOpacity>
            </View>
        ) : (
        <View style={styles.createTaskContainer}>
          <View
            style={styles.wizardProgress}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 1, max: CREATE_STEPS.length, now: createStepIndex + 1 }}
          >
            <Text style={styles.wizardProgressLabel}>Bước {createStepIndex + 1}/{CREATE_STEPS.length}</Text>
            <View style={styles.wizardProgressTrack}>
              {CREATE_STEPS.map((step, index) => (
                <View key={step} style={[
                  styles.wizardProgressSegment,
                  index < createStepIndex && styles.wizardProgressCompleted,
                  index === createStepIndex && styles.wizardProgressActive,
                ]} />
              ))}
            </View>
          </View>

          {createStep === 'route' && <View style={styles.groupCard}>
            <View style={styles.groupHeaderRow}>
              <View style={styles.groupIcon}><MapPin size={20} color={Colors.primaryDark} /></View>
              <Text style={[styles.groupTitle, styles.flex]} accessibilityRole="header">Lộ trình và người nhận</Text>
            </View>
            <View style={styles.mapSelectorRow}>
              <Text style={styles.fieldLabel}>Bản đồ</Text>
              {availableMaps.length > 1 ? (
                <TouchableOpacity
                  style={styles.mapSelectBtn}
                  onPress={() => setShowMapSheet(true)}
                  accessibilityRole="button"
                  activeOpacity={0.8}
                >
                  <Text style={styles.mapSelectBtnText}>{activeMap?.mapName || 'Chọn bản đồ'}</Text>
                  <ChevronDown size={15} color={Colors.primaryDark} />
                </TouchableOpacity>
              ) : (
                <Text style={styles.mapReadOnlyText}>
                  {activeMap?.mapName || (isLoadingFacility ? 'Đang tải…' : 'Chưa có bản đồ hoạt động')}
                </Text>
              )}
            </View>
            <View style={styles.routeCard}>
              <View style={styles.routeLeg}>
                <View style={styles.routeMarkerA}><Text style={styles.routeMarkerLetter}>A</Text></View>
                <TouchableOpacity
                  style={[styles.flex, styles.routeSelectBox]}
                  onPress={() => setShowPickupRoomModal(true)}
                  disabled={senderDutyRooms.length <= 1}
                  accessibilityRole={senderDutyRooms.length > 1 ? 'button' : undefined}
                  activeOpacity={0.75}
                >
                  <View style={styles.flex}>
                    <Text style={styles.routeLegLabel}>Điểm lấy hàng · Phòng trực của bạn</Text>
                    <Text style={[styles.routeRoomName, senderDutyReason && styles.error]}>
                      {selectedPickupDuty?.room.roomName || senderDutyReason || 'Đang xác định ca trực…'}
                    </Text>
                  </View>
                  {senderDutyRooms.length > 1 && <ChevronRight size={18} color={Colors.primaryDark} />}
                </TouchableOpacity>
              </View>
              <View style={styles.routeDividerRow}><View style={styles.routeDottedLine} /></View>
              <View style={styles.routeLeg}>
                <View style={styles.routeMarkerB}><Text style={styles.routeMarkerLetter}>B</Text></View>
                <TouchableOpacity
                  style={[styles.flex, styles.routeSelectBox]}
                  onPress={() => setShowDeliveryRoomModal(true)}
                  disabled={!activeMap || isLoadingFacility}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !activeMap || isLoadingFacility }}
                  activeOpacity={0.75}
                >
                  <View style={styles.flex}>
                    <Text style={styles.routeLegLabel}>Điểm giao hàng</Text>
                    <Text style={[styles.routeRoomName, !deliveryRoom && styles.routeEndpointPlaceholder]}>
                      {deliveryRoom ? deliveryRoom.roomName : 'Chọn phòng giao hàng'}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={Colors.primaryDark} />
                </TouchableOpacity>
              </View>
            </View>
            <Text style={styles.fieldLabel}>Nhân viên nhận hàng</Text>
            <StaffOnDutyPicker
              mapId={activeMap?.mapId}
              roomId={deliveryRoom?.roomId}
              roomName={deliveryRoom?.roomName}
              selectedStaff={selectedReceiverStaff}
              onSelect={handleStaffSelect}
              onClear={handleClearStaff}
              excludeAccountId={currentSenderAccount?.accountId || user?.accountId}
              disabled={isSubmitting || !!attemptRef.current}
            />
            {roomDutyWarning && (
              <View style={styles.roomDutyWarningBox}>
                <AlertCircle size={14} color="#D97706" />
                <Text style={styles.roomDutyWarningText}>{roomDutyWarning}</Text>
              </View>
            )}
            {!deliveryRoom && (
              <Text style={styles.smallHelper}>Chọn nhân viên đang trực để tự điền phòng nhận.</Text>
            )}
          </View>}

          {createStep === 'auth' && <View style={styles.groupCard}>
            <View style={styles.groupHeaderRow}>
              <View style={styles.groupIcon}><ShieldCheck size={20} color={Colors.primaryDark} /></View>
              <Text style={[styles.groupTitle, styles.flex]} accessibilityRole="header">Xác thực giao nhận</Text>
            </View>
            {AUTH_MODE_OPTIONS.map((option) => {
              const selected = authMode === option.id;
              const Icon = option.icon;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[styles.sheetRadioItem, selected && styles.sheetRadioItemSelected]}
                  onPress={() => { if (!selected) handleSelectAuthMode(option.id); }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={option.title}
                  activeOpacity={0.8}
                >
                  <View style={[styles.sheetRadioIconCircle, { backgroundColor: option.background }]}>
                    <Icon size={20} color={option.color} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.sheetRadioTitle}>{option.title}</Text>
                    <Text style={styles.sheetRadioSub}>{option.description}</Text>
                  </View>
                  <View style={[styles.itemTypeIndicator, selected && styles.itemTypeIndicatorSelected]}>
                    {selected && <Check size={11} strokeWidth={3} color={Colors.textInverse} />}
                  </View>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              style={styles.guideToggleBtn}
              onPress={() => setShowAuthGuideDetail((visible) => !visible)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAuthGuideDetail }}
              activeOpacity={0.7}
            >
              <Text style={styles.guideToggleBtnText}>Hướng dẫn xác thực</Text>
              <ChevronDown size={15} color={Colors.primaryDark} style={showAuthGuideDetail && styles.chevronExpanded} />
            </TouchableOpacity>
            {showAuthGuideDetail && (
              <View style={styles.authGuideDetailBox}>
                <Text style={styles.authGuideDetailText}>
                  {authMode === 'no_auth'
                    ? 'Khi robot đến nơi, mở nhiệm vụ và hiển thị mã QR để robot quét. Sau đó làm theo hướng dẫn trên màn hình.'
                    : authMode === 'qr'
                    ? '• Hộc chứa hàng được robot khóa chặt bằng chốt Servo điện tử.\n• Khi robot đến nơi, Staff App sẽ hiển thị mã QR trên màn hình.\n• Đưa mã QR trước camera robot để mở khóa Servo và lấy hàng.'
                    : '• Người giao tại Điểm A luôn hiển thị mã QR trên điện thoại để Robot quét mở ngăn (không cần avatar READY).\n• Chỉ người nhận tại Điểm B phải có ảnh đại diện được Admin duyệt (READY) và đứng trước Camera Robot để xác thực khuôn mặt mở khóa Servo.'}
                </Text>
              </View>
            )}

            {authMode === 'face' && (
              <View style={styles.faceReadinessPanel}>
                <View style={styles.faceReadinessHeader}>
                  <View style={styles.flex}>
                    <Text style={styles.faceReadinessHeading}>Khuôn mặt người nhận</Text>
                    <Text style={styles.faceReadinessSub}>{receiver}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.smallButton, styles.faceRefreshButton]}
                    disabled={isLoadingFaceStatus}
                    accessibilityRole="button"
                    accessibilityLabel="Làm mới trạng thái khuôn mặt"
                    onPress={() => {
                      setSubmitIssue('');
                      void refreshFaceReadiness();
                    }}
                  >
                    {isLoadingFaceStatus
                      ? <ActivityIndicator size="small" color={Colors.primaryDark} />
                      : <RefreshCw size={16} color={Colors.primaryDark} />}
                  </TouchableOpacity>
                </View>
                <Text accessibilityLiveRegion="polite" style={[
                  styles.faceReadinessMessage,
                  faceReadiness.ready && !isLoadingFaceStatus && styles.faceReadinessMessageReady,
                ]}>
                  {isLoadingFaceStatus
                    ? 'Đang kiểm tra ảnh của người nhận…'
                    : faceReadiness.ready
                      ? 'Ảnh đã được duyệt. Người nhận có thể xác thực bằng khuôn mặt.'
                      : faceReadiness.summaryMessage}
                </Text>
              </View>
            )}
          </View>}

          {createStep === 'items' && <>
            <View style={styles.groupCard}>
              <View style={styles.groupHeaderRow}>
                <View style={styles.groupIcon}><Package size={20} color={Colors.primaryDark} /></View>
                <Text style={[styles.groupTitle, styles.flex]} accessibilityRole="header">Hàng cần vận chuyển</Text>
              </View>
              <Text style={styles.fieldLabel}>Loại hàng</Text>
              <View style={styles.itemTypeGrid}>
                {DELIVERY_ITEM_TYPES.map((task) => {
                  const isActive = selectedTasks.includes(task.id);
                  return (
                    <TouchableOpacity
                      key={task.id}
                      style={[styles.itemTypeOption, isActive && styles.itemTypeSelected]}
                      onPress={() => {
                        editedItem.current = true;
                        setSelectedTasks([task.id]);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: isActive }}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.itemTypeLabel, isActive && styles.itemTypeLabelSelected]}>{task.label}</Text>
                      <View style={[styles.itemTypeIndicator, isActive && styles.itemTypeIndicatorSelected]}>
                        {isActive && <Check size={11} color={Colors.textInverse} strokeWidth={3} />}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Tên hàng */}
              <Text style={styles.fieldLabel}>Tên vật phẩm</Text>
              <View style={styles.inputContainer}>
                <TextInput
                  style={styles.textInput}
                  value={itemName}
                  onChangeText={(value) => {
                    editedItem.current = true;
                    setItemName(value);
                  }}
                  accessibilityLabel="Tên vật phẩm"
                  returnKeyType="done"
                  placeholder="Nhập tên vật phẩm"
                  placeholderTextColor="#A1A1AA"
                />
              </View>

              {/* Số lượng: QuantityStepper */}
              <QuantityStepper
                value={quantity}
                onChangeValue={(value) => {
                  editedItem.current = true;
                  setQuantity(value);
                }}
                unit={currentItemUnit}
                disabled={isSubmitting || !!attemptRef.current}
              />
            </View>

            {/* NHÓM 4: THÔNG TIN BỔ SUNG */}
            <View style={styles.groupCard}>
              <TouchableOpacity
                style={styles.optionsToggle}
                onPress={() => setShowOptions((visible) => !visible)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showOptions }}
                activeOpacity={0.75}
              >
                <View style={styles.groupIcon}><SlidersHorizontal size={20} color={Colors.primaryDark} /></View>
                <View style={styles.flex}>
                  <Text style={styles.groupTitle}>Ưu tiên và ghi chú</Text>
                  <Text style={styles.muted}>{PRIORITY_LABELS[priority]}{notes.trim() ? ' · Có ghi chú' : ''}</Text>
                </View>
                <ChevronDown size={18} color={Colors.textSecondary} style={showOptions && styles.chevronExpanded} />
              </TouchableOpacity>
              {showOptions && (
                <View style={styles.optionsFields}>
                  <Text style={styles.fieldLabel}>Mức độ ưu tiên</Text>
                  <View style={styles.segmentedControl}>
                    {(['low', 'normal', 'high'] as const).map((level) => {
                      const isActive = priority === level;
                      const label = PRIORITY_LABELS[level];
                      return (
                        <TouchableOpacity
                          key={level}
                          style={[styles.segmentBtn, isActive && styles.segmentBtnActive]}
                          onPress={() => setPriority(level)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.segmentBtnText, isActive && styles.segmentBtnTextActive]}>
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Ghi chú */}
                  <Text style={styles.fieldLabel}>Ghi chú giao nhận</Text>
                  <View style={[styles.inputContainer, { minHeight: 80, alignItems: 'stretch' }]}>
                    <TextInput
                      multiline
                      style={[styles.textInput, { minHeight: 70, textAlignVertical: 'top' }]}
                      value={notes}
                      onChangeText={setNotes}
                      accessibilityLabel="Ghi chú giao nhận"
                      placeholder="Nhập ghi chú nếu cần"
                      placeholderTextColor="#A1A1AA"
                    />
                  </View>
                </View>
              )}
            </View>
          </>}

          {createStep === 'review' && <>
            <Text style={styles.heading} accessibilityRole="header">Kiểm tra trước khi gửi</Text>
            {reviewSections.map(({ step, title, icon: Icon, fields }) => (
              <View key={step} style={styles.groupCard}>
                <View style={styles.groupHeaderRow}>
                  <View style={styles.groupIcon}><Icon size={19} color={Colors.primaryDark} /></View>
                  <Text style={[styles.groupTitle, styles.flex]} accessibilityRole="header">{title}</Text>
                  <TouchableOpacity
                    style={styles.reviewEdit}
                    accessibilityRole="button"
                    accessibilityLabel={`Sửa ${title.toLowerCase()}`}
                    disabled={isSubmitting}
                    onPress={() => goToCreateStep(step)}
                  >
                    <Text style={styles.reviewEditText}>Sửa</Text>
                  </TouchableOpacity>
                </View>
                {fields.map(({ label, value }) => (
                  <View key={label} style={styles.reviewField}>
                    <Text style={styles.reviewLabel}>{label}</Text>
                    <Text style={styles.reviewValue}>{value || 'Chưa chọn'}</Text>
                  </View>
                ))}
              </View>
            ))}
          </>}
        </View>
        ))}

        {section === 'patrol' && (
          <StaffPatrolWorkspace
            key={`patrol-${patrolViewNonce}`}
            activeMap={activeMap}
            availableMaps={availableMaps}
            onSelectMap={handleSelectMap}
            allEndpoints={allEndpoints}
            rooms={rooms}
            allJobs={allServerJobs}
            isScreenFocused={isFocused && section === 'patrol'}
            initialSubView={patrolSubView}
            onRefreshParentJobs={handleRefreshPatrolParentJobs}
            onOpenFullMap={handleOpenFullMapFromPatrol}
            onPatrolListMutated={syncQuickPatrolState}
          />
        )}
      </ScrollView>
      {showCreateFooter && (
        <View style={[styles.actionFooter, { paddingBottom: dockClearance }]}>
          <View style={[styles.shell, styles.actionFooterContent]}>
            {!!formFeedback && (
              <View style={styles.formFeedbackRow}>
                <AlertCircle size={15} color={Colors.primaryDark} />
                <Text accessibilityLiveRegion="polite" style={styles.formFeedback}>{formFeedback}</Text>
              </View>
            )}
            <View style={styles.wizardActions}>
              {!hasMatchingPendingAttempt && createStepIndex > 0 && (
                <TouchableOpacity
                  style={styles.wizardBackButton}
                  accessibilityRole="button"
                  disabled={isSubmitting}
                  accessibilityState={{ disabled: isSubmitting }}
                  onPress={() => goToCreateStep(CREATE_STEPS[createStepIndex - 1])}
                  activeOpacity={0.8}
                >
                  <ArrowLeft size={17} color={Colors.primaryDark} />
                  <Text style={styles.wizardBackText}>Quay lại</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                disabled={!canContinueCreate}
                style={[
                  styles.submitButton,
                  styles.flex,
                  !canContinueCreate && styles.submitButtonDisabled,
                ]}
                onPress={() => {
                  if (isFinalCreateStep) void handleSubmit();
                  else goToCreateStep(CREATE_STEPS[createStepIndex + 1]);
                }}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canContinueCreate, busy: isSubmitting }}
              >
                {isSubmitting && <ActivityIndicator color={Colors.textInverse} size="small" />}
                <Text style={styles.submitButtonText}>
                  {isSubmitting ? 'Đang gửi…' : isFinalCreateStep ? submitLabel : 'Tiếp tục'}
                </Text>
                {!isFinalCreateStep && <ArrowRight size={18} color={Colors.textInverse} />}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
      {showHandoffFooter && (
        <View style={[styles.actionFooter, { paddingBottom: dockClearance }]}>
          <View style={[styles.shell, styles.actionFooterContent]}>
            {qrContext && (
              <TouchableOpacity
                style={styles.submitButton}
                onPress={() => setScan(qrContext)}
                accessibilityRole="button"
                activeOpacity={0.85}
              >
                <QrCode size={20} color={Colors.textInverse} />
                <Text style={styles.submitButtonText}>Hiện mã QR cho robot quét</Text>
              </TouchableOpacity>
            )}
            {!qrContext && response && (
              <TouchableOpacity
                style={[styles.submitButton, (!canRespond || isSendingStepResponse) && styles.submitButtonDisabled]}
                disabled={!canRespond || isSendingStepResponse}
                onPress={() => { void handleRespondStep(); }}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canRespond || isSendingStepResponse, busy: isSendingStepResponse }}
                activeOpacity={0.85}
              >
                {isSendingStepResponse
                  ? <ActivityIndicator color={Colors.textInverse} size="small" />
                  : <PackageCheck size={20} color={Colors.textInverse} />}
                <Text style={styles.submitButtonText}>
                  {respondedStepId === runningStep?.jobStepId ? 'Đã gửi, chờ cập nhật' : responseLabel}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
      {scan && (
        <QRScannerModal
          key={scan.jobId + scan.stepId + scan.accountId}
          jobId={scan.jobId}
          purpose={scan.purpose}
          stepId={scan.stepId}
          assignedAccountId={scan.accountId}
          jobSnapshot={activeJob}
          initialTab="show_qr"
          onClose={() => {
            setScan(null);
            if (activeJob?.jobId) {
              void refreshSelectedJob(activeJob.jobId);
            }
          }}
          onQrVerified={() => handleQrVerifiedRedirect(scan)}
          onVerify={raw => verifyDeliveryQr(scan, raw)}
        />
      )}

      {/* Bottom Sheet chọn bản đồ */}
      <MobileBottomSheet
        visible={section === 'create' && createStep === 'route' && showMapSheet}
        onClose={() => setShowMapSheet(false)}
        title="Chọn bản đồ bệnh viện"
        subtitle="Danh sách các bản đồ đang hoạt động trong hệ thống"
      >
        {({ onScroll }) => (
          <ScrollView
            style={{ maxHeight: 340 }}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
            <View style={styles.sheetContent}>
              {availableMaps.map((map) => {
                const isSelected = activeMap?.mapId === map.mapId;
                return (
                  <TouchableOpacity
                    key={map.mapId}
                    style={[styles.sheetRadioItem, isSelected && styles.sheetRadioItemSelected]}
                    onPress={() => {
                      handleSelectMap(map);
                      setShowMapSheet(false);
                    }}
                    activeOpacity={0.75}
                  >
                    <View style={styles.flex}>
                      <Text style={styles.sheetRadioTitle}>{map.mapName}</Text>
                      <Text style={styles.sheetRadioSub}>
                        {map.status === 'ACTIVE' ? 'Đang hoạt động' : 'Tạm ngưng'}
                      </Text>
                    </View>
                    {isSelected && <CheckCircle2 size={20} color="#059669" />}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        )}
      </MobileBottomSheet>

      {/* Bottom Sheet chọn phòng trực của người gửi (Điểm A) */}
      <MobileBottomSheet
        visible={section === 'create' && createStep === 'route' && showPickupRoomModal}
        onClose={() => setShowPickupRoomModal(false)}
        title="Chọn phòng trực của bạn"
        subtitle={`Bạn có nhiều phòng trực trên bản đồ ${activeMap?.mapName || 'hiện tại'}`}
      >
        {({ onScroll }) => (
          <ScrollView
            style={{ maxHeight: 360 }}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
            <View style={styles.sheetContent}>
              {senderDutyRooms.map((duty) => {
                const isSel = selectedPickupDuty?.shift.shiftId === duty.shift.shiftId;
                return (
                  <TouchableOpacity
                    key={duty.shift.shiftId}
                    style={[styles.sheetRadioItem, isSel && styles.sheetRadioItemSelected]}
                    onPress={() => {
                      setSelectedPickupDuty(duty);
                      setPickupEndpoint(duty.endpoint);
                      setShowPickupRoomModal(false);
                    }}
                    activeOpacity={0.75}
                  >
                    <MapPin size={18} color={isSel ? Colors.hero : Colors.textSecondary} />
                    <View style={styles.flex}>
                      <Text style={styles.sheetRadioTitle}>
                        {duty.room.roomName}
                      </Text>
                      <Text style={styles.sheetRadioSub}>
                        Điểm robot đón: {duty.endpoint.endpointName} · Ca: {duty.shift.shiftName || 'Đang trực'}
                      </Text>
                    </View>
                    {isSel && <CheckCircle2 size={18} color="#059669" />}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        )}
      </MobileBottomSheet>

      {/* Bottom Sheet chọn phòng giao hàng (Điểm B) */}
      <MobileBottomSheet
        visible={section === 'create' && createStep === 'route' && showDeliveryRoomModal}
        onClose={() => setShowDeliveryRoomModal(false)}
        title="Chọn phòng giao hàng (Điểm B)"
        subtitle={`Danh sách phòng trên bản đồ ${activeMap?.mapName || 'hiện tại'}`}
      >
        {({ onScroll }) => (
          <ScrollView
            style={{ maxHeight: 360 }}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
            <View style={styles.sheetContent}>
              {availableDeliveryRooms.length === 0 ? (
                <Text style={styles.emptyJobsText}>Không có phòng nào trên bản đồ này.</Text>
              ) : (
                availableDeliveryRooms.map((room) => {
                  const ep = availableEndpoints.find(
                    (e) => e.roomId === room.roomId && e.active !== false
                  );
                  const isSel = deliveryRoom?.roomId === room.roomId;
                  const hasEndpoint = !!ep;
                  return (
                    <TouchableOpacity
                      key={room.roomId}
                      style={[
                        styles.sheetRadioItem,
                        isSel && styles.sheetRadioItemSelected,
                        !hasEndpoint && { opacity: 0.5 },
                      ]}
                      disabled={!hasEndpoint}
                      onPress={() => handleSelectDeliveryRoom(room)}
                      activeOpacity={0.75}
                    >
                      <MapPin
                        size={18}
                        color={hasEndpoint ? (isSel ? Colors.hero : Colors.textPrimary) : Colors.textMuted}
                      />
                      <View style={styles.flex}>
                        <Text
                          style={[
                            styles.sheetRadioTitle,
                            !hasEndpoint && { color: Colors.textMuted },
                          ]}
                        >
                          {room.roomName}
                        </Text>
                        <Text style={styles.sheetRadioSub}>
                          {hasEndpoint
                            ? `Điểm robot đón trả: ${ep.endpointName}`
                            : 'Chưa có điểm đón robot trên bản đồ này'}
                        </Text>
                      </View>
                      {isSel && <CheckCircle2 size={18} color="#059669" />}
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
          </ScrollView>
        )}
      </MobileBottomSheet>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F8' },
  shell: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 14,
  },
  missionHeader: {
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: '#DCE6ED',
  },
  missionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    gap: 12,
  },
  missionSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: '#526478',
    marginTop: 2,
  },
  missionIcon: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: '#EAF4FA',
    borderWidth: 1,
    borderColor: '#DCECF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  missionTabs: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
  },
  missionTab: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 4,
    paddingVertical: 10,
    minHeight: 48,
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  missionTabSelected: {
    borderBottomColor: Colors.actionSurface,
  },
  missionTabLabel: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '700',
    color: '#526478',
  },
  missionTabLabelSelected: { color: Colors.primaryDark },
  detailTopBar: {
    paddingHorizontal: 16,
    paddingTop: 10,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  detailHeading: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    lineHeight: 24,
    color: Colors.heroSurface,
    fontWeight: '700',
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#DDE6EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 30,
    lineHeight: 37,
    fontWeight: '800',
    color: '#132D41',
    letterSpacing: -0.8,
  },
  heading: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: Colors.heroSurface,
    letterSpacing: -0.2,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 12,
  },
  muted: {
    fontSize: 13,
    lineHeight: 20,
    color: Colors.textSecondary,
  },
  small: {
    fontSize: 12,
    lineHeight: 18,
    color: Colors.textSecondary,
  },
  status: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 20,
    gap: 14,
    ...Shadows.card,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  flex: { flex: 1 },
  chips: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    paddingVertical: 4,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
  },
  chipActive: {
    backgroundColor: '#FFFFFF',
    borderColor: Colors.hero,
    borderWidth: 1.5,
  },
  link: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: Colors.textPrimary,
    backgroundColor: '#FFFFFF',
  },
  select: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    marginVertical: 2,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.actionSurface,
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 18,
    ...Shadows.button,
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  smallButton: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
  senderBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  senderName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  senderIdText: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  error: {
    color: Colors.danger,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
  actions: { gap: 10 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modal: {
    width: '100%',
    maxWidth: 540,
    padding: 22,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    gap: 14,
    ...Shadows.hero,
  },

  // 3 Chế độ Giao nhiệm vụ
  authModeTabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  authModeTab: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  authModeTabActiveNoAuth: {
    borderColor: Colors.hero,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
  },
  authModeTabActiveQr: {
    borderColor: Colors.hero,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
  },
  authModeTabActiveFace: {
    borderColor: Colors.hero,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
  },
  authModeIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F1EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  authModeIconCircleNoAuth: { backgroundColor: '#E0F2FE' },
  authModeIconCircleQr: { backgroundColor: Colors.successSurface },
  authModeIconCircleFace: { backgroundColor: Colors.warningSurface },
  authModeTabTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  authModeTabTitleNoAuth: { color: Colors.textPrimary },
  authModeTabTitleQr: { color: Colors.textPrimary },
  authModeTabTitleFace: { color: Colors.textPrimary },
  authModeTabSub: {
    fontSize: 10,
    color: Colors.textMuted,
    textAlign: 'center',
  },

  // Banner mô tả từng phần
  authBanner: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 6,
    gap: 6,
  },
  authBannerNoAuth: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
  },
  authBannerQr: {
    backgroundColor: Colors.successSurface,
    borderColor: '#A7F3D0',
  },
  authBannerFace: {
    backgroundColor: Colors.warningSurface,
    borderColor: '#FDE68A',
  },
  authBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  authBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  authBannerDesc: {
    fontSize: 12,
    lineHeight: 19,
    color: Colors.textPrimary,
  },

  // Hộp xác thực khuôn mặt
  faceScanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.actionSurface,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  faceScanButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  faceVerifiedSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    backgroundColor: Colors.successSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  faceVerifiedTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.successText,
  },
  faceVerifiedSub: {
    fontSize: 11,
    color: Colors.successText,
    marginTop: 2,
  },
  retakeButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  retakeButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.successText,
  },

  // Tiến trình trạng thái Job & Bước hiện tại
  detailBody: { gap: 12 },
  jobDetailOverview: {
    gap: 12,
    padding: 18,
    borderRadius: 18,
    backgroundColor: Colors.heroSurface,
  },
  jobDetailStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  detailCode: {
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    color: '#D1E1EA',
  },
  detailTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: Colors.textInverse,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  detailRoute: {
    gap: 10,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#416279',
  },
  detailRouteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  detailRouteMarker: {
    minWidth: 26,
    paddingVertical: 3,
    paddingHorizontal: 5,
    overflow: 'hidden',
    borderRadius: 7,
    backgroundColor: '#215370',
    color: Colors.textInverse,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  detailRouteLabel: {
    color: '#BDCFDB',
    fontSize: 12,
    lineHeight: 16,
  },
  detailRouteName: {
    color: Colors.textInverse,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '600',
  },
  stepProgressCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    gap: 10,
  },
  stepProgressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepProgressIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EEF5FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepProgressTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: Colors.heroSurface,
    flex: 1,
  },
  stepProgressDesc: {
    fontSize: 14,
    color: '#485D71',
    lineHeight: 21,
  },
  stepAssignee: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#E6EDF2',
    paddingTop: 10,
  },
  stepAssigneeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: '#334D64',
  },
  qrButtonActive: { backgroundColor: Colors.actionSurface },
  quickQrButton: {
    backgroundColor: Colors.actionSurface,
    minHeight: 52,
    borderRadius: 13,
  },
  quickQrButtonText: {
    flexShrink: 1,
    textAlign: 'center',
    color: Colors.textInverse,
    fontWeight: '700',
    fontSize: 14,
  },
  handoffControlAnchor: {
    gap: 10,
  },
  qrVerifiedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#B7DEC9',
    borderRadius: 12,
    padding: 12,
  },
  qrVerifiedBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#047857',
  },
  qrVerifiedBannerSub: {
    fontSize: 12,
    color: '#065F46',
    marginTop: 2,
    lineHeight: 17,
  },
  handoffActionHighlight: { gap: 8 },
  handoffActionCaption: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
    color: Colors.heroSurface,
  },
  selectDisabled: {
    borderColor: '#FCA5A5',
    backgroundColor: Colors.dangerSurface,
  },
  selectSenderDuty: {
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
  },
  selectText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  senderDutyWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: Colors.dangerSurface,
    borderWidth: 1,
    borderColor: '#FECACA',
    marginTop: 4,
  },
  senderDutyWarningText: {
    fontSize: 12,
    color: Colors.danger,
    fontWeight: '600',
    flex: 1,
  },
  roomDutyWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: Colors.warningSurface,
    borderWidth: 1,
    borderColor: '#FDE68A',
    marginTop: 6,
  },
  roomDutyWarningText: {
    fontSize: 12,
    color: Colors.warningText,
    fontWeight: '600',
    flex: 1,
  },

  deliveryNoticeSection: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    overflow: 'hidden',
  },
  deliveryNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    backgroundColor: '#EAF4FA',
    borderBottomWidth: 1,
    borderBottomColor: '#DCE6ED',
  },
  deliveryNoticeHeaderText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: Colors.primaryDark,
    flex: 1,
  },
  noticeCount: {
    color: Colors.primaryDark,
    backgroundColor: '#D7EAF6',
    borderRadius: 999,
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 3,
    fontSize: 12,
    fontWeight: '800',
  },
  deliveryNoticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: '#E6EDF2',
  },
  deliveryNoticeBody: { flex: 1, gap: 2 },
  deliveryNoticeTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  deliveryNoticeRoute: {
    fontSize: 13,
    lineHeight: 18,
    color: '#485D71',
  },
  deliveryNoticeMsg: {
    fontSize: 12,
    lineHeight: 17,
    color: Colors.textSecondary,
  },
  deliveryJobList: { gap: 10 },
  emptyJobsBox: {
    padding: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#DDE6EC',
    gap: 10,
  },
  emptyJobsIcon: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: '#EAF4FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyJobsTitle: {
    fontSize: 15,
    textAlign: 'center',
    fontWeight: '700',
    color: Colors.heroSurface,
  },
  emptyJobsText: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  emptyJobsAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: '#EAF4FA',
  },
  emptyJobsActionText: {
    fontSize: 14,
    color: Colors.primaryDark,
    fontWeight: '700',
  },
  jobListSurface: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    borderRadius: 16,
    overflow: 'hidden',
  },
  jobItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 12,
    gap: 10,
  },
  jobItemBody: { flex: 1, gap: 4 },
  jobItemIconBox: {
    alignSelf: 'flex-start',
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#EDF5FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  jobItemTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: '#132D41',
  },
  jobItemStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    maxWidth: '100%',
  },
  jobStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  jobItemStatusText: {
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '700',
  },
  jobItemRouteText: {
    fontSize: 13,
    lineHeight: 18,
    color: '#526478',
  },
  jobMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  jobMethod: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: 5,
  },
  jobMethodText: {
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 16,
    color: '#526478',
  },
  createTaskContainer: { gap: 12 },
  wizardProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 2,
    paddingVertical: 6,
  },
  wizardProgressLabel: {
    color: Colors.heroSurface,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
  },
  wizardProgressTrack: { flex: 1, flexDirection: 'row', gap: 5 },
  wizardProgressSegment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D9E5ED',
  },
  wizardProgressCompleted: { backgroundColor: '#6AACC8' },
  wizardProgressActive: { backgroundColor: Colors.actionSurface },
  wizardActions: { flexDirection: 'row', gap: 8 },
  wizardBackButton: {
    minHeight: 54,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D5E3ED',
    backgroundColor: '#F5F9FC',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  wizardBackText: {
    color: Colors.primaryDark,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  reviewEdit: {
    minHeight: 44,
    minWidth: 46,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewEditText: { color: Colors.primaryDark, fontSize: 13, fontWeight: '700' },
  reviewField: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#EBF0F4',
  },
  reviewLabel: {
    flex: 1,
    color: '#526478',
    fontSize: 13,
    lineHeight: 19,
  },
  reviewValue: {
    flex: 1.5,
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'right',
    lineHeight: 20,
  },
  groupCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    padding: 14,
    gap: 11,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 2,
  },
  groupIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#EDF5FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '700',
    color: '#132D41',
  },
  guideToggleBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 4,
    gap: 7,
  },
  guideToggleBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  chevronExpanded: { transform: [{ rotate: '180deg' }] },
  authGuideDetailBox: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  authGuideDetailText: {
    fontSize: 12,
    lineHeight: 18,
    color: '#52525B',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 4,
  },
  itemTypeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  itemTypeOption: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#DCE6ED',
  },
  itemTypeSelected: {
    backgroundColor: '#EAF4FA',
    borderColor: Colors.actionSurface,
  },
  itemTypeLabel: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: '#334D64',
  },
  itemTypeLabelSelected: { color: Colors.primaryDark, fontWeight: '700' },
  itemTypeIndicator: {
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#91A6B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTypeIndicatorSelected: {
    borderColor: Colors.actionSurface,
    backgroundColor: Colors.actionSurface,
  },
  inputContainer: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#DCE6ED',
    borderRadius: 11,
    paddingHorizontal: 12,
    minHeight: 48,
    justifyContent: 'center',
  },
  textInput: {
    fontSize: 15,
    color: Colors.textPrimary,
    padding: 0,
  },
  mapSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mapSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 12,
    minHeight: 44,
    flexShrink: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  mapSelectBtnText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
    color: Colors.primaryDark,
  },
  mapReadOnlyText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
    flexShrink: 1,
    textAlign: 'right',
  },
  routeCard: {
    backgroundColor: '#F6F9FB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2EAF0',
    padding: 10,
    gap: 4,
  },
  routeLeg: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  routeMarkerA: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.actionSurface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  routeMarkerB: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.tealDark,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  routeMarkerLetter: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  routeLegLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#526478',
    marginBottom: 3,
  },
  routeSelectBox: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  routeRoomName: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  routeEndpointPlaceholder: { color: Colors.primaryDark },
  routeDividerRow: { paddingLeft: 13 },
  routeDottedLine: {
    width: 2,
    height: 12,
    backgroundColor: '#B7CDD9',
  },
  smallHelper: {
    fontSize: 12,
    lineHeight: 17,
    color: Colors.textSecondary,
    paddingHorizontal: 2,
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    padding: 4,
    gap: 4,
    marginVertical: 2,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: Colors.actionSurface,
    ...Shadows.sm,
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  segmentBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  optionsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: 10,
  },
  optionsFields: {
    borderTopWidth: 1,
    borderTopColor: '#E6EDF2',
    paddingTop: 8,
    gap: 8,
  },
  actionFooter: {
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: '#DDE6EC',
  },
  actionFooterContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  formFeedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 6,
    backgroundColor: '#EEF5FA',
  },
  formFeedback: {
    flex: 1,
    color: '#334D64',
    fontSize: 12,
    lineHeight: 17,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.actionSurface,
    minHeight: 54,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  submitButtonDisabled: { backgroundColor: '#58768B' },
  submitButtonText: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textInverse,
  },
  sheetContent: {
    gap: 10,
    paddingVertical: 4,
  },
  sheetRadioItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    minHeight: 64,
  },
  sheetRadioItemSelected: {
    backgroundColor: '#EAF4FA',
    borderColor: Colors.actionSurface,
  },
  sheetRadioIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRadioTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  sheetRadioSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  faceRuntimeCard: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1.5,
    borderColor: '#7DD3FC',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  faceRuntimeCardWarn: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  faceRuntimeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  faceRuntimeTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    flex: 1,
  },
  faceRuntimeActor: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0369A1',
  },
  faceRuntimeMessage: {
    fontSize: 12,
    lineHeight: 18,
    color: Colors.textSecondary,
  },
  faceRuntimeTimer: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  faceRuntimeActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  faceReadinessPanel: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 14,
    gap: 10,
  },
  faceReadinessHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  faceRefreshButton: { minWidth: 44, minHeight: 44, justifyContent: 'center' },
  faceReadinessMessage: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.warningText,
  },
  faceReadinessMessageReady: { color: Colors.successText },
  faceReadinessHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  faceReadinessSub: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  submissionBanner: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    gap: 10,
  },
  submissionBannerQueued: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  submissionBannerRunning: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  submissionBannerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  submissionBannerIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submissionBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#132D41',
    lineHeight: 19,
  },
  submissionBannerDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#485D71',
    marginTop: 2,
  },
  submissionDismissBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submissionBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  submissionPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: Colors.actionSurface,
  },
  submissionPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  submissionSecondaryBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE6ED',
    justifyContent: 'center',
  },
  submissionSecondaryBtnText: {
    color: Colors.primaryDark,
    fontSize: 13,
    fontWeight: '700',
  },
  queueDashboardCard: {
    backgroundColor: Colors.heroSurface,
    borderRadius: 18,
    padding: 16,
    gap: 14,
  },
  queueDashboardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  queueDashboardEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: '#8BBBD4',
  },
  queueDashboardTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textInverse,
    marginTop: 2,
  },
  queueDashboardAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: Colors.actionSurface,
  },
  queueDashboardAddText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  queueKpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  queueKpiBox: {
    flex: 1,
    backgroundColor: '#1B3D57',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 4,
  },
  queueKpiLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  queueKpiDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  queueKpiLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#C7DCE8',
  },
  queueKpiValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  queueHintSubtext: {
    fontSize: 12,
    color: '#526478',
    marginTop: 2,
  },
  filterPillsRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  filterPill: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#DCE6ED',
    justifyContent: 'center',
  },
  filterPillActive: {
    backgroundColor: Colors.actionSurface,
    borderColor: Colors.actionSurface,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#526478',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  pipelineSectionGroup: {
    gap: 8,
  },
  pipelineSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: '#526478',
    paddingHorizontal: 2,
  },
  jobItemIconBoxRunning: {
    backgroundColor: '#E0F2FE',
  },
  jobItemIconBoxQueued: {
    backgroundColor: '#FEF3C7',
  },
  jobTitleTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  priorityMiniBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  priorityMiniText: {
    fontSize: 10,
    fontWeight: '700',
  },
  pipelineHintText: {
    fontSize: 12,
    lineHeight: 17,
    color: Colors.primaryDark,
    fontWeight: '600',
  },
  unlinkedReqFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
  },
  cancelQueuedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  cancelQueuedBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B42318',
  },
  detailBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  queuedTimelineBox: {
    marginTop: 4,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E6EDF2',
    gap: 12,
  },
  queuedStepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  queuedStepItem: {
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  queuedStepDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#CBD5E1',
  },
  queuedStepDotDone: {
    backgroundColor: '#10B981',
  },
  queuedStepDotActive: {
    backgroundColor: '#F59E0B',
  },
  queuedStepConnector: {
    flex: 1,
    height: 2,
    backgroundColor: '#DCE6ED',
    marginBottom: 16,
    marginHorizontal: 4,
  },
  queuedStepLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    textAlign: 'center',
  },
  queuedStepLabelDone: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
    textAlign: 'center',
  },
  queuedStepLabelActive: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
    textAlign: 'center',
  },
  detailCreateAnotherBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#EAF4FA',
    borderWidth: 1,
    borderColor: '#CBE3F2',
  },
  detailCreateAnotherText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  receiverWaitingStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  receiverWaitingText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    color: '#0369A1',
  },
  patrolTabCountBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 9,
    backgroundColor: '#0284C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  patrolTabCountText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  patrolQuickCard: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.card,
    padding: 14,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    gap: 10,
    ...Shadows.card,
  },
  patrolQuickMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  patrolQuickIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  patrolQuickHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  patrolQuickTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  patrolQuickStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  patrolQuickStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  patrolQuickDesc: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  patrolQuickActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  patrolQuickSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  patrolQuickSecondaryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  patrolQuickPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: Colors.heroSurface,
  },
  patrolQuickPrimaryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  historySectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  historyHeaderMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
    fontVariant: ['tabular-nums'],
  },
  monthFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 2,
  },
  monthFilterChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#D5E3ED',
    justifyContent: 'center',
  },
  monthFilterChipActive: {
    backgroundColor: Colors.heroSurface,
    borderColor: Colors.heroSurface,
  },
  monthFilterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#485D71',
  },
  monthFilterChipTextActive: {
    color: '#FFFFFF',
  },
  historyMonthsStack: {
    gap: 14,
  },
  historyMonthBlock: {
    gap: 10,
  },
  historyMonthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#EAF2F8',
    borderWidth: 1,
    borderColor: '#CEE0ED',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  historyMonthHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  historyMonthIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D5E5F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyMonthTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: Colors.heroSurface,
  },
  historyMonthSub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#526478',
    marginTop: 1,
  },
  historyMonthHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  historyMonthKpiSuccess: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#D1FAE5',
  },
  historyMonthKpiSuccessText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
    fontVariant: ['tabular-nums'],
  },
  historyMonthKpiWarn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#FFEDD5',
  },
  historyMonthKpiWarnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#C2410C',
    fontVariant: ['tabular-nums'],
  },
  historyMonthKpiMuted: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
  },
  historyMonthKpiMutedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    fontVariant: ['tabular-nums'],
  },
  historyDaysStack: {
    gap: 10,
  },
  historyDayCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D9E4EC',
    overflow: 'hidden',
    ...Shadows.sm,
  },
  historyDayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#F8FBFE',
  },
  historyDayHeaderExpanded: {
    borderBottomWidth: 1,
    borderBottomColor: '#E6EDF2',
  },
  historyDayHeaderToday: {
    backgroundColor: '#F0F8FD',
  },
  historyDayCalLeaf: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#E6F1F8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyDayCalLeafToday: {
    backgroundColor: Colors.primaryDark,
  },
  historyDayCalWeekday: {
    fontSize: 9.5,
    fontWeight: '700',
    color: Colors.primaryDark,
    lineHeight: 11,
    textTransform: 'uppercase',
  },
  historyDayCalWeekdayToday: {
    color: '#BAE6FD',
  },
  historyDayCalNumber: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.heroSurface,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  historyDayCalNumberToday: {
    color: '#FFFFFF',
  },
  historyDayTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#132D41',
  },
  historyDaySub: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#526478',
    marginTop: 1,
  },
  historyDayHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  historyDayCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#EBF2F7',
  },
  historyDayCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  historyEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10.5,
    gap: 10,
    backgroundColor: '#FFFFFF',
  },
  historyEntryIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginTop: 1,
  },
  historyEntryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  historyEntryTitle: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    color: '#132D41',
  },
  historyEntryTimeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  historyEntryTimeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    fontVariant: ['tabular-nums'],
  },
  historyEntryRoute: {
    fontSize: 12.5,
    lineHeight: 17,
    color: '#485D71',
  },
});
