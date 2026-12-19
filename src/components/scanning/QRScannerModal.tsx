import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StaffQrMatrix } from './StaffQrMatrix';
import WebView from 'react-native-webview';
import { useCameraPermissions } from 'expo-camera';
import { QrCamera } from './QrCamera';
import {
  CameraOff,
  ScanLine,
  Check,
  QrCode,
  RefreshCw,
  AlertCircle,
  Clock,
  X,
  ArrowRight,
} from 'lucide-react-native';
import { BorderRadius, Colors, Spacing, Typography } from '../../constants/theme';
import { deliveryApi, type AuthVerificationPurpose, type StaffPhoneQrResponse } from '../../api/modules/delivery.api';
import { userMessage } from '../../api/userMessage';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { QR_JOB_POLL_MS, QR_WAITING_POLL_MS } from '../../api/pollingPolicy';
import type { JobResponse } from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { isAuthStepCompleted, qrStepFeedback, qrRejectionMessage } from '../../screens/main/deliveryHandoff';
import { hasSosHandover } from '../../screens/main/deliverySosHandover';
import { playNativeSuccessChime, preloadNativeSuccessChime } from './nativeSuccessChime';
import { playWebScanSignal, QR_SUCCESS_AUDIO_HTML } from './qrSuccessSound';

interface QRScannerModalProps {
  jobId: string;
  purpose: AuthVerificationPurpose;
  stepId?: string;
  assignedAccountId?: string;
  itemName?: string;
  handoffLocation?: string;
  robotName?: string;
  jobSnapshot?: JobResponse | null;
  onClose: () => void;
  onQrVerified?: () => void;
  onVerify?: (raw: string) => Promise<void>;
  onRequestDecline?: () => void;
  initialTab?: 'show_qr' | 'scan_camera';
}

type ModalTab = 'show_qr' | 'scan_camera';
type ScanCameraState = 'scanning' | 'verifying' | 'verified' | 'error';

const QR_VERIFIED_REDIRECT_DELAY_MS = 1200;

