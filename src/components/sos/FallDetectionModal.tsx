import React from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  MapPin,
  Navigation,
  ShieldAlert,
  Video,
  XCircle,
} from 'lucide-react-native';
import { userMessage } from '../../api/userMessage';
import { AlertResponse, IncidentResponse } from '../../api/types';
import { Colors, Shadows, Spacing } from '../../constants/theme';
import {
  classifyEmergencyAlertKind,
  EmergencyAlertKind,
  getFallConfirmationActionState,
  SosCompletedCallRecord,
  SosCompletionPermission,
  SosDecisionPermission,
} from '../../screens/main/sosDecision';
import { useAuthStore } from '../../store/useAuthStore';

interface FallDetectionModalProps {
  visible: boolean;
  onClose: () => void;
  onAcknowledge?: () => void;
  onStartCall?: () => void;
  onStartCameraView?: () => void;
  alertItem?: AlertResponse | null;
  incident?: IncidentResponse | null;
  incidentId?: string;
  alertKind?: EmergencyAlertKind;
  completedCameraView?: SosCompletedCallRecord | null;
  decisionPermission?: SosDecisionPermission | null;
  completionPermission?: SosCompletionPermission | null;
  isSubmittingDecision?: boolean;
  onConfirmIncident?: () => void;
  onRequestFalseAlarm?: () => void;
  onRequestCompleteSos?: () => void;
  onRetryCloseSos?: () => void;
  onOpenMapRoute?: () => void;
  locationSummary?: string | null;
  location?: string;
  robotName?: string;
}

type IncidentStatusKey =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CLOSED'
  | 'FALSE_ALARM';

function normalizeRobotDisplayName(rawName: string): string {
  const cleaned = userMessage(rawName, 'Robot').trim();
  const deduped = cleaned.replace(/^(robot)(\s+robot\b)+/i, '$1').trim();
  return deduped || 'Robot';
}

function getHeroAppearance(
  status: IncidentStatusKey,
  isGestureSos: boolean,
): { bg: string; badgeText: string; isTerminalPositive: boolean } {
  switch (status) {
    case 'CLOSED':
      return { bg: '#334155', badgeText: 'ĐÃ ĐÓNG SỰ CỐ', isTerminalPositive: true };
    case 'FALSE_ALARM':
      return { bg: '#475569', badgeText: 'BÁO NHẦM', isTerminalPositive: true };
    case 'RESOLVED':
      return { bg: '#166534', badgeText: 'ĐÃ GIẢI QUYẾT', isTerminalPositive: true };
    case 'IN_PROGRESS':
      return { bg: Colors.heroSurface, badgeText: 'ĐANG XỬ LÝ SỰ CỐ', isTerminalPositive: false };
    case 'OPEN':
    case 'ACKNOWLEDGED':
    default:
      return {
        bg: Colors.danger,
        badgeText: isGestureSos ? 'CẢNH BÁO CỬ CHỈ SOS' : 'CẢNH BÁO TÉ NGÃ',
        isTerminalPositive: false,
      };
  }
}

function getMetricStatusLabel(status: IncidentStatusKey): string {
  switch (status) {
    case 'IN_PROGRESS':
      return 'Đang xử lý';
    case 'RESOLVED':
      return 'Đã giải quyết';
    case 'FALSE_ALARM':
      return 'Báo nhầm';
    case 'CLOSED':
      return 'Đã đóng';
    case 'OPEN':
    case 'ACKNOWLEDGED':
    default:
      return 'Chờ xác minh';
  }
}

function getDetectionSourceLabel(source: unknown): string {
  if (source === 'PATROL_VISION_AI') return 'Tuần tra tự động';
  if (source === 'CONTINUOUS_VISION_AI') return 'Camera liên tục';
  return 'Camera AI robot';
}

