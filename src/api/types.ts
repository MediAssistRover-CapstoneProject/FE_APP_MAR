/**
 * Kiểu dữ liệu TypeScript cho toàn bộ Request & Response của API MediAssistRover
 * Đồng bộ chính xác với Backend Swagger Spec: https://bemar-production.up.railway.app
 */

// Định dạng lỗi chuẩn
export interface ApiError {
  status: number;
  message: string;
  code?: string;
  details?: any;
}

// ----- 1. Auth Types -----
export interface LoginRequest {
  username: string;
  password: string;
  deviceInfo?: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  mustChangePassword: boolean;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface UserProfileResponse {
  accountId: string;
  patrolScheduleRobotIds?: string[];
  accountCode: string;
  username: string;
  fullName: string;
  email: string;
  phone: string;
  role: 'ADMIN' | 'STAFF' | string;
  authProvider: string;
  status: 'ACTIVE' | 'INACTIVE' | string;
  lastLoginAt?: string;
  mustChangePassword: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// ----- 2. Paged Response Format -----
export interface PageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
}

// ----- 3. Robot Types -----
export type BatteryUnit = 'UNKNOWN' | 'MILLIVOLT' | 'RAW_ADC';

export interface RobotDto {
  robotId: string;
  currentMapId?: string | null;
  mapAssetHash?: string | null;
  robotCode: string;
  robotName: string;
  model: string;
  serialNumber?: string | null;
  runtimeVersion?: string;
  status: 'OFFLINE' | 'STARTING' | 'IDLE' | 'BUSY' | 'EMERGENCY_STOP' | 'ERROR' | 'MAINTENANCE' | 'RETIRED';
  batteryRaw?: number | null;
  batteryUnit?: BatteryUnit | string | null;
  batteryPercent?: number | null;
  batteryCapturedAt?: string | null;
  lastHeartbeatAt?: string;
}

export interface RobotBatteryResponse {
  robotId: string;
  batteryRaw?: number | null;
  batteryUnit?: BatteryUnit | string | null;
  voltageV?: number | null;
  batteryPercent?: number | null;
  source?: string | null;
  estimateMethod?: string | null;
  profileId?: string | null;
  estimateStatus?: string | null;
  curveCalibrated?: boolean | null;
  seriesCells?: number | null;
  parallelCells?: number | null;
  nominalCapacityMah?: number | null;
  nominalVoltageV?: number | null;
  capturedAt?: string | null;
  ageSec?: number | null;
  fresh?: boolean | null;
  receivedAt?: string | null;
}

// ----- 4. Room, Floor & Zone Types -----
export interface RoomDto {
  operational?: boolean;
  roomId: string;
  roomCode: string;
  roomName: string;
  floorId?: string;
  zoneId?: string;
  status?: string;
  description?: string;
  defaultEndpointGroupId?: string | null;
  roomType?: string;
  departmentCode?: string;
  active?: boolean;
  publicVisible?: boolean;
}

export interface FloorDto {
  floorId: string;
  floorCode: string;
  floorName: string;
  floorNumber: number;
  status?: string;
}

export interface FloorResponse {
  floorId: string;
  hospitalInformationId?: string;
  floorCode: string;
  floorName: string;
  levelNo: number;
  displayOrder?: number;
  description?: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ZoneDto {
  zoneId: string;
  mapId?: string;
  zoneCode: string;
  zoneName: string;
  zoneType?: string;
  polygonJson?: unknown;
  speedLimitMps?: number;
  capacityLimit?: number;
  calibratedAreaM2?: number;
  active?: boolean;
  publicVisible?: boolean;
  description?: string;
  status?: string;
}

export interface MapResponse {
  mapId: string;
  floorId: string;
  mapCode: string;
  versionNo: number;
  mapName: string;
  widthM: number;
  heightM: number;
  resolutionMPerPixel: number;
  originXM: number;
  originYM: number;
  originYawRad: number;
  frameId: string;
  mapFileUri: string;
  assetHash?: string;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  commissionedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MapPresentationPoint {
  x: number;
  y: number;
}

export type MapPresentationFeatureType =
  | 'ROOM'
  | 'CORRIDOR'
  | 'WALL'
  | 'DOOR'
  | 'LABEL'
  | 'LANDMARK';

export interface MapPresentationFeature {
  id: string;
  type: MapPresentationFeatureType;
  label: string;
  color: string;
  points: MapPresentationPoint[];
  lineWidthM: number;
  fontSizeM: number;
  endpointId?: string | null;
  endpointName?: string | null;
  roomId?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
  roomType?: string | null;
  departmentCode?: string | null;
  roomDescription?: string | null;
  roomPublicVisible?: boolean | null;
}

export interface MapPresentationSource {
  mapId?: string;
  assetHash?: string;
  widthM?: number;
  heightM?: number;
  resolutionMPerPixel?: number;
  originXM?: number;
  originYM?: number;
  originYawRad?: number;
  frameId?: string;
  widthPx?: number;
  heightPx?: number;
}

export interface MapPresentationDocument {
  schemaVersion?: number;
  backgroundColor: string;
  features: MapPresentationFeature[];
  rotationDegrees?: number;
}

export interface MapPresentationPublishedResponse {
  source?: MapPresentationSource;
  revision?: number;
  document?: MapPresentationDocument;
  publishedAt?: string;
}

export interface EndpointResponse {
  endpointId: string;
  mapId: string;
  zoneId?: string | null;
  roomId?: string | null;
  endpointCode: string;
  endpointName: string;
  endpointType:
    | 'WAYPOINT'
    | 'CHARGER'
    | 'PARK'
    | 'CHARGING_STATION'
    | 'WAITING_AREA'
    | 'ROOM_ENTRANCE'
    | string;
  xM: number;
  yM: number;
  yawRad: number;
  active: boolean;
  accessible: boolean;
  publicVisible: boolean;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EndpointGroupResponse {
  endpointGroupId: string;
  mapId?: string;
  groupCode: string;
  groupName: string;
  selectionPolicy?: 'PRIORITY' | 'NEAREST_REACHABLE' | string;
  allowFallback?: boolean;
  description?: string | null;
  strategy?: string;
  active?: boolean;
  roomId?: string | null;
  fallbackRadiusM?: number | null;
  fallbackTrigger?: string | null;
  pathSearchBudgetSec?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface EndpointGroupMemberResponse {
  endpointGroupId: string;
  endpointId: string;
  mapId: string;
  sequenceNo: number;
  active: boolean;
  createdAt?: string;
}

// ----- 5. Alert & Incident Types -----
export interface AlertDto {
  alertId: string;
  code?: string;
  title: string;
  description?: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  status: 'NEW' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISMISSED';
  robotId?: string;
  location?: string;
  createdAt: string;
}

export interface AlertResponse {
  alertId: string;
  incidentId?: string | null;
  jobStepId?: string | null;
  serviceRequestId?: string | null;
  zoneId?: string | null;
  notificationType?: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';
  message?: string;
  dataJson?: any;
  requireAck?: boolean;
  ackPolicy?: 'ANY' | 'ALL';
  createdAt?: string;
  expiresAt?: string;
  rowVersion?: number;
  recipients?: any[];
}

export interface AlertQueryParams {
  status?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  type?: string;
  from?: string;
  to?: string;
  page?: number;
  size?: number;
}

export type SosRoutingStatus =
  | 'ASSIGNED'
  | 'NO_MONITORING_ROOM'
  | 'ROOM_UNAVAILABLE'
  | 'NO_ACTIVE_SHIFT'
  | 'AMBIGUOUS_SHIFT'
  | string;

export interface IncidentResponse {
  incidentId: string;
  robotId?: string;
  mapId?: string;
  endpointId?: string;
  acknowledgedByAccountId?: string;
  confirmedByAccountId?: string;
  resolvedByAccountId?: string;
  sosResponderAccountId?: string;
  sosRoutingStatus?: SosRoutingStatus;
  incidentType?: string;
  severity: 'WARNING' | 'CRITICAL';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | 'FALSE_ALARM';
  description?: string;
  xM?: number;
  yM?: number;
  occurredAt?: string;
  acknowledgedAt?: string;
  confirmedAt?: string;
  resolvedAt?: string;
  closedAt?: string;
  sourceEvidenceRef?: string;
  resolutionNote?: string;
  resolutionEvidence?: unknown;
  rowVersion?: number;
}

export interface SosResponseRoutePoint {
  xCm?: number;
  yCm?: number;
  /** Swagger live hiện map nhầm schema Point sang { x, y } của MapPresentation */
  x?: number;
  y?: number;
}

export interface SosResponseRouteEndpoint extends SosResponseRoutePoint {
  endpointId?: string;
  endpointCode?: string;
  endpointName?: string;
  roomName?: string;
  label?: string;
  kind?: string;
}

export interface SosRobotApproach {
  endpointId?: string;
  endpointCode?: string;
  endpointName?: string;
  position?: SosResponseRoutePoint | null;
  distanceToPatientCm?: number | null;
}

export type SosResponseRouteStatus =
  | 'PREVIEW'
  | 'AVAILABLE'
  | 'OK'
  | 'READY'
  | 'FOUND'
  | 'ROUTE_AVAILABLE'
  | 'NO_COORDINATES'
  | 'MISSING_COORDINATES'
  | 'MAP_MISMATCH'
  | 'UNWALKABLE'
  | 'NO_PATH'
  | 'NO_MONITORING_ROOM'
  | 'UNAVAILABLE'
  | string;

export interface SosResponseRouteResponse {
  incidentId?: string;
  status: SosResponseRouteStatus;
  reason?: string | null;
  mapId?: string | null;
  mapAssetHash?: string | null;
  unit?: string | null;
  origin?: SosResponseRouteEndpoint | null;
  destination?: SosResponseRouteEndpoint | null;
  points?: SosResponseRoutePoint[] | null;
  distanceCm?: number | null;
  destinationBasis?:
    | 'PATIENT_RGBD'
    | 'PATIENT_RGBD_NEARBY_WALKABLE'
    | 'PATIENT_RGBD_ESTIMATE'
    | 'ROBOT_VIEWPOINT'
    | 'INCIDENT_POSITION'
    | string
    | null;
  destinationCapturedAt?: string | null;
  patientLocation?: SosResponseRoutePoint | null;
  robotObservationLocation?: SosResponseRoutePoint | null;
  cameraRangeM?: number | null;
  robotApproach?: SosRobotApproach | null;
  estimatedPatientLocation?: SosResponseRoutePoint | null;
  estimateMethod?: 'KEN_JOINT_CLUSTER' | 'KEN_BOX_CLUSTER' | string | null;
  estimatedRangeM?: number | null;
  estimatedCapturedAt?: string | null;
}

export interface ResolutionPayload {
  resolutionNote: string;
  evidence?: any;
}

export interface EmergencyIncidentDto extends Partial<IncidentResponse> {
  incidentCode?: string;
  type?: string;
  location?: string;
  createdAt?: string;
}

// ----- 6. Mission & Job Types -----
export type SecurityLevel = 'none' | 'qr' | 'face';
export type PriorityLevel = 'high' | 'normal' | 'low';
export type DeliveryAuthenticationMethod = 'QR_CODE' | 'FACE_VERIFICATION';
export type StaffFaceStatusValue =
  | 'READY'
  | 'PENDING'
  | 'MISSING'
  | 'INVALID'
  | 'REJECTED'
  | string;

export interface StaffFaceStatusResponse {
  accountId: string;
  avatarVersion?: string | null;
  status: StaffFaceStatusValue;
  avatarUrl?: string | null;
  enabled: boolean;
  reason?: string | null;
}

export interface StaffFaceReviewRequest {
  avatarVersion: string;
  approve: boolean;
}

export interface JobDto {
  jobId: string;
  jobCode: string;
  robotId?: string;
  status: 'PENDING' | 'QUEUED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'FAILED' | 'PAUSED';
  priority: 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';
  title?: string;
  fromLocation?: string;
  toLocation?: string;
  createdAt?: string;
}

export interface DeliveryItemResponse {
  deliveryItemId?: string;
  itemCode?: string;
  itemName: string;
  itemCategory?: string;
  quantity?: number;
  unit?: string;
  sensitive?: boolean;
  handlingInstruction?: string;
  itemNote?: string;
}

export interface ServiceRequestInfo {
  requestId?: string;
  serviceRequestId?: string;
  requestCode?: string;
  requestType?: string;
  title?: string;
  requestNote?: string | null;
  status?: string;
  priority?: string | number;
  createdAt?: string;
  requestedAt?: string;
  cancelledAt?: string | null;
  completedAt?: string | null;
}

export interface DeliveryResponse {
  request?: ServiceRequestInfo;
  mapId?: string;
  pickupRoomId?: string;
  deliveryRoomId?: string;
  pickupEndpointId?: string;
  deliveryEndpointId?: string;
  deliveryGroupId?: string;
  resolvedDeliveryEndpointId?: string;
  expectedSenderAccountId?: string;
  expectedReceiverAccountId?: string;
  receiverShiftId?: string;
  senderAccountId?: string;
  receiverAccountId?: string;
  targetMode?: 'ENDPOINT' | 'ENDPOINT_GROUP';
  recipientName?: string;
  recipientContact?: string;
  requiresConfirmation?: boolean;
  temperatureRequirement?: string;
  deliveryDeadline?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  pickupCompartmentConfirmedAt?: string;
  deliveryCompartmentConfirmedAt?: string;
  pickupPayloadConfirmedAt?: string;
  deliveryPayloadConfirmedAt?: string;
  deliveryNote?: string;
  authenticationMethod?: DeliveryAuthenticationMethod;
  handoverStatus?: 'RECOVERED_AT_SOS' | 'MANUALLY_RECOVERED' | string | null;
  items?: DeliveryItemResponse[];
}

export interface CreateDeliveryPayload {
  mapId: string;
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  pickupEndpointId: string;
  deliveryEndpointId?: string;
  pickupRoomId?: string;
  deliveryRoomId?: string;
  recipientName: string;
  recipientContact?: string;
  deliveryDeadline?: string;
  requiresConfirmation?: boolean;
  deliveryNote?: string;
  authenticationMethod?: DeliveryAuthenticationMethod;
  items: DeliveryItemResponse[];
}

// ----- 7. QR & Authentication Grant Verification Types -----
export interface QrChallengeResponse {
  challengeId: string;
  jobId: string;
  authJobStepId: string;
  purpose: 'DELIVERY_SENDER' | 'DELIVERY_RECEIVER';
  proof: string;
  expiresAt: string;
}

export interface IssueQrChallengeRequest {
  authJobStepId: string;
  purpose: 'DELIVERY_SENDER' | 'DELIVERY_RECEIVER';
  validForSeconds?: number;
}

export interface VerifyQrRequest {
  proof: string;
}

export interface AuthVerificationResponse {
  verificationId: string;
  jobId: string;
  authJobStepId: string;
  actorAccountId?: string;
  usedByJobStepId?: string;
  method: 'QR_CODE' | 'FACE_VERIFICATION' | 'STAFF_CONFIRMATION';
  purpose: 'DELIVERY_SENDER' | 'DELIVERY_RECEIVER';
  requiredPermission?: string;
  issuedAt?: string;
  validUntil?: string;
  revokedAt?: string;
}

// ----- 8. Schedule Types (Staff Operations) -----
export type ScheduleType = 'ONCE' | 'INTERVAL' | 'CRON';

export interface ScheduleCreateRequest {
  workflowId: string;
  robotId?: string | null;
  scheduleCode: string;
  scheduleName: string;
  scheduleType: ScheduleType;
  timezone: string;
  startsAt: string;
  endsAt?: string | null;
  intervalSec?: number | null;
  cronExpression?: string | null;
  inputTemplateJson: Record<string, any>;
  priority?: number;
  misfirePolicy: 'SKIP' | 'FIRE_ONCE';
}

export interface ScheduleResponse {
  scheduleId: string;
  workflowId: string;
  robotId?: string | null;
  createdByAccountId?: string;
  scheduleCode: string;
  scheduleName: string;
  scheduleType: ScheduleType | string;
  timezone: string;
  startsAt?: string | null;
  endsAt?: string | null;
  intervalSec?: number | null;
  cronExpression?: string | null;
  inputTemplateJson?: any;
  priority?: number;
  misfirePolicy?: 'SKIP' | 'FIRE_ONCE';
  status: 'ACTIVE' | 'PAUSED' | 'RETIRED';
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  rowVersion?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ScheduleQueryParams {
  status?: 'ACTIVE' | 'PAUSED' | 'RETIRED';
  includeDeleted?: boolean;
  page?: number;
  size?: number;
}

// ----- 9. Job Event Types -----
export interface JobEventResponse {
  jobEventId: string;
  jobId: string;
  robotId?: string | null;
  jobTaskId?: string | null;
  jobStepId?: string | null;
  actorAccountId?: string | null;
  producerType: 'SERVER' | 'ROBOT' | 'ADMIN' | 'STAFF' | 'SCHEDULER';
  eventType: string;
  newStatus?: string;
  previousStatus?: string;
  eventDataJson?: any;
  occurredAt?: string;
}

// ----- 10. Hospital Information Types (Staff Operations /createHospital) -----
export interface HospitalInformationRequest {
  title: string;
  content: string;
  infoCategory: 'GENERAL' | 'HOSPITAL_PROFILE' | string;
  languageCode?: string;
  keywordsJson?: string[];
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
}

export interface HospitalInformationResponse {
  hospitalInformationId: string;
  title: string;
  content: string;
  infoCategory: string;
  languageCode: string;
  keywordsJson?: string[];
  status?: string;
  publicVisible?: boolean;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  createdAt?: string;
  updatedAt?: string;
  // Legacy / convenience fields
  hospitalCode?: string;
  hospitalName?: string;
  phone?: string;
  address?: string;
  website?: string;
  active?: boolean;
}

// ----- 11. Staff Profile & Shifts Types -----
export interface StaffProfileSummary {
  staffProfileId: string;
  staffCode: string;
  departmentCode: string;
  jobTitle: string;
  contactExtension?: string | null;
  url?: string | null;
  active: boolean;
  createdAt: string;
  faceStatus?: StaffFaceStatusValue | null;
  faceAvatarVersion?: string | null;
  updatedAt: string;
}

export interface SlotResponse {
  slotId?: string;
  slotCode?: string;
  slotName?: string;
  startTime?: string;
  endTime?: string;
}

export interface ShiftResponse {
  shiftId: string;
  staffProfileId: string;
  staffCode: string;
  roomId?: string | null;
  roomCode?: string | null;
  shiftCode: string;
  shiftName: string;
  startsAt: string;
  endsAt: string;
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  note?: string | null;
  slots?: SlotResponse[];
  createdAt: string;
  updatedAt: string;
}

export interface StaffMeResponse {
  account: UserProfileResponse;
  staffProfile: StaffProfileSummary;
  activeShifts: ShiftResponse[];
}

export interface ShiftQueryParams {
  status?: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  page?: number;
  size?: number;
}

// ----- 11b. On-Duty Staff (GET /api/v1/staff/on-duty) -----
export interface OnDutyStaffResponse {
  staffProfileId: string;
  accountId: string;
  fullName: string;
  avatarUrl?: string | null;
  shiftId: string;
  startsAt: string;
  endsAt: string;
  checkedInAt?: string | null;
  roomId?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
  endpointId?: string | null;
  deliverable: boolean;
  reason?: string | null;
}
// ----- 12. Service Request Types -----
export type ServiceRequestStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'QUEUED'
  | 'IN_PROGRESS'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'RECOVERY_REQUIRED';

export interface ServiceRequestResponse {
  serviceRequestId: string;
  requestedByAccountId: string;
  requestedRobotId?: string | null;
  requestCode: string;
  requestType: 'NAVIGATION' | 'ESCORT' | 'DELIVERY' | 'OPERATIONAL';
  sourceType: string;
  priority: number;
  status: ServiceRequestStatus;
  requestNote?: string | null;
  requestDataJson?: any;
  idempotencyKey?: string;
  requestedAt: string;
  scheduledAt?: string | null;
  cancelledAt?: string | null;
  completedAt?: string | null;
  rowVersion?: number;
  updatedAt?: string;
}

// ----- 13. Navigation & Escort Dispatch Types -----
export interface NavigationCreateRequest {
  mapId: string;
  navigationMode: 'STANDARD' | 'ACCESSIBLE';
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  destinationEndpointId?: string | null;
  destinationGroupId?: string | null;
  roomId?: string | null;
  originEndpointId?: string | null;
  accessibilityNeed?: string | null;
  passengerCount: number;
  arrivalInstruction?: string | null;
  priority?: number;
  note?: string | null;
  data?: any;
}

export interface NavigationResponse {
  request: ServiceRequestResponse;
  mapId: string;
  workflowId?: string | null;
  roomId?: string | null;
  originEndpointId?: string | null;
  destinationEndpointId?: string | null;
  destinationGroupId?: string | null;
  resolvedEndpointId?: string | null;
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  navigationMode: 'STANDARD' | 'ACCESSIBLE';
  accessibilityNeed?: string | null;
  passengerCount: number;
  arrivalInstruction?: string | null;
}

export interface EscortCreateRequest {
  mapId: string;
  escortMode: 'GUIDED' | 'ASSISTED';
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  walkingSpeedMps: number; // 0.1 - 0.3
  originRoomId?: string | null;
  destinationRoomId?: string | null;
  originEndpointId?: string | null;
  destinationEndpointId?: string | null;
  destinationGroupId?: string | null;
  patientReference?: string | null;
  confirmationTimeoutSec?: number;
  escortNote?: string | null;
  priority?: number;
  note?: string | null;
  data?: any;
}

export interface EscortResponse {
  request: ServiceRequestResponse;
  mapId: string;
  originRoomId?: string | null;
  destinationRoomId?: string | null;
  originEndpointId?: string | null;
  destinationEndpointId?: string | null;
  destinationGroupId?: string | null;
  resolvedEndpointId?: string | null;
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  patientReference?: string | null;
  escortMode: 'GUIDED' | 'ASSISTED';
  walkingSpeedMps: number;
  confirmationTimeoutSec?: number;
  escortNote?: string | null;
}

// ----- 14. Job Operations & Lifecycle Types -----
export type JobStatus =
  | 'QUEUED'
  | 'ACCEPTED'
  | 'RUNNING'
  | 'SUSPENDING'
  | 'SUSPENDED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'RECOVERY_REQUIRED';

export interface JobStepResponse {
  jobStepId: string;
  stepCodeSnapshot?: string;
  stepTypeSnapshot?: string;
  status: string;
  resolvedInputsJson?: Record<string, unknown>;
  resultJson?: Record<string, unknown>;
  executionSequenceNo?: number;
  startedAt?: string | null;
  endedAt?: string | null;
  selectedAt?: string | null;
  rowVersion?: number;
  errorCode?: string | null;
  errorDetailsJson?: Record<string, unknown> | null;
  timeoutSecSnapshot?: number | null;
  interruptionReason?: string | null;
  interruptionRequestedAt?: string | null;
}

export interface JobTaskResponse {
  jobTaskId: string;
  steps?: JobStepResponse[];
}

export interface SuspensionHoldResponse {
  source: 'MANUAL' | 'VOICE' | 'MEDIA' | 'INCIDENT' | 'JOB' | string;
  sourceId?: string | null;
  createdAt?: string | null;
}

export interface PatrolJobState {
  round?: number;
  repeatCount?: number;
  continuous?: boolean;
  resumeRequested?: boolean;
  suspendRequestedAt?: string | null;
  suspendedAt?: string | null;
  suspendedDurationMs?: number | null;
  selectedStepId?: string | null;
  targetEndpointId?: string | null;
  phase?: string | null;
  resumeBlockedReason?: string | null;
  holds?: SuspensionHoldResponse[];
}

export interface JobDetailResponse {
  job: JobResponse;
  tasks?: JobTaskResponse[];
  steps?: JobStepResponse[];
  patrol?: PatrolJobState | null;
}

export interface JobResponse {
  jobId: string;
  workflowId?: string | null;
  serviceRequestId?: string | null;
  scheduleId?: string | null;
  robotId?: string | null;
  mapId: string;
  assignedStaffAccountId?: string | null;
  jobCode: string;
  status: JobStatus;
  priority: number;
  inputJson?: any;
  contextJson?: any;
  resultJson?: any;
  workflowHash?: string;
  protocolVersion?: number;
  schemaVersion?: number;
  graphVersion?: number;
  dispatchCommandId?: string | null;
  dispatchExpiresAt?: string | null;
  queuedAt?: string | null;
  acceptedAt?: string | null;
  startedAt?: string | null;
  cancelCommandId?: string | null;
  cancelRequestedAt?: string | null;
  endedAt?: string | null;
  errorCode?: string | null;
  failureReason?: string | null;
  reconciledAt?: string | null;
  reconciliationNote?: string | null;
  rowVersion?: number;
  beOrchestrated?: boolean;
  selectedJobStepId?: string | null;
  stopStatus?: string | null;
  stopRequestedAt?: string | null;
  stopConfirmedAt?: string | null;
  tasks?: JobTaskResponse[];
  steps?: JobStepResponse[];
}

export interface JobCloseState {
  jobId: string;
  jobStatus: JobStatus;
  stopStatus?: 'NOT_REQUIRED' | 'PENDING' | 'CONFIRMED' | 'RECOVERY_REQUIRED' | null;
  motionStatus: 'STOPPED' | 'STOPPING' | 'UNKNOWN' | 'NOT_REQUIRED';
  cargoStatus: 'LOADED' | 'WAITING_STAFF' | 'RECOVERED' | 'CLEAR';
  nextAction: 'WAIT_STOP' | 'CONFIRM_CARGO_RECOVERY' | 'WAIT_PI' | 'REVIEW_OPERATION' | 'NONE';
  closed: boolean;
  mqttPending: boolean;
}

export interface CargoRecoveryChecks {
  cargoRemoved: boolean;
  compartmentClosed: boolean;
  compartmentLocked: boolean;
}

export interface CancelJobRequest {
  reason: string;
}

export interface JobQueryParams {
  status?: JobStatus;
  workflowId?: string;
  requestId?: string;
  robotId?: string;
  from?: string;
  to?: string;
  includeDeleted?: boolean;
  page?: number;
  size?: number;
}

// ----- 15. Published Workflows, Patrol Templates & Battery Policy Types -----
export interface PublishedPatrolRoute {
  priority?: number | null;
  routeId: string;
  workflowId: string;
  name: string;
  inputs: {
    map_id: string;
    checkpoints: Array<{ endpoint_id: string } | { endpoint_group_id: string }>;
    patrol_repeat_count?: number;
    max_speed_mps?: number;
  };
  createdAt: string;
}

export interface PublishedWorkflowSummaryResponse {
  workflowId: string;
  workflowCode: string;
  versionNo: number;
  workflowName: string;
  serviceType: string;
  description?: string | null;
  requiredCapabilitiesJson?: any;
  maxDurationSec?: number | null;
  graphVersion?: number;
  schemaVersion?: number;
  publishedAt?: string | null;
}

export interface WorkflowResponse extends PublishedWorkflowSummaryResponse {
  priority?: number | null;
  startStepId?: string | null;
  publishedByAccountId?: string | null;
  inputSchemaJson?: Record<string, any> | null;
  inputUiJson?: Record<string, any> | null;
  defaultInputsJson?: Record<string, any> | null;
  outputMappingJson?: Record<string, any> | null;
  maxTotalVisits?: number | null;
  definitionHash?: string | null;
  status: 'DRAFT' | 'VALIDATED' | 'PUBLISHED' | 'ARCHIVED' | string;
  acceptsNewJobs?: boolean;
  rowVersion?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkflowStepDefinitionResponse {
  stepId: string;
  workflowId: string;
  taskId: string;
  stepTypeCode: string;
  stepCode: string;
  stepName: string;
  sequenceNo: number;
  description?: string | null;
  enabled: boolean;
  paramsJson?: Record<string, any> | null;
  inputMappingJson?: Record<string, any> | null;
  timeoutSec?: number;
}

export interface WorkflowTransitionDefinitionResponse {
  transitionId: string;
  workflowId: string;
  fromStepId: string;
  toStepId?: string | null;
  outcome: 'SUCCESS' | 'FAILURE' | 'TIMEOUT' | string;
  conditionJson?: Record<string, any> | null;
  priority?: number;
  defaultTransition?: boolean;
  terminalStatus?: string | null;
}

export interface WorkflowDetailResponse {
  workflow: WorkflowResponse;
  tasks?: any[];
  steps?: WorkflowStepDefinitionResponse[];
  transitions?: WorkflowTransitionDefinitionResponse[];
  compiledDefinitionJson?: any;
}

export interface PatrolTemplateResult {
  workflowId: string;
  checkpointCount: number;
  available: boolean;
}

export interface WorkflowJobCreateRequest {
  robotId: string;
  mapId?: string | null;
  navigationSessionId?: string | null;
  inputs: Record<string, any>;
  priority?: number;
}

export interface WorkflowJobCreateResult {
  jobId: string;
  workflowId: string;
  status: JobStatus | string;
  replayed?: boolean;
}

export interface RobotChargerDto {
  endpointId: string;
  endpointCode: string;
  endpointName: string;
  mapId: string;
}

export interface RobotBatteryPolicyStatus {
  robotId: string;
  state: string;
  episodeId?: string | null;
  measuredPercent?: number | null;
  measuredFresh?: boolean;
  lowThreshold?: number;
  criticalThreshold?: number;
  rearmThreshold?: number;
  foregroundBlocked?: boolean;
  returnJobId?: string | null;
  chargerEndpointId?: string | null;
  blockedReason?: string | null;
  lastEvaluatedAt?: string | null;
  testMode?: boolean;
  testExpiresAt?: string | null;
  dryRun?: boolean;
  requestedPercent?: number | null;
  wouldAlert?: boolean;
  wouldReturn?: boolean;
  eligibleChargers?: RobotChargerDto[];
  warningJobId?: string | null;
}