export const QRScannerModal = ({
  jobId,
  purpose,
  stepId,
  assignedAccountId,
  itemName,
  handoffLocation,
  robotName,
  jobSnapshot,
  onClose,
  onQrVerified,
  onVerify,
  onRequestDecline,
  initialTab = 'show_qr',
}: QRScannerModalProps) => {
  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);
  const [closingForDecline, setClosingForDecline] = useState(false);
  const { width, height } = useWindowDimensions();
  const displaySize = Math.max(1, Math.min(360, width - 2 * Spacing.lg, Math.round(height * 0.43)));
  const handoffCaption = [itemName, handoffLocation].filter(Boolean).join(' · ');

  // ===== TAB 1: HIỆN MÃ QR TRÊN ĐIỆN THOẠI ĐỂ ROBOT QUÉT =====
  const [qrLoading, setQrLoading] = useState(false);
  const [qrData, setQrData] = useState<StaffPhoneQrResponse | null>(null);
  const [qrError, setQrError] = useState('');
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [isWaitingForRobot, setIsWaitingForRobot] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);

  // ===== TAB 2: QUÉT MÃ TỪ ROBOT (DỰ PHÒNG) =====
  // On web request video once, directly from the scanner. Camera permission queries
  // are unavailable in some browsers, and a second request can interrupt iOS capture.
  const [permission, requestPermission] = useCameraPermissions({ get: Platform.OS !== 'web' });
  const [scanState, setScanState] = useState<ScanCameraState>('scanning');
  const [cameraError, setCameraError] = useState('');
  const [isQrVerified, setIsQrVerified] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const verifiedTriggeredRef = useRef(false);
  const vibratedRef = useRef(false);
  const chimeStartedRef = useRef(false);
  const audioPlayedRef = useRef(false);
  const nativeChimeFailedRef = useRef(false);
  const audioWebViewLoadedRef = useRef(false);
  const redirectCompletedRef = useRef(false);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioWebViewRef = useRef<any>(null);
  const tickScaleAnim = useRef(new Animated.Value(0.45)).current;

  const isPickupPhase = purpose === 'DELIVERY_SENDER';
  const phaseLabel = isPickupPhase ? 'Điểm A · Người gửi' : 'Điểm B · Người nhận';

  const clearRedirectTimer = useCallback(() => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
  }, []);

  const handleVerifiedRedirect = useCallback(() => {
    clearRedirectTimer();
    if (redirectCompletedRef.current) return;
    redirectCompletedRef.current = true;
    if (onQrVerified) {
      onQrVerified();
    } else {
      onClose();
    }
  }, [clearRedirectTimer, onQrVerified, onClose]);

  const injectWebViewChime = useCallback(() => {
    if (audioPlayedRef.current) return;
    if (audioWebViewLoadedRef.current && audioWebViewRef.current) {
      audioPlayedRef.current = true;
      try {
        audioWebViewRef.current.injectJavaScript(
          'window.playQrSuccessChime && window.playQrSuccessChime(); true;'
        );
      } catch {
        // Bỏ qua lỗi inject WebView
      }
    }
  }, []);

  const playChimeOnce = useCallback(() => {
    if (Platform.OS === 'web') {
      if (chimeStartedRef.current) return;
      chimeStartedRef.current = true;
      audioPlayedRef.current = playWebScanSignal('scan');
      return;
    }

    if (!vibratedRef.current) {
      vibratedRef.current = true;
      try {
        Vibration.vibrate([0, 70, 60, 110]);
      } catch {
        // Bỏ qua nếu thiết bị không hỗ trợ rung
      }
    }

    if (chimeStartedRef.current) return;
    chimeStartedRef.current = true;

    void playNativeSuccessChime().then((played) => {
      if (played) {
        audioPlayedRef.current = true;
        return;
      }
      nativeChimeFailedRef.current = true;
      injectWebViewChime();
    });
  }, [injectWebViewChime]);

  useEffect(() => {
    preloadNativeSuccessChime();
  }, []);

  const triggerVerificationSuccess = useCallback(() => {
    if (!mounted.current || verifiedTriggeredRef.current) return;
    verifiedTriggeredRef.current = true;
    locked.current = true;
    setScanState('verified');
    setIsQrVerified(true);
    playChimeOnce();

    tickScaleAnim.setValue(0.45);
    Animated.spring(tickScaleAnim, {
      toValue: 1,
      tension: 75,
      friction: 6,
      useNativeDriver: true,
    }).start();

    clearRedirectTimer();
    redirectTimerRef.current = setTimeout(() => {
      if (mounted.current) {
        handleVerifiedRedirect();
      }
    }, QR_VERIFIED_REDIRECT_DELAY_MS);
  }, [playChimeOnce, tickScaleAnim, clearRedirectTimer, handleVerifiedRedirect]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearRedirectTimer();
    };
  }, [clearRedirectTimer]);

  // Tải mã QR từ server (POST /api/v1/jobs/{jobId}/staff-phone-qr)
  const fetchStaffPhoneQr = useCallback(async (isSilentPoll = false) => {
    if (!jobId) {
      setQrError('Chưa có mã nhiệm vụ (Job ID) hợp lệ.');
      return;
    }

    // Kiểm tra tài khoản phân công nếu có
    const currentUser = useAuthStore.getState().user;
    if (
      assignedAccountId &&
      currentUser?.accountId &&
      currentUser.accountId.toLowerCase() !== assignedAccountId.toLowerCase()
    ) {
      setQrError(
        `Tài khoản (${currentUser.username || currentUser.fullName || 'hiện tại'}) không phải là người được phân công cho chặng ${
          purpose === 'DELIVERY_SENDER' ? 'lấy hàng (Điểm A)' : 'giao hàng (Điểm B)'
        }.`
      );
      setIsWaitingForRobot(false);
      setQrData(null);
      return;
    }

    if (!isSilentPoll) {
      setQrLoading(true);
      setQrError('');
    }
    try {
      const res = await deliveryApi.issueStaffPhoneQr(jobId);
      if (!mounted.current) return;
      if (!res?.rows || !Array.isArray(res.rows) || res.rows.length === 0) {
        throw new Error('Máy chủ chưa thể tạo ma trận mã QR cho nhiệm vụ này.');
      }

      // Xác thực khớp stepId và purpose từ BE
      if (stepId && res.authJobStepId && res.authJobStepId !== stepId) {
        throw new Error(
          'Bước xác thực của robot đã thay đổi hoặc không khớp với bước hiện tại. Vui lòng làm mới nhiệm vụ.'
        );
      }
      if (res.purpose && res.purpose !== purpose) {
        throw new Error(
          'Chặng giao nhận đã thay đổi. Hãy làm mới nhiệm vụ.'
        );
      }

      setQrData(res);
      setQrError('');
      setIsWaitingForRobot(false);
      const expiresAtMs = Date.parse(res.expiresAt);
      setSecondsRemaining(Number.isFinite(expiresAtMs) ? Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000)) : null);
    } catch (err: any) {
      if (!mounted.current) return;
      const rawMsg = String(err?.message || '');
      const status = err?.status;
      const feedback = qrRejectionMessage(rawMsg) || qrRejectionMessage(err?.code);
      if (feedback) {
        setQrData(null);
        setIsWaitingForRobot(false);
        setQrError(feedback);
        return;
      }

      if (status === 403 || rawMsg.includes('403') || rawMsg.toLowerCase().includes('unauthorized') || rawMsg.toLowerCase().includes('not assigned')) {
        setIsWaitingForRobot(false);
        setQrError('Tài khoản của bạn không có quyền xem mã QR cho chặng này (chỉ nhân viên được chỉ định mới có quyền).');
        setQrData(null);
        return;
      }

      const isAuthStepError = rawMsg.includes('requires an active schema 3 delivery AUTHENTICATE step') ||
        rawMsg.includes('requires the selected, unexpired AUTHENTICATE step');

      if (isAuthStepError) {
        setIsWaitingForRobot(true);
        setQrError(
          `Robot chưa tới bước quét mã xác thực.\n\n` +
          `Theo quy trình chuẩn, Robot phải hoàn thành việc di chuyển đến vị trí (${phaseLabel}) trước khi hệ thống cấp mã QR mở khóa Servo.\n\n` +
          `Vui lòng chờ Robot di chuyển tới nơi. Hệ thống sẽ tự động cập nhật khi Robot sẵn sàng.`
        );
        setQrData(null);
      } else {
        setIsWaitingForRobot(false);
        setQrError(userMessage(err, 'Chưa tạo được mã QR. Hãy kiểm tra robot đã tới bước xác thực.'));
        setQrData(null);
      }
    } finally {
      if (mounted.current && !isSilentPoll) setQrLoading(false);
    }
  }, [jobId, stepId, purpose, assignedAccountId, phaseLabel]);

  useEffect(() => {
    if (activeTab === 'show_qr') {
      void fetchStaffPhoneQr();
    }
  }, [activeTab, fetchStaffPhoneQr, stepId, assignedAccountId]);

  // Tự động kiểm tra lại khi Robot đang trên đường di chuyển (poll mỗi 4s)
  useEffect(() => {
    if (!isWaitingForRobot || activeTab !== 'show_qr' || qrData) return;
    const pollTimer = setInterval(() => {
      void fetchStaffPhoneQr(true);
    }, QR_WAITING_POLL_MS);
    return () => clearInterval(pollTimer);
  }, [isWaitingForRobot, activeTab, qrData, fetchStaffPhoneQr]);

  // Bộ đếm ngược thời gian hết hạn của mã QR
  useEffect(() => {
    if (!qrData) return;
    const expiresAt = Date.parse(qrData.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecondsRemaining(seconds);
      if (seconds === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [qrData]);

  // Nếu parent jobSnapshot đã nhận ra bước AUTH_SENDER / AUTH_RECEIVER hoàn tất -> kích hoạt tick xanh + tiếng tin ngay
  useEffect(() => {
    if (!isQrVerified && stepId && isAuthStepCompleted(jobSnapshot, stepId, purpose)) {
      triggerVerificationSuccess();
    }
  }, [jobSnapshot, stepId, purpose, isQrVerified, triggerVerificationSuccess]);

  // Chỉ theo dõi nhanh Job (1.5s/lần) khi đang hiện QR cho Robot quét (MissionScreen đã tạm dừng poll bên dưới)
  useEffect(() => {
    if (isQrVerified || !jobId || !stepId) return;
    if (purpose !== 'DELIVERY_RECEIVER' && (activeTab !== 'show_qr' || !qrData)) return;
    let cancelled = false;
    let pending = false;
    const pollJobProgress = async () => {
      if (pending) return;
      pending = true;
      try {
        const latestJob = await dispatchApi.getJobDetail(jobId);
        if (cancelled || !mounted.current) return;
        if (purpose === 'DELIVERY_RECEIVER' && hasSosHandover(latestJob)) {
          setScanFeedback(null);
          onCloseRef.current();
          return;
        }
        if (isAuthStepCompleted(latestJob, stepId, purpose)) {
          setScanFeedback(null);
          triggerVerificationSuccess();
        } else {
          setScanFeedback(qrStepFeedback(latestJob.steps?.find(s => s.jobStepId === stepId && s.jobStepId === latestJob.selectedJobStepId)));
        }
      } catch {
        // Giữ nguyên màn hình chờ nếu rớt mạng tạm thời
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(() => {
      void pollJobProgress();
    }, QR_JOB_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [jobId, stepId, purpose, activeTab, qrData, isQrVerified, triggerVerificationSuccess]);

  const visibleError = activeTab === 'scan_camera'
    ? (scanState === 'error' ? cameraError : '')
    : qrLoading || isWaitingForRobot ? '' : qrError || scanFeedback || (secondsRemaining === 0 ? 'expired' : '');
  useEffect(() => {
    if (Platform.OS === 'web' && visibleError && !isQrVerified) playWebScanSignal('error');
  }, [visibleError, isQrVerified]);

  function handleCameraError(message: string) {
    if (!mounted.current || locked.current || verifiedTriggeredRef.current) return;
    setCameraError(message);
    setScanState('error');
  }

  const handleCameraScan = async (data: string) => {
    if (!mounted.current || locked.current || verifiedTriggeredRef.current) return;
    if (!onVerify) return handleCameraError('Chọn “Hiện mã QR” để robot quét mã trên điện thoại.');
    locked.current = true;
    setScanState('verifying');
    try {
      await onVerify(data);
      if (mounted.current) {
        triggerVerificationSuccess();
      }
    } catch (err: any) {
      if (!mounted.current || verifiedTriggeredRef.current) return;
      setCameraError(qrRejectionMessage(err?.message) || qrRejectionMessage(err?.code) || userMessage(err, 'Không thể xác thực mã QR giao nhận.'));
      setScanState('error');
    }
  };

  const qrMatrixSize = qrData?.rows?.length || 0;

  const successTitle = isPickupPhase
    ? 'Quét QR nhận hàng thành công!'
    : 'Quét QR giao hàng thành công!';
  const successDesc = isPickupPhase
    ? 'Đặt vật phẩm vào ngăn hàng, sau đó xác nhận trên màn hình giao nhận.'
    : 'Lấy vật phẩm ra khỏi ngăn hàng, sau đó xác nhận trên màn hình giao nhận.';

  return (
    <Modal
      visible={!closingForDecline}
      animationType="slide"
      onDismiss={() => {
        // iOS must finish dismissing this native modal before presenting the next one.
        if (!closingForDecline || !mounted.current) return;
        if (isQrVerified) handleVerifiedRedirect();
        else if (onRequestDecline) onRequestDecline();
        else onClose();
      }}
      onRequestClose={isQrVerified ? handleVerifiedRedirect : onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'right', 'bottom', 'left']}>
        {/* WebView ẩn dự phòng phát tiếng "ting" nếu thiết bị chưa dùng được native audio */}
        {Platform.OS !== 'web' && (
          <View pointerEvents="none" style={styles.hiddenAudioBox}>
            <WebView
              ref={audioWebViewRef}
              source={{
                html: QR_SUCCESS_AUDIO_HTML,
                baseUrl: 'https://mediassistrover.duckdns.org',
              }}
              style={styles.hiddenAudioWebview}
              originWhitelist={['*']}
              javaScriptEnabled
              mediaPlaybackRequiresUserAction={false}
              allowsInlineMediaPlayback
              ignoreSilentHardwareSwitch
              onLoadEnd={() => {
                audioWebViewLoadedRef.current = true;
                if (
                  verifiedTriggeredRef.current &&
                  nativeChimeFailedRef.current &&
                  !audioPlayedRef.current
                ) {
                  injectWebViewChime();
                }
              }}
            />
          </View>
        )}

        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{isPickupPhase ? 'Xác thực người gửi' : 'Xác thực người nhận'}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Đóng xác thực"
            onPress={isQrVerified ? handleVerifiedRedirect : onClose}
            style={styles.closeButton}
            activeOpacity={0.7}
          >
            <X size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
        </View>

        {isQrVerified ? (
          <ScrollView contentContainerStyle={styles.verifiedScreenWrapper}>
            <View style={styles.verifiedCard}>
              <Animated.View
                style={[
                  styles.verifiedHalo,
                  { transform: [{ scale: tickScaleAnim }] },
                ]}
              >
                <View style={styles.verifiedCircle}>
                  <Check size={52} color="#FFFFFF" strokeWidth={3.5} />
                </View>
              </Animated.View>

              <View style={styles.verifiedPhasePill}>
                <Text style={styles.verifiedPhasePillText}>
                  {phaseLabel}
                </Text>
              </View>

              <Text accessibilityRole="alert" style={styles.verifiedTitle}>{successTitle}</Text>
              <Text style={styles.verifiedSubtitle}>{successDesc}</Text>

              <View style={styles.redirectProgressPill}>
                <ActivityIndicator size="small" color="#15803D" />
                <Text style={styles.redirectProgressText}>
                  Đang mở chi tiết giao nhận…
                </Text>
              </View>

              <TouchableOpacity
                style={styles.verifiedContinueButton}
                accessibilityRole="button"
                onPress={handleVerifiedRedirect}
                activeOpacity={0.85}
              >
                <Text style={styles.verifiedContinueButtonText}>
                  Tiếp tục giao nhận
                </Text>
                <ArrowRight size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </ScrollView>
        ) : (
          <>
            {/* Thanh chuyển Tab */}
            <View style={styles.tabBar}>
              <TouchableOpacity
                style={[styles.tabButton, activeTab === 'show_qr' && styles.tabButtonActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === 'show_qr' }}
                disabled={scanState === 'verifying'}
                onPress={() => setActiveTab('show_qr')}
                activeOpacity={0.8}
              >
                <QrCode size={18} color={activeTab === 'show_qr' ? Colors.textInverse : Colors.textSecondary} />
                <Text style={[styles.tabButtonText, activeTab === 'show_qr' && styles.tabButtonTextActive]}>
                  Hiện mã QR
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabButton, activeTab === 'scan_camera' && styles.tabButtonActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === 'scan_camera' }}
                onPress={() => setActiveTab('scan_camera')}
                activeOpacity={0.8}
              >
                <ScanLine size={18} color={activeTab === 'scan_camera' ? Colors.textInverse : Colors.textSecondary} />
                <Text style={[styles.tabButtonText, activeTab === 'scan_camera' && styles.tabButtonTextActive]}>
                  Quét mã robot
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={[styles.scrollContent, height < 660 && styles.compactScroll]} showsVerticalScrollIndicator={false}>
              {/* ==================================================== */}
              {/* TAB 1: HIỆN MÃ QR TRÊN ĐIỆN THOẠI ĐỂ ROBOT QUÉT (CHÍNH) */}
              {/* ==================================================== */}
              {activeTab === 'show_qr' && (
                <View style={styles.qrDisplayCard}>
                  <Text accessibilityRole="header" style={styles.instructionTitle}>Mã QR của bạn</Text>

                  {qrLoading ? (
                    <View style={styles.qrLoadingBox}>
                      <ActivityIndicator size="large" color={Colors.primary} />
                      <Text style={styles.hint}>Đang nạp mã QR xác thực từ máy chủ…</Text>
                    </View>
                  ) : qrError ? (
                    <View style={[styles.errorBox, isWaitingForRobot && styles.waitingBox]}>
                      {isWaitingForRobot ? (
                        <Clock size={36} color="#D97706" />
                      ) : (
                        <AlertCircle size={32} color="#DC2626" />
                      )}
                      <Text style={[styles.errorTitle, isWaitingForRobot && styles.waitingTitle]}>
                        {isWaitingForRobot ? 'Robot chưa tới vị trí quét mã' : 'Chưa thể tạo mã QR'}
                      </Text>
                      <Text accessibilityRole="alert" style={styles.errorText}>{qrError}</Text>

                      {isWaitingForRobot && (
                        <View style={styles.autoPollingBadge}>
                          <ActivityIndicator size="small" color="#D97706" />
                          <Text style={styles.autoPollingText}>Đang tự động kiểm tra khi Robot đến...</Text>
                        </View>
                      )}

                      <TouchableOpacity
                        style={[styles.retryButton, isWaitingForRobot && styles.waitingRetryButton]}
                        onPress={() => fetchStaffPhoneQr(false)}
                      >
                        <RefreshCw size={16} color="#fff" />
                        <Text style={styles.retryButtonText}>
                          {isWaitingForRobot ? 'Kiểm tra máy chủ ngay' : 'Thử lại'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ) : qrData && qrMatrixSize > 0 ? (
                    <View style={styles.qrVisualContainer}>
                      {!!scanFeedback && <Text accessibilityRole="alert" style={styles.error}>{scanFeedback}</Text>}
                      {secondsRemaining !== 0 ? (
                        <>
                          <View accessible accessibilityLabel="Mã QR xác thực giao nhận" style={styles.svgQrWrapper}>
                            <StaffQrMatrix rows={qrData.rows} size={displaySize} />
                          </View>
                          <Text style={styles.scanInstruction}>
                            {robotName ? `Đưa mã trước camera của ${robotName}.` : 'Đưa mã trước camera robot.'}
                          </Text>
                        </>
                      ) : (
                        <View accessibilityRole="alert" style={styles.expiredBox}>
                          <Clock size={28} color={Colors.warning} />
                          <Text style={styles.scanInstruction}>Mã QR đã hết hạn</Text>
                        </View>
                      )}
                      {!!handoffCaption && <Text style={styles.handoffCaption}>{handoffCaption}</Text>}
                      <View style={styles.qrTools}>
                        {secondsRemaining !== null && secondsRemaining > 0 && (
                          <Text style={styles.timerText}>Còn {Math.floor(secondsRemaining / 60)}:{String(secondsRemaining % 60).padStart(2, '0')}</Text>
                        )}
                        <TouchableOpacity accessibilityRole="button" style={styles.refreshButton} onPress={() => fetchStaffPhoneQr(false)} activeOpacity={0.8}>
                          <RefreshCw size={15} color={Colors.primary} />
                          <Text style={styles.refreshButtonText}>Làm mới mã QR</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </View>
              )}

              {/* ==================================================== */}
              {/* TAB 2: QUÉT MÃ TỪ ROBOT (CAMERA SCANNER DỰ PHÒNG) */}
              {/* ==================================================== */}
              {activeTab === 'scan_camera' && (
                <View style={[styles.cameraCard, Platform.OS === 'web' && styles.webCameraCard]}>
                  {scanState === 'scanning' && (Platform.OS === 'web' || permission?.granted) ? (
                    <>
                      <View style={[styles.cameraBox, Platform.OS === 'web' && styles.webCameraBox]}>
                        <QrCamera onScan={handleCameraScan} onError={handleCameraError} />
                        <View pointerEvents="none" style={styles.frame}>
                          {Platform.OS !== 'web' && <ScanLine size={36} color="#FFFFFF" />}
                        </View>
                      </View>
                      <Text style={styles.hint}>Đưa camera điện thoại hướng vào mã QR hiển thị trên màn hình Robot.</Text>
                    </>
                  ) : (
                    <View style={styles.message}>
                      {scanState === 'scanning' && (
                        <>
                          <CameraOff size={36} color={Colors.textSecondary} />
                          <Text style={styles.hint}>Cần quyền camera để quét mã QR trên màn hình robot.</Text>
                          {permission?.canAskAgain !== false ? (
                            <TouchableOpacity style={styles.button} onPress={() => {
                              void requestPermission().catch(() => handleCameraError('Chưa xin được quyền camera. Hãy thử lại.'));
                            }}>
                              <Text style={styles.buttonText}>Cấp quyền camera</Text>
                            </TouchableOpacity>
                          ) : (
                            <Text style={styles.hint}>Mở cài đặt của ứng dụng để cấp quyền camera.</Text>
                          )}
                        </>
                      )}
                      {scanState === 'verifying' && (
                        <>
                          <ActivityIndicator size="large" color={Colors.primary} />
                          <Text style={styles.hint}>Đang xác thực mã QR với máy chủ…</Text>
                        </>
                      )}
                      {scanState === 'error' && (
                        <>
                          <AlertCircle size={36} color="#DC2626" />
                          <Text accessibilityRole="alert" style={styles.error}>{cameraError}</Text>
                          <TouchableOpacity
                            accessibilityRole="button"
                            style={styles.button}
                            onPress={() => {
                              locked.current = false;
                              setScanState('scanning');
                            }}
                          >
                            <Text style={styles.buttonText}>Quét lại</Text>
                          </TouchableOpacity>
                        </>
                      )}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>

            {/* Nút Quay Lại Cố Định Ở Đáy Modal */}
            <View style={styles.footer}>
              {purpose === 'DELIVERY_RECEIVER' && onRequestDecline && !isQrVerified && (
                <TouchableOpacity
                  style={styles.footerDeclineButton}
                  accessibilityRole="button"
                  onPress={() => {
                    if (Platform.OS === 'ios') setClosingForDecline(true);
                    else onRequestDecline();
                  }}
                  activeOpacity={0.82}
                >
                  <Text style={styles.footerDeclineButtonText}>Từ chối nhận hàng · Chuyển về SOS</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.footerBackButton}
                accessibilityRole="button"
                onPress={onClose}
                activeOpacity={0.8}
              >
                <Text style={styles.footerBackButtonText}>Về chi tiết giao nhận</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface, paddingHorizontal: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 64, gap: 12 },
  title: { flex: 1, ...Typography.h2, fontSize: 22, color: Colors.textPrimary },
  closeButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingVertical: 20 },
  compactScroll: { paddingVertical: 6 },
  tabBar: {
    width: '100%', maxWidth: 450, alignSelf: 'center', flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted, borderRadius: 14, padding: 4, gap: 4,
  },
  tabButton: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingHorizontal: 4, paddingVertical: 8, borderRadius: 10,
  },
  tabButtonActive: { backgroundColor: Colors.primary },
  tabButtonText: { fontSize: 14, fontWeight: '600', color: Colors.textSecondary, flexShrink: 1 },
  tabButtonTextActive: { color: Colors.textInverse, fontWeight: '700' },
  qrDisplayCard: { alignItems: 'center', gap: 18, width: '100%', maxWidth: 500, alignSelf: 'center' },
  instructionTitle: { ...Typography.h2, fontSize: 26, color: Colors.textPrimary, textAlign: 'center' },
  qrVisualContainer: { alignItems: 'center', width: '100%' },
  svgQrWrapper: { backgroundColor: '#FFFFFF' },
  scanInstruction: { ...Typography.body, fontSize: 17, fontWeight: '600', textAlign: 'center', color: Colors.textPrimary, marginTop: 12 },
  handoffCaption: { ...Typography.body, color: Colors.textSecondary, textAlign: 'center', marginTop: 6 },
  expiredBox: { alignItems: 'center', padding: 24, borderRadius: 16, backgroundColor: Colors.warningSurface },
  qrTools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 16, marginTop: 10 },
  timerText: { fontSize: 13, color: Colors.textSecondary, fontVariant: ['tabular-nums'] },
  refreshButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 4 },
  refreshButtonText: { fontSize: 13, fontWeight: '600', color: Colors.primary },
  qrLoadingBox: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 12,
  },
  errorBox: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  waitingBox: {
    backgroundColor: '#FFFBEB',
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingVertical: 24,
    marginVertical: 8,
  },
  waitingTitle: {
    color: '#D97706',
  },
  autoPollingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    marginTop: 4,
  },
  autoPollingText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
  },
  waitingRetryButton: {
    backgroundColor: '#D97706',
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#DC2626',
  },
  errorText: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.actionSurface,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    marginTop: 8,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },

  // Camera Tab
  cameraCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  webCameraCard: { alignSelf: 'center', width: '100%', maxWidth: 400 },
  cameraBox: {
    height: 320,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  webCameraBox: { height: 'auto', aspectRatio: 1, width: '100%', backgroundColor: '#0F172A' },
  frame: {
    position: 'absolute',
    width: Platform.OS === 'web' ? '88%' : 215,
    height: Platform.OS === 'web' ? '88%' : 215,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: BorderRadius.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  message: { alignItems: 'center', gap: Spacing.md, padding: Spacing.lg },
  hint: { color: Colors.textSecondary, textAlign: 'center', paddingVertical: Spacing.sm },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.actionSurface,
  },
  buttonText: { color: '#FFFFFF', fontWeight: '700' },
  error: { color: '#B91C1C', textAlign: 'center' },

  footer: { paddingVertical: 12, gap: 8, backgroundColor: Colors.surface },
  footerDeclineButton: {
    width: '100%', maxWidth: 450, alignSelf: 'center', minHeight: 46, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', borderRadius: BorderRadius.md, paddingVertical: 11, paddingHorizontal: 12,
  },
  footerDeclineButtonText: { color: '#B91C1C', fontWeight: '700', fontSize: 14, textAlign: 'center' },
  footerBackButton: {
    width: '100%', maxWidth: 450, alignSelf: 'center', minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.inputBorder, borderRadius: BorderRadius.md, paddingVertical: 12,
  },
  footerBackButtonText: { color: Colors.primaryDark, fontWeight: '700', fontSize: 15 },
  hiddenAudioBox: {
    position: 'absolute',
    width: 2,
    height: 2,
    opacity: 0.01,
    top: 0,
    left: 0,
  },
  hiddenAudioWebview: {
    width: 2,
    height: 2,
    backgroundColor: 'transparent',
  },
  verifiedScreenWrapper: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  verifiedCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    shadowColor: '#16A34A',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 5,
    gap: 14,
  },
  verifiedHalo: {
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifiedCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifiedPhasePill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  verifiedPhasePillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#047857',
    letterSpacing: 0.5,
  },
  verifiedTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#15803D',
    textAlign: 'center',
  },
  verifiedSubtitle: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  redirectProgressPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  redirectProgressText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#166534',
  },
  verifiedContinueButton: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#16A34A',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: BorderRadius.md,
    marginTop: 4,
  },
  verifiedContinueButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },

});