export const FallDetectionModal: React.FC<FallDetectionModalProps> = ({
  visible,
  onClose,
  onStartCall,
  onStartCameraView,
  alertItem,
  incident,
  alertKind,
  completedCameraView,
  decisionPermission,
  completionPermission,
  isSubmittingDecision = false,
  onConfirmIncident,
  onRequestFalseAlarm,
  onRequestCompleteSos,
  onRetryCloseSos,
  onOpenMapRoute,
  locationSummary,
  location = 'Chưa có vị trí từ Backend',
  robotName = 'Robot',
}) => {
  const { user } = useAuthStore();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  const resolvedKind = alertKind || classifyEmergencyAlertKind(alertItem, incident);
  const isGestureSos = resolvedKind === 'AUTO_GESTURE_SOS';
  const incidentStatus: IncidentStatusKey =
    (incident?.status as IncidentStatusKey) ||
    (alertItem?.status === 'RESOLVED' || alertItem?.status === 'CLOSED'
      ? (alertItem.status as IncidentStatusKey)
      : alertItem?.status === 'ACKNOWLEDGED'
      ? 'ACKNOWLEDGED'
      : 'OPEN');

  const dataJson = alertItem?.dataJson || {};
  const confidencePct =
    typeof dataJson?.confidence === 'number'
      ? `${(dataJson.confidence * 100).toFixed(1)}%`
      : typeof dataJson?.metrics?.confidence === 'number'
      ? `${(dataJson.metrics.confidence * 100).toFixed(1)}%`
      : null;

  const displayRobot = normalizeRobotDisplayName(robotName);
  const displayLocation = userMessage(dataJson?.map_name || location, 'Khu vực bệnh viện');
  const statusLabel = getMetricStatusLabel(incidentStatus);
  const detectionSourceLabel = getDetectionSourceLabel(dataJson?.source);
  const hero = getHeroAppearance(incidentStatus, isGestureSos);

  const eventTimeStr = alertItem?.createdAt
    ? new Date(alertItem.createdAt).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Vừa xong';

  const alertMessage = userMessage(
    alertItem?.message,
    isGestureSos
      ? `CẢNH BÁO AI: ${displayRobot} tại '${displayLocation}' phát hiện cử chỉ cầu cứu SOS.`
      : `CẢNH BÁO AI: ${displayRobot} tại '${displayLocation}' phát hiện người có dấu hiệu té ngã.`,
  );

  const handleTriggerCameraView = () => {
    onClose();
    if (onStartCameraView) {
      onStartCameraView();
    } else {
      onStartCall?.();
    }
  };

  const isClosedOrFalseAlarm =
    incidentStatus === 'CLOSED' || incidentStatus === 'FALSE_ALARM';
  const isResolvedPendingClose = incidentStatus === 'RESOLVED';
  const isTerminalPreview = isClosedOrFalseAlarm || isResolvedPendingClose;

  const fallActionState = getFallConfirmationActionState({
    alertKind: resolvedKind,
    incident,
    isViewingActiveMonitorForIncident: false,
    hasCompletedCameraView: Boolean(completedCameraView),
    decisionPermission,
  });

  const cameraHeaderStatus = isTerminalPreview
    ? 'Đã kết thúc'
    : incidentStatus === 'IN_PROGRESS'
    ? 'Đang xử lý'
    : completedCameraView
    ? 'Đã kiểm tra camera'
    : 'Chờ kiểm tra camera';

  const previewHeight = Math.min(196, Math.round(screenWidth * 0.48));
  const hasSecondaryActions = Boolean(onOpenMapRoute) || Boolean(decisionPermission?.allowed);

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.container}>
        {/* ===== TOP BAR ===== */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
          <TouchableOpacity onPress={onClose} style={styles.backBtnHeader} activeOpacity={0.75}>
            <ArrowLeft size={16} color={Colors.primary} />
            <Text style={styles.backBtnHeaderText}>Quay lại</Text>
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <Text style={styles.brandText}>MEDIASSISTROVER · STAFF</Text>
            <Text style={styles.staffName} numberOfLines={1}>
              {user?.fullName || 'Nhân viên'}
            </Text>
          </View>

          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollBody,
            { paddingBottom: Math.max(insets.bottom, 20) + 16 },
          ]}
        >
          {/* ===== HERO BANNER ===== */}
          <View style={[styles.urgentBanner, { backgroundColor: hero.bg }]}>
            <View style={styles.heroTopRow}>
              <View style={styles.heroPill}>
                <View style={styles.heroPillDot} />
                <Text style={styles.heroPillText} numberOfLines={1}>
                  {hero.badgeText}
                </Text>
              </View>

              <View style={styles.heroTimeChip}>
                <Clock size={12} color="#FFFFFF" />
                <Text style={styles.heroTimeText} numberOfLines={1}>
                  {eventTimeStr}
                </Text>
              </View>
            </View>

            <View style={styles.heroMainRow}>
              <View style={styles.urgentIconBox}>
                {hero.isTerminalPositive ? (
                  <CheckCircle2 size={22} color="#FFFFFF" strokeWidth={2.4} />
                ) : (
                  <AlertTriangle size={22} color="#FFFFFF" strokeWidth={2.4} />
                )}
              </View>

              <View style={styles.urgentTextBox}>
                <Text style={styles.urgentTitle}>
                  {isGestureSos
                    ? 'Phát hiện cử chỉ cầu cứu SOS'
                    : 'Phát hiện người có dấu hiệu té ngã'}
                </Text>
                <View style={styles.heroSubtitleRow}>
                  <MapPin size={13} color="rgba(255, 255, 255, 0.88)" />
                  <Text style={styles.urgentSub} numberOfLines={1}>
                    {displayLocation} · {displayRobot}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {/* ===== AI CAMERA CARD ===== */}
          <View style={styles.aiCard}>
            <View style={styles.aiCardHeader}>
              <View style={styles.aiHeaderLeft}>
                <Camera size={14} color={Colors.heroSurface} />
                <Text style={styles.aiHeaderText} numberOfLines={1}>
                  CAMERA AI
                </Text>
              </View>

              <View
                style={[
                  styles.aiStatusPill,
                  isTerminalPreview && styles.aiStatusPillMuted,
                ]}
              >
                <View
                  style={[
                    styles.aiStatusDot,
                    {
                      backgroundColor: isTerminalPreview
                        ? '#64748B'
                        : completedCameraView
                        ? '#16A34A'
                        : '#0284C7',
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.aiStatusText,
                    isTerminalPreview && styles.aiStatusTextMuted,
                  ]}
                  numberOfLines={1}
                >
                  {cameraHeaderStatus}
                </Text>
              </View>
            </View>

            {isTerminalPreview ? (
              <View style={[styles.previewStage, styles.previewStageMuted, { height: previewHeight }]}>
                <View style={styles.previewBadgeChip}>
                  <Text style={styles.previewBadgeText} numberOfLines={1}>
                    {isGestureSos ? 'Cử chỉ cầu cứu' : 'Nghi té ngã'}
                    {confidencePct ? ` · ${confidencePct}` : ''}
                  </Text>
                </View>

                <View style={styles.previewLaunchCircleMuted}>
                  <Video size={24} color="#94A3B8" />
                </View>
                <Text style={styles.previewTitleMuted}>Phiên cảnh báo đã kết thúc</Text>
                <Text style={styles.previewSub} numberOfLines={1}>
                  Trạng thái hiện tại: {statusLabel}
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.previewStage, { height: previewHeight }]}
                onPress={handleTriggerCameraView}
                activeOpacity={0.86}
              >
                {/* 4 góc khung ngắm camera */}
                <View style={[styles.bracket, styles.bracketTopLeft]} pointerEvents="none" />
                <View style={[styles.bracket, styles.bracketTopRight]} pointerEvents="none" />
                <View style={[styles.bracket, styles.bracketBottomLeft]} pointerEvents="none" />
                <View style={[styles.bracket, styles.bracketBottomRight]} pointerEvents="none" />

                <View style={styles.previewBadgeChip}>
                  <Text style={styles.previewBadgeText} numberOfLines={1}>
                    {isGestureSos ? 'Cử chỉ cầu cứu' : 'Nghi té ngã'}
                    {confidencePct ? ` · ${confidencePct}` : ''}
                  </Text>
                </View>

                <View style={styles.previewLaunchCircle}>
                  <Video size={26} color="#FFFFFF" />
                </View>
                <Text style={styles.previewTitle}>
                  {completedCameraView || incidentStatus === 'IN_PROGRESS'
                    ? 'Chạm để xem lại camera robot'
                    : 'Chạm để mở camera trực tiếp'}
                </Text>
                <Text style={styles.previewSub} numberOfLines={1}>
                  Chỉ xem hình ảnh · Không bật âm thanh
                </Text>
              </TouchableOpacity>
            )}

            <View style={styles.metricsRow}>
              <View style={styles.metricCol}>
                <Text style={styles.metricLabel} numberOfLines={1}>
                  ĐỘ TIN CẬY
                </Text>
                <Text style={styles.metricVal} numberOfLines={1}>
                  {confidencePct || 'AI Vision'}
                </Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricCol}>
                <Text style={styles.metricLabel} numberOfLines={1}>
                  TRẠNG THÁI
                </Text>
                <Text style={styles.metricVal} numberOfLines={1}>
                  {statusLabel}
                </Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricCol}>
                <Text style={styles.metricLabel} numberOfLines={1}>
                  KHU VỰC
                </Text>
                <Text style={styles.metricVal} numberOfLines={1}>
                  {displayLocation}
                </Text>
              </View>
            </View>
          </View>

          {locationSummary ? (
            <View style={styles.locationSummaryBanner}>
              <MapPin size={15} color="#0369A1" style={{ marginTop: 1 }} />
              <Text style={styles.locationSummaryText}>{locationSummary}</Text>
            </View>
          ) : null}

          {/* ===== BỘ NÚT ĐIỀU HÀNH XỬ LÝ SỰ CỐ ===== */}
          <View style={styles.actionButtonGroup}>
            {isClosedOrFalseAlarm ? (
              <View style={styles.terminalStatusCard}>
                <AlertOctagon size={18} color="#475569" />
                <Text style={styles.terminalStatusText}>
                  {incidentStatus === 'FALSE_ALARM'
                    ? 'Đã đóng (Báo nhầm)'
                    : 'Đã đóng hoàn tất'}
                </Text>
              </View>
            ) : isResolvedPendingClose ? (
              <>
                <View style={styles.resolvedNoticeBox}>
                  <Text style={styles.resolvedNoticeTitle}>
                    Đã giải quyết sự cố · Chờ đóng hoàn tất
                  </Text>
                  {incident?.resolutionNote ? (
                    <Text style={styles.resolvedNoticeNote}>
                      Ghi chú: {incident.resolutionNote}
                    </Text>
                  ) : null}
                </View>

                {completionPermission?.allowed ? (
                  <TouchableOpacity
                    style={[styles.resolveBtn, isSubmittingDecision && { opacity: 0.6 }]}
                    onPress={() => onRetryCloseSos?.()}
                    disabled={isSubmittingDecision}
                    activeOpacity={0.85}
                  >
                    {isSubmittingDecision ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <CheckCircle2 size={16} color="#FFFFFF" />
                        <Text style={styles.resolveBtnText}>
                          {isGestureSos ? 'Thử đóng sự cố SOS' : 'Thử đóng sự cố té ngã'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.permissionHint}>
                    {completionPermission?.reason ||
                      'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền đóng sự cố.'}
                  </Text>
                )}
              </>
            ) : incidentStatus === 'IN_PROGRESS' ? (
              <>
                {onOpenMapRoute && (
                  <TouchableOpacity
                    style={styles.mapRouteBtn}
                    onPress={() => {
                      onClose();
                      onOpenMapRoute();
                    }}
                    activeOpacity={0.85}
                  >
                    <Navigation size={18} color="#FFFFFF" />
                    <Text style={styles.primaryCtaText}>Xem đường đến SOS</Text>
                  </TouchableOpacity>
                )}

                {completionPermission?.allowed ? (
                  <TouchableOpacity
                    style={[styles.resolveBtn, isSubmittingDecision && { opacity: 0.6 }]}
                    onPress={() => {
                      onClose();
                      onRequestCompleteSos?.();
                    }}
                    disabled={isSubmittingDecision}
                    activeOpacity={0.85}
                  >
                    {isSubmittingDecision ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <CheckCircle2 size={16} color="#FFFFFF" />
                        <Text style={styles.resolveBtnText}>{isGestureSos ? 'Xác nhận kết thúc SOS' : 'Xác nhận kết thúc té ngã'}</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.permissionHint}>
                    {completionPermission?.reason ||
                      'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền kết thúc sự cố.'}
                  </Text>
                )}

                <TouchableOpacity
                  style={styles.secondaryOutlineBtn}
                  onPress={handleTriggerCameraView}
                  activeOpacity={0.85}
                >
                  <Video size={16} color={Colors.actionSurface} />
                  <Text style={styles.secondaryOutlineBtnText}>Xem lại camera robot</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.directCallBtn}
                  onPress={handleTriggerCameraView}
                  activeOpacity={0.85}
                >
                  <Video size={18} color="#FFFFFF" />
                  <Text style={styles.directCallBtnText}>
                    {completedCameraView ? 'Xem lại camera robot' : 'Xem camera robot'}
                  </Text>
                </TouchableOpacity>

                {fallActionState.requiresCameraReopen ? (
                  <>
                    {hasSecondaryActions && (
                      <View style={styles.subActionRow}>
                        {onOpenMapRoute ? (
                          <TouchableOpacity
                            style={styles.mapOutlineBtn}
                            onPress={() => {
                              onClose();
                              onOpenMapRoute();
                            }}
                            activeOpacity={0.85}
                          >
                            <Navigation size={15} color="#0369A1" />
                            <Text style={styles.mapOutlineBtnText} numberOfLines={1}>
                              Xem vị trí trên bản đồ
                            </Text>
                          </TouchableOpacity>
                        ) : null}

                        {decisionPermission?.allowed ? (
                          <TouchableOpacity
                            style={styles.falseAlarmBtn}
                            onPress={() => {
                              onClose();
                              onRequestFalseAlarm?.();
                            }}
                            disabled={isSubmittingDecision}
                            activeOpacity={0.8}
                          >
                            <XCircle size={15} color={Colors.danger} />
                            <Text style={styles.falseAlarmBtnText} numberOfLines={1}>
                              Báo nhầm
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )}

                    {!decisionPermission?.allowed && (
                      <Text style={styles.permissionHint}>
                        {decisionPermission?.reason ||
                          'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền xác nhận sự cố.'}
                      </Text>
                    )}
                  </>
                ) : (
                  <>
                    {decisionPermission?.allowed ? (
                      <View style={styles.subActionRow}>
                        <TouchableOpacity
                          style={[styles.confirmDangerBtn, { flex: 1.25 }]}
                          onPress={() => onConfirmIncident?.()}
                          disabled={isSubmittingDecision}
                          activeOpacity={0.85}
                        >
                          {isSubmittingDecision ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <CheckCircle2 size={16} color="#FFFFFF" />
                              <Text style={styles.primaryCtaText}>
                                {fallActionState.primaryActionLabel}
                              </Text>
                            </>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.falseAlarmBtn, { flex: 0.9 }]}
                          onPress={() => {
                            onClose();
                            onRequestFalseAlarm?.();
                          }}
                          disabled={isSubmittingDecision}
                          activeOpacity={0.8}
                        >
                          <XCircle size={16} color={Colors.danger} />
                          <Text style={styles.falseAlarmBtnText}>Báo nhầm</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <Text style={styles.permissionHint}>
                        {decisionPermission?.reason ||
                          'Chỉ ADMIN hoặc nhân viên được phân công xử lý SOS mới có quyền xác nhận sự cố.'}
                      </Text>
                    )}

                    {onOpenMapRoute && (
                      <TouchableOpacity
                        style={styles.mapOutlineBtnFull}
                        onPress={() => {
                          onClose();
                          onOpenMapRoute();
                        }}
                        activeOpacity={0.85}
                      >
                        <Navigation size={16} color="#0369A1" />
                        <Text style={styles.mapOutlineBtnText}>Xem vị trí trên bản đồ</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}

                {fallActionState.helperMessage ? (
                  <View style={styles.helperCallout}>
                    <Info size={16} color="#1D4ED8" style={{ marginTop: 2 }} />
                    <Text style={styles.helperCalloutText}>{fallActionState.helperMessage}</Text>
                  </View>
                ) : null}
              </>
            )}
          </View>

          {/* ===== THÔNG TIN CHI TIẾT ===== */}
          <Text style={styles.sectionTitle}>THÔNG TIN CHI TIẾT</Text>
          <View style={styles.detailsCard}>
            <View style={styles.detailRow}>
              <View style={styles.detailIconCircle}>
                <FileText size={16} color={Colors.actionSurface} />
              </View>
              <View style={styles.detailTextBox}>
                <Text style={styles.detailLabel}>NỘI DUNG</Text>
                <Text style={styles.detailValue}>{alertMessage}</Text>
              </View>
            </View>

            <View style={styles.detailDivider} />

            <View style={styles.detailRow}>
              <View style={styles.detailIconCircle}>
                <ShieldAlert size={16} color="#DC2626" />
              </View>
              <View style={styles.detailTextBox}>
                <Text style={styles.detailLabel}>NGUỒN PHÁT HIỆN</Text>
                <Text style={styles.detailValue}>
                  {detectionSourceLabel}
                  {confidencePct ? ` · Độ tin cậy ${confidencePct}` : ''}
                </Text>
              </View>
            </View>

            <View style={styles.detailDivider} />

            <View style={styles.detailRow}>
              <View style={styles.detailIconCircle}>
                <Clock size={16} color="#0F766E" />
              </View>
              <View style={styles.detailTextBox}>
                <Text style={styles.detailLabel}>THỜI ĐIỂM</Text>
                <Text style={styles.detailValue}>{eventTimeStr}</Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm + 2,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backBtnHeader: {
    width: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  backBtnHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  brandText: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.6,
  },
  staffName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  headerSpacer: {
    width: 82,
  },
  scrollBody: {
    padding: Spacing.md,
  },
  urgentBanner: {
    borderRadius: 20,
    padding: 16,
    marginBottom: Spacing.md,
    gap: 12,
    ...Shadows.hero,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroPill: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    gap: 6,
  },
  heroPillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FDE047',
  },
  heroPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  heroTimeChip: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  heroTimeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  urgentIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  urgentTextBox: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  urgentTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  heroSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  urgentSub: {
    flex: 1,
    fontSize: 12.5,
    color: 'rgba(255, 255, 255, 0.92)',
    fontWeight: '600',
  },
  aiCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md,
    ...Shadows.card,
  },
  aiCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    backgroundColor: Colors.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    gap: 8,
  },
  aiHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  aiHeaderText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.heroSurface,
    letterSpacing: 0.6,
  },
  aiStatusPill: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  aiStatusPillMuted: {
    backgroundColor: '#E2E8F0',
  },
  aiStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  aiStatusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#075985',
  },
  aiStatusTextMuted: {
    color: '#475569',
  },
  previewStage: {
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    position: 'relative',
  },
  previewStageMuted: {
    backgroundColor: '#1E293B',
  },
  bracket: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderColor: 'rgba(125, 211, 252, 0.55)',
  },
  bracketTopLeft: {
    top: 14,
    left: 14,
    borderTopWidth: 2.5,
    borderLeftWidth: 2.5,
    borderTopLeftRadius: 6,
  },
  bracketTopRight: {
    top: 14,
    right: 14,
    borderTopWidth: 2.5,
    borderRightWidth: 2.5,
    borderTopRightRadius: 6,
  },
  bracketBottomLeft: {
    bottom: 14,
    left: 14,
    borderBottomWidth: 2.5,
    borderLeftWidth: 2.5,
    borderBottomLeftRadius: 6,
  },
  bracketBottomRight: {
    bottom: 14,
    right: 14,
    borderBottomWidth: 2.5,
    borderRightWidth: 2.5,
    borderBottomRightRadius: 6,
  },
  previewBadgeChip: {
    position: 'absolute',
    top: 12,
    left: 22,
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  previewBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  previewLaunchCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.actionSurface,
    borderWidth: 2,
    borderColor: 'rgba(125, 211, 252, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    marginTop: 8,
  },
  previewLaunchCircleMuted: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(148, 163, 184, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    marginTop: 8,
  },
  previewTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#F8FAFC',
    textAlign: 'center',
  },
  previewTitleMuted: {
    fontSize: 14,
    fontWeight: '700',
    color: '#CBD5E1',
    textAlign: 'center',
  },
  previewSub: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 3,
    textAlign: 'center',
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    backgroundColor: '#FFFFFF',
  },
  metricCol: {
    flex: 1,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  metricLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  metricVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  metricDivider: {
    width: 1,
    height: 22,
    backgroundColor: Colors.border,
  },
  locationSummaryBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F0F9FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    marginBottom: Spacing.md,
  },
  locationSummaryText: {
    flex: 1,
    fontSize: 12.5,
    color: '#0369A1',
    fontWeight: '700',
    lineHeight: 18,
  },
  actionButtonGroup: {
    marginBottom: Spacing.md + 2,
    gap: 10,
  },
  directCallBtn: {
    height: 52,
    borderRadius: 16,
    backgroundColor: Colors.actionSurface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.button,
  },
  directCallBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  mapRouteBtn: {
    height: 50,
    borderRadius: 16,
    backgroundColor: '#0284C7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.button,
  },
  confirmDangerBtn: {
    height: 48,
    borderRadius: 14,
    backgroundColor: Colors.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    ...Shadows.button,
  },
  primaryCtaText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryOutlineBtn: {
    height: 46,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  secondaryOutlineBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.actionSurface,
  },
  subActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  mapOutlineBtn: {
    flex: 1.25,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    gap: 6,
  },
  mapOutlineBtnFull: {
    height: 46,
    borderRadius: 14,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  mapOutlineBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0369A1',
    flexShrink: 1,
  },
  falseAlarmBtn: {
    flex: 0.85,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.dangerSurface,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    height: 46,
    paddingHorizontal: 10,
    gap: 6,
  },
  falseAlarmBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.danger,
  },
  resolveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#166534',
    borderRadius: 14,
    height: 48,
    gap: 6,
    ...Shadows.button,
  },
  resolveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  terminalStatusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  terminalStatusText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  resolvedNoticeBox: {
    backgroundColor: '#ECFDF5',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  resolvedNoticeTitle: {
    fontSize: 12.5,
    color: '#065F46',
    fontWeight: '700',
  },
  resolvedNoticeNote: {
    fontSize: 12,
    color: '#047857',
    marginTop: 4,
  },
  permissionHint: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '600',
    lineHeight: 17,
  },
  helperCallout: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  helperCalloutText: {
    flex: 1,
    fontSize: 12,
    color: '#1E3A8A',
    fontWeight: '600',
    lineHeight: 18,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
    letterSpacing: 0.6,
    marginBottom: Spacing.xs + 4,
  },
  detailsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.card,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    gap: 12,
  },
  detailIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  detailTextBox: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  detailLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.5,
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
    lineHeight: 19,
  },
  detailDivider: {
    height: 1,
    backgroundColor: Colors.border,
  },
});
