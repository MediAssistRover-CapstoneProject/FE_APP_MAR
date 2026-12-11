import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Image,
  Platform,
} from 'react-native';
import { Colors } from '../../constants/theme';
import { SwipeableOverlaySheet } from './SwipeableOverlaySheet';
import {
  LogOut,
  ArrowLeft,
  User,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  ScanFace,
  Clock,
  RefreshCw,
  Lock,
  Camera,
  Image as ImageIcon,
  Upload,
  CheckCircle2,
  AlertCircle,
  FlipHorizontal,
  X,
} from 'lucide-react-native';
import { Camera as ExpoCamera, CameraView } from 'expo-camera';
import { File as ExpoFile, FileMode } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useNavigation } from '@react-navigation/native';
import { apiClient } from '../../api/client';
import { staffApi } from '../../api/modules/staff.api';
import {
  computeAspectPreservingDimensions,
  executeStaffAvatarUpload,
  FACE_AVATAR_MAX_BYTES,
  formatFileSizeVi,
  formatOwnFaceEnrollmentStatus,
  SUPPORTED_AVATAR_MIME_TYPES,
  validateSelectedAvatarAsset,
  type SelectedAvatarCandidate,
} from './staffAvatarUpload';

interface StaffHeaderProps {
  /** Tên nhân viên tùy chọn (mặc định lấy từ authStore hoặc staffApi) */
  staffName?: string;
  /** Callback khi bấm đăng xuất */
  onLogout?: () => void;
  /** Nút quay lại (nếu có) */
  onBack?: () => void;
  title?: string;
  subtitle?: string;
  compactTitle?: boolean;
  rightAction?: React.ReactNode;
}

const WEB_AVATAR_MAX_DIM = 1280;

async function readNativeFileHeaderBytes(
  uri: string,
  existingFile?: ExpoFile | null
): Promise<{ size?: number; headerBytes?: Uint8Array }> {
  try {
    const file = existingFile ?? new ExpoFile(uri);
    const size = typeof file.size === 'number' && file.size > 0 ? file.size : undefined;
    let handle: ReturnType<ExpoFile['open']> | null = null;
    try {
      handle = file.open(FileMode.ReadOnly);
      const headerBytes = await handle.readBytes(16);
      return { size, headerBytes };
    } finally {
      try {
        handle?.close();
      } catch {
        // Bỏ qua lỗi đóng file handle
      }
    }
  } catch {
    return {};
  }
}

async function readNativeFileBytes(
  uri: string,
  existingFile?: ExpoFile | null
): Promise<Uint8Array> {
  const file = existingFile ?? new ExpoFile(uri);
  if (typeof file.bytes === 'function') {
    const raw = await file.bytes();
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  }
  const handle = file.open(FileMode.ReadOnly);
  try {
    const targetSize =
      typeof file.size === 'number' && file.size > 0
        ? Math.min(file.size, FACE_AVATAR_MAX_BYTES + 64)
        : FACE_AVATAR_MAX_BYTES + 1;
    const raw = await handle.readBytes(targetSize);
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  } finally {
    try {
      handle.close();
    } catch {
      // Bỏ qua lỗi đóng file handle
    }
  }
}

async function readWebHeaderBytes(blob: Blob): Promise<Uint8Array | undefined> {
  try {
    const buf = await blob.slice(0, 16).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return undefined;
  }
}

async function shrinkWebImageIfNeeded(
  file: globalThis.File
): Promise<{ webFile: globalThis.File; width?: number; height?: number; headerBytes?: Uint8Array }> {
  const initialHeader = await readWebHeaderBytes(file);
  if (
    file.size <= FACE_AVATAR_MAX_BYTES &&
    SUPPORTED_AVATAR_MIME_TYPES.includes(file.type as any)
  ) {
    return { webFile: file, headerBytes: initialHeader };
  }
  const doc = (globalThis as any)?.document;
  const WinImage = (globalThis as any)?.Image;
  const UrlApi = (globalThis as any)?.URL;
  if (!doc || typeof WinImage !== 'function' || !UrlApi) {
    return { webFile: file, headerBytes: initialHeader };
  }

  const objectUrl = UrlApi.createObjectURL(file);
  try {
    const img = await new Promise<any>((resolve, reject) => {
      const el = new WinImage();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được ảnh đã chọn.'));
      el.src = objectUrl;
    });

    const natW = Number(img.naturalWidth || img.width || 0);
    const natH = Number(img.naturalHeight || img.height || 0);
    if (!natW || !natH) {
      return { webFile: file, headerBytes: initialHeader };
    }

    const scaled = computeAspectPreservingDimensions(natW, natH, WEB_AVATAR_MAX_DIM);
    const canvas = doc.createElement('canvas');
    canvas.width = scaled.width;
    canvas.height = scaled.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { webFile: file, width: natW, height: natH, headerBytes: initialHeader };
    }
    ctx.drawImage(img, 0, 0, scaled.width, scaled.height);

    const qualities = [0.9, 0.8, 0.68, 0.55];
    let bestBlob: Blob | null = null;
    for (const q of qualities) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((res: Blob | null) => resolve(res), 'image/jpeg', q)
      );
      if (blob) {
        bestBlob = blob;
        if (blob.size <= FACE_AVATAR_MAX_BYTES) break;
      }
    }

    if (!bestBlob) {
      return { webFile: file, width: natW, height: natH, headerBytes: initialHeader };
    }

    const stem = (file.name || 'staff-avatar').replace(/\.[^.]+$/, '') || 'staff-avatar';
    const converted = new (globalThis as any).File([bestBlob], `${stem}.jpg`, {
      type: 'image/jpeg',
    });
    const headerBytes = await readWebHeaderBytes(converted);
    return {
      webFile: converted,
      width: scaled.width,
      height: scaled.height,
      headerBytes,
    };
  } catch {
    return { webFile: file, headerBytes: initialHeader };
  } finally {
    UrlApi.revokeObjectURL(objectUrl);
  }
}

export const StaffHeader: React.FC<StaffHeaderProps> = ({
  staffName,
  onLogout,
  onBack,
  title = 'MediAssist Staff',
  subtitle,
  compactTitle = false,
  rightAction,
}) => {
  const navigation = useNavigation<any>();
  const { bottom } = useSafeAreaInsets();
  const { user, logout } = useAuthStore();
  const staffData = useStaffProfileStore((s) => s.staffMe);
  const shifts = useStaffProfileStore((s) => s.shifts);
  const faceStatus = useStaffProfileStore((s) => s.faceStatus);
  const ensureProfileLoaded = useStaffProfileStore((s) => s.ensureLoaded);
  const refreshFaceStatus = useStaffProfileStore((s) => s.refreshFaceStatus);
  const applyStaffMeUpdate = useStaffProfileStore((s) => s.applyStaffMeUpdate);
  const isLoadingProfile = useStaffProfileStore((s) => s.isLoading);

  const [showAccountDetails, setShowAccountDetails] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [avatarImageFailed, setAvatarImageFailed] = useState(false);
  const [showAvatarChooser, setShowAvatarChooser] = useState(false);
  const [isCameraCaptureOpen, setIsCameraCaptureOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'front' | 'back'>('front');
  const [isCapturingPhoto, setIsCapturingPhoto] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<SelectedAvatarCandidate | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isRefreshingFaceStatus, setIsRefreshingFaceStatus] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<{
    kind: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const mountedRef = useRef(true);
  const cameraRef = useRef<CameraView | null>(null);
  const uploadInFlightRef = useRef(false);
  const scopeKey = `${apiClient.getBaseUrl()}::${user?.accountId || user?.username || ''}`;
  const currentScopeRef = useRef(scopeKey);
  currentScopeRef.current = scopeKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchStaffProfile = (force = false) => {
    void ensureProfileLoaded(force).catch(() => {});
  };

  useEffect(() => {
    fetchStaffProfile(false);
  }, [user?.accountId]);

  const clearPreviewCandidate = () => {
    setSelectedCandidate((prev) => {
      if (
        Platform.OS === 'web' &&
        prev?.uri?.startsWith('blob:') &&
        typeof (globalThis as any)?.URL?.revokeObjectURL === 'function'
      ) {
        try {
          (globalThis as any).URL.revokeObjectURL(prev.uri);
        } catch {
          // Bỏ qua lỗi thu hồi ObjectURL
        }
      }
      return null;
    });
  };

  // Reset trạng thái xem trước/tải ảnh nếu đổi tài khoản hoặc máy chủ
  useEffect(() => {
    clearPreviewCandidate();
    setShowAvatarChooser(false);
    setIsCameraCaptureOpen(false);
    setUploadFeedback(null);
    setAvatarImageFailed(false);
  }, [scopeKey]);

  const faceEnrollmentDisplay = useMemo(
    () =>
      formatOwnFaceEnrollmentStatus({
        accountId: staffData?.account?.accountId || user?.accountId,
        staffProfile: staffData?.staffProfile,
        faceStatus,
      }),
    [staffData?.account?.accountId, user?.accountId, staffData?.staffProfile, faceStatus]
  );

  const currentAvatarUrl = faceEnrollmentDisplay.avatarUrl;
  useEffect(() => {
    setAvatarImageFailed(false);
  }, [currentAvatarUrl]);

  const previewValidation = useMemo(
    () => (selectedCandidate ? validateSelectedAvatarAsset(selectedCandidate) : null),
    [selectedCandidate]
  );

  const handleRefreshProfileAndFaceStatus = async () => {
    setIsRefreshingFaceStatus(true);
    try {
      await ensureProfileLoaded(true);
      await refreshFaceStatus().catch(() => null);
    } finally {
      if (mountedRef.current) setIsRefreshingFaceStatus(false);
    }
  };

  const handlePickFromLibrary = async () => {
    const pickScope = currentScopeRef.current;
    setUploadFeedback(null);
    setIsCameraCaptureOpen(false);

    if (Platform.OS === 'web') {
      const doc = (globalThis as any)?.document;
      if (!doc) return;
      const input = doc.createElement('input');
      input.type = 'file';
      input.accept = 'image/jpeg,image/png,image/webp';
      input.onchange = async () => {
        const pickedFile = input.files?.[0] as globalThis.File | undefined;
        if (!pickedFile) return; // Người dùng bấm hủy chọn tệp
        const processed = await shrinkWebImageIfNeeded(pickedFile);
        if (!mountedRef.current || currentScopeRef.current !== pickScope) return;
        const url = (globalThis as any).URL.createObjectURL(processed.webFile);
        clearPreviewCandidate();
        setSelectedCandidate({
          uri: url,
          fileName: processed.webFile.name,
          mimeType: processed.webFile.type,
          fileSize: processed.webFile.size,
          width: processed.width,
          height: processed.height,
          headerBytes: processed.headerBytes,
          webFile: processed.webFile,
        });
        setShowAvatarChooser(true);
      };
      input.click();
      return;
    }

    try {
      const picked = await ExpoFile.pickFileAsync({
        multipleFiles: false,
        mimeTypes: [...SUPPORTED_AVATAR_MIME_TYPES],
      });
      if (!mountedRef.current || currentScopeRef.current !== pickScope) return;
      if (picked.canceled || !picked.result) {
        return; // Người dùng hủy chọn ảnh
      }
      const pickedFile = picked.result;
      const meta = await readNativeFileHeaderBytes(pickedFile.uri, pickedFile);
      if (!mountedRef.current || currentScopeRef.current !== pickScope) return;

      clearPreviewCandidate();
      setSelectedCandidate({
        uri: pickedFile.uri,
        fileName: pickedFile.name || 'staff-avatar.jpg',
        mimeType: pickedFile.type || undefined,
        fileSize: meta.size ?? (typeof pickedFile.size === 'number' ? pickedFile.size : undefined),
        headerBytes: meta.headerBytes,
        readBytes: () => readNativeFileBytes(pickedFile.uri, pickedFile),
      });
      setShowAvatarChooser(true);
    } catch (err: any) {
      if (!mountedRef.current) return;
      setUploadFeedback({
        kind: 'error',
        message: 'Không thể mở thư viện ảnh trên thiết bị.',
      });
    }
  };

  const handleOpenCameraCapture = async () => {
    setUploadFeedback(null);
    try {
      const perm = await ExpoCamera.requestCameraPermissionsAsync();
      if (!mountedRef.current) return;
      if (!perm?.granted) {
        setUploadFeedback({
          kind: 'error',
          message:
            'Chưa được cấp quyền Camera. Hãy bật quyền Camera trong Cài đặt thiết bị hoặc chọn ảnh từ thư viện.',
        });
        return;
      }
      setIsCameraCaptureOpen(true);
      setShowAvatarChooser(true);
    } catch (err: any) {
      if (!mountedRef.current) return;
      setUploadFeedback({
        kind: 'error',
        message: 'Không thể yêu cầu quyền camera.',
      });
    }
  };

  const handleTakePhoto = async () => {
    if (isCapturingPhoto || !cameraRef.current) return;
    const captureScope = currentScopeRef.current;
    setIsCapturingPhoto(true);
    setUploadFeedback(null);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.72,
        skipProcessing: false,
      });
      if (!mountedRef.current || currentScopeRef.current !== captureScope || !photo?.uri) return;

      let candidate: SelectedAvatarCandidate;
      if (Platform.OS === 'web' && photo.uri.startsWith('data:')) {
        const res = await fetch(photo.uri);
        const blob = await res.blob();
        const webFile = new (globalThis as any).File([blob], 'staff-camera.jpg', {
          type: blob.type || 'image/jpeg',
        });
        const processed = await shrinkWebImageIfNeeded(webFile);
        const objectUrl = (globalThis as any).URL.createObjectURL(processed.webFile);
        candidate = {
          uri: objectUrl,
          fileName: processed.webFile.name,
          mimeType: processed.webFile.type,
          fileSize: processed.webFile.size,
          width: processed.width ?? photo.width,
          height: processed.height ?? photo.height,
          headerBytes: processed.headerBytes,
          webFile: processed.webFile,
        };
      } else {
        const meta = await readNativeFileHeaderBytes(photo.uri);
        candidate = {
          uri: photo.uri,
          fileName: `staff-camera.${photo.format === 'png' ? 'png' : 'jpg'}`,
          mimeType: photo.format === 'png' ? 'image/png' : 'image/jpeg',
          fileSize: meta.size,
          width: photo.width,
          height: photo.height,
          headerBytes: meta.headerBytes,
          readBytes: () => readNativeFileBytes(photo.uri),
        };
      }

      if (!mountedRef.current || currentScopeRef.current !== captureScope) return;
      clearPreviewCandidate();
      setSelectedCandidate(candidate);
      setIsCameraCaptureOpen(false);
    } catch (err: any) {
      if (!mountedRef.current) return;
      setUploadFeedback({
        kind: 'error',
        message: 'Không chụp được ảnh. Vui lòng thử lại hoặc chọn ảnh từ thư viện.',
      });
    } finally {
      if (mountedRef.current) setIsCapturingPhoto(false);
    }
  };

  const handleUploadSelectedAvatar = async () => {
    if (!selectedCandidate || uploadInFlightRef.current) return;
    const submitScope = currentScopeRef.current;
    setIsUploadingAvatar(true);
    setUploadFeedback(null);

    try {
      const outcome = await executeStaffAvatarUpload({
        candidate: selectedCandidate,
        previousProfile: staffData?.staffProfile,
        inFlightLock: uploadInFlightRef,
        uploadAvatar: (formData) => staffApi.uploadMyAvatar(formData),
        refreshStaffMe: async () => {
          const loaded = await ensureProfileLoaded(true);
          return loaded.staffMe;
        },
        fetchFaceStatus: (accountId) => staffApi.getFaceStatus(accountId).catch(() => null),
        isCurrentScope: () => mountedRef.current && currentScopeRef.current === submitScope,
      });

      if (outcome.ignored || !mountedRef.current || currentScopeRef.current !== submitScope) {
        return;
      }

      if (outcome.ok && outcome.staffMe) {
        applyStaffMeUpdate(outcome.staffMe, outcome.faceStatus);
        clearPreviewCandidate();
        setShowAvatarChooser(false);
        setIsCameraCaptureOpen(false);
        setUploadFeedback({
          kind: 'success',
          message: outcome.message,
        });
      } else {
        if (outcome.refreshedProfile) {
          applyStaffMeUpdate(outcome.refreshedProfile);
        }
        setUploadFeedback({
          kind: 'error',
          message: outcome.message,
        });
      }
    } finally {
      if (mountedRef.current && currentScopeRef.current === submitScope) {
        setIsUploadingAvatar(false);
      }
    }
  };

  const displayName =
    staffName || staffData?.account?.fullName || user?.fullName || 'Nhân viên';
  const departmentName =
    staffData?.staffProfile?.departmentCode === 'KHO_DUOC'
      ? 'Kho Dược'
      : (staffData?.staffProfile?.departmentCode || 'Chưa cập nhật khoa');
  const jobTitle = staffData?.staffProfile?.jobTitle || 'Nhân viên';
  const activeShift = staffData?.activeShifts?.find((shift) => !shift.checkedOutAt)
    || shifts.find((shift) => shift.status === 'ACTIVE' && !shift.checkedOutAt);
  const nameParts = displayName.trim().split(/\s+/);
  const initials = nameParts.slice(-2).map((part) => part.charAt(0)).join('').toLocaleUpperCase('vi');
  const identity = [displayName, staffData?.staffProfile?.staffCode].filter(Boolean).join(' · ');
  const closeAvatarChooser = () => {
    setIsCameraCaptureOpen(false);
    setShowAvatarChooser(false);
    clearPreviewCandidate();
    setUploadFeedback(null);
  };
  const closeProfile = () => {
    closeAvatarChooser();
    setShowAccountDetails(false);
    setShowProfileModal(false);
  };


  const handleLogout = async () => {
    if (onLogout) {
      onLogout();
    } else {
      await logout();
      try {
        navigation.reset({
          index: 0,
          routes: [{ name: 'Login' }],
        });
      } catch {
        navigation.navigate('Login');
      }
    }
  };

  const activeStaffLabel = staffData?.staffProfile
    ? (staffData.staffProfile.active ? 'Đang làm việc' : 'Ngừng hoạt động')
    : 'Chưa cập nhật';
  const faceBadgeTheme =
    faceEnrollmentDisplay.tone === 'ready'
      ? { bg: '#D1FAE5', text: '#047857' }
      : faceEnrollmentDisplay.tone === 'pending'
      ? { bg: '#FEF3C7', text: '#B45309' }
      : faceEnrollmentDisplay.tone === 'danger'
      ? { bg: '#FEE2E2', text: '#B91C1C' }
      : faceEnrollmentDisplay.tone === 'warning'
      ? { bg: '#FFEDD5', text: '#C2410C' }
      : { bg: '#F1F5F9', text: '#475569' };

  return (
    <>
      <View style={styles.header}>
        {onBack && (
          <TouchableOpacity onPress={onBack} style={styles.iconButton} accessibilityLabel="Quay lại" accessibilityRole="button">
            <ArrowLeft size={20} color={Colors.textPrimary} />
          </TouchableOpacity>
        )}
        <View style={styles.flex}>
          <Text accessibilityRole="header" numberOfLines={2} style={[styles.screenTitle, compactTitle && styles.compactTitle]}>{title}</Text>
          {!!subtitle && <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text>}
        </View>
        {rightAction}
        <TouchableOpacity style={styles.avatarButton} accessibilityRole="button"
          accessibilityLabel={`Hồ sơ nhân viên, ${displayName}`} onPress={() => setShowProfileModal(true)}>
          {currentAvatarUrl && !avatarImageFailed ? (
            <Image source={{ uri: currentAvatarUrl }} style={styles.headerAvatarImage} onError={() => setAvatarImageFailed(true)} />
          ) : <Text style={styles.initials}>{initials}</Text>}
        </TouchableOpacity>
      </View>
      <SwipeableOverlaySheet visible={showProfileModal} onClose={closeProfile}
        dismissEnabled={!isUploadingAvatar} variant="bottom" backdropColor="rgba(13,38,52,0.38)"
        showHandle handleColor={Colors.border} sheetStyle={[styles.profileSheet, { paddingBottom: Math.max(16, bottom + 8) }]}>
        {({ onScroll, headerPanHandlers, requestDismiss }) => (
          <>
            <View {...headerPanHandlers} style={styles.sheetHeading}>
              <View style={styles.flex}>
                <Text style={styles.sheetTitle} accessibilityRole="header">{showAvatarChooser ? 'Cập nhật ảnh xác thực' : 'Hồ sơ nhân viên'}</Text>
                <Text style={styles.subtitle}>{identity}</Text>
              </View>
              {!showAvatarChooser && (
                <TouchableOpacity style={styles.iconButton} accessibilityLabel="Làm mới hồ sơ" accessibilityRole="button"
                  disabled={isRefreshingFaceStatus} onPress={handleRefreshProfileAndFaceStatus}>
                  {isLoadingProfile || isRefreshingFaceStatus
                    ? <ActivityIndicator size="small" color={Colors.primary} />
                    : <RefreshCw size={17} color={Colors.primary} />}
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Đóng hồ sơ"
                disabled={isUploadingAvatar} onPress={requestDismiss}>
                <X size={18} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView key={showAvatarChooser ? 'avatar' : 'profile'} showsVerticalScrollIndicator={false} bounces={false}
              onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={styles.sheetContent}>
              {showAvatarChooser ? (
                <>
                  <Text style={styles.hint}>Chọn ảnh nhìn thẳng, đủ sáng và chỉ có một khuôn mặt. Dùng JPG, PNG hoặc WebP, tối đa 2 MiB.</Text>
                  {!isCameraCaptureOpen && (
                    <View style={styles.sourceButtonsRow}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        style={styles.sourceBtn}
                        disabled={isUploadingAvatar}
                        onPress={() => {
                          void handlePickFromLibrary();
                        }}
                        activeOpacity={0.8}
                      >
                        <ImageIcon size={15} color={Colors.actionSurface} />
                        <Text style={styles.sourceBtnText}>Chọn ảnh từ thư viện</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        accessibilityRole="button"
                        style={styles.sourceBtn}
                        disabled={isUploadingAvatar}
                        onPress={() => {
                          void handleOpenCameraCapture();
                        }}
                        activeOpacity={0.8}
                      >
                        <Camera size={15} color={Colors.actionSurface} />
                        <Text style={styles.sourceBtnText}>Chụp ảnh mới</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {isCameraCaptureOpen && (
                    <View style={styles.cameraCaptureBox}>
                      <View style={styles.cameraFrame}>
                        <CameraView
                          ref={cameraRef}
                          style={StyleSheet.absoluteFill}
                          facing={cameraFacing}
                        />
                        <View style={styles.cameraOvalGuide} pointerEvents="none" />
                      </View>
                      <Text style={styles.cameraGuideCaption}>
                        Căn 1 khuôn mặt vào giữa khung, nhìn thẳng và đủ sáng
                      </Text>
                      <View style={styles.cameraControlsRow}>
                        <TouchableOpacity
                          accessibilityLabel="Hủy chụp ảnh" accessibilityRole="button"
                          style={styles.cameraCancelBtn}
                          onPress={() => setIsCameraCaptureOpen(false)}
                          disabled={isCapturingPhoto}
                        >
                          <X size={15} color={Colors.textPrimary} />
                          <Text style={styles.cameraCancelBtnText}>Hủy</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          accessibilityLabel="Đổi camera trước hoặc sau" accessibilityRole="button"
                          style={styles.cameraFlipBtn}
                          onPress={() =>
                            setCameraFacing((prev) => (prev === 'front' ? 'back' : 'front'))
                          }
                          disabled={isCapturingPhoto}
                        >
                          <FlipHorizontal size={16} color={Colors.textPrimary} />
                        </TouchableOpacity>

                        <TouchableOpacity
                          accessibilityRole="button"
                          style={[styles.cameraShootBtn, isCapturingPhoto && styles.disabledBtn]}
                          onPress={() => {
                            void handleTakePhoto();
                          }}
                          disabled={isCapturingPhoto}
                        >
                          {isCapturingPhoto ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <Camera size={15} color="#FFFFFF" />
                              <Text style={styles.cameraShootBtnText}>Chụp ảnh</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {selectedCandidate && !isCameraCaptureOpen && (
                    <View style={styles.previewCard}>
                      <View style={styles.previewTopRow}>
                        <Image
                          source={{ uri: selectedCandidate.uri }}
                          style={styles.previewThumb}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.previewFileName} numberOfLines={1}>
                            Ảnh đã chọn
                          </Text>
                          <Text style={styles.previewMetaText}>
                            {formatFileSizeVi(selectedCandidate.fileSize)}
                          </Text>
                          {previewValidation && !previewValidation.valid && (
                            <Text style={styles.previewErrorText}>
                              {previewValidation.errorMessage}
                            </Text>
                          )}
                        </View>
                      </View>

                      <TouchableOpacity accessibilityRole="button" style={styles.removePhoto} disabled={isUploadingAvatar}
                        onPress={() => { clearPreviewCandidate(); setUploadFeedback(null); }}>
                        <Text style={styles.secondaryText}>Bỏ chọn ảnh</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                </>
              ) : (
                <>
                  <View style={styles.identityCard}>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>{jobTitle}</Text>
                      <Text style={styles.subtitle}>{departmentName}</Text>
                    </View>
                    <Text style={[styles.pill, activeShift ? styles.onDuty : styles.offDuty]}>
                      {activeShift ? 'Đang trực' : staffData ? 'Ngoài ca' : 'Chưa có dữ liệu ca'}
                    </Text>
                  </View>
                  <View style={styles.list}>
                    <View style={styles.listRow}>
                      <ScanFace size={19} color={Colors.primary} />
                      <View style={styles.flex}>
                        <Text style={styles.rowTitle}>Ảnh xác thực giao nhận</Text>
                        <Text style={styles.subtitle}>{faceEnrollmentDisplay.description}</Text>
                      </View>
                      <Text style={[styles.pill, { backgroundColor: faceBadgeTheme.bg, color: faceBadgeTheme.text }]}>{faceEnrollmentDisplay.badgeLabel}</Text>
                    </View>
                    <View style={[styles.listRow, styles.separated]}>
                      <Clock size={19} color={Colors.primary} />
                      <View style={styles.flex}>
                        <Text style={styles.rowTitle}>Ca trực hiện tại</Text>
                        <Text style={styles.subtitle}>{activeShift
                          ? [activeShift.shiftName, activeShift.shiftCode, activeShift.roomCode].filter(Boolean).join(' · ')
                          : 'Chưa có ca đang trực'}</Text>
                        {activeShift && (
                          <Text style={styles.subtitle}>
                            {new Date(activeShift.startsAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                            {' – '}
                            {new Date(activeShift.endsAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                          </Text>
                        )}
                      </View>
                    </View>
                    <TouchableOpacity style={[styles.listRow, styles.separated]} accessibilityRole="button"
                      accessibilityState={{ expanded: showAccountDetails }} onPress={() => setShowAccountDetails((prev) => !prev)}>
                      <User size={19} color={Colors.primary} />
                      <Text style={[styles.rowTitle, styles.flex]}>Thông tin tài khoản</Text>
                      {showAccountDetails ? <ChevronUp size={16} color={Colors.textMuted} /> : <ChevronDown size={16} color={Colors.textMuted} />}
                    </TouchableOpacity>
                    {showAccountDetails && (
                      <View style={styles.details}>
                        <Text style={styles.detailText}>Tài khoản · {staffData?.account?.username || user?.username || 'Chưa cập nhật'}</Text>
                        <Text style={styles.detailText}>Email · {staffData?.account?.email || 'Chưa cập nhật'}</Text>
                        <Text style={styles.detailText}>Điện thoại · {staffData?.account?.phone || 'Chưa cập nhật'}</Text>
                        <Text style={styles.detailText}>Trạng thái làm việc · {activeStaffLabel}</Text>
                      </View>
                    )}
                    <TouchableOpacity accessibilityRole="button" style={[styles.listRow, styles.separated]}
                      onPress={() => {
                        closeProfile();
                        navigation.navigate('FirstLoginPasswordChange', { username: user?.username || staffData?.account?.username || '' });
                      }}>
                      <Lock size={18} color={Colors.primary} /><Text style={styles.rowTitle}>Đổi mật khẩu tài khoản</Text>
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Đăng xuất" style={[styles.listRow, styles.separated]}
                      onPress={() => { closeProfile(); void handleLogout(); }}>
                      <LogOut size={18} color={Colors.danger} /><Text style={[styles.rowTitle, { color: Colors.danger }]}>Đăng xuất</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.guidance}>
                    <BadgeCheck size={16} color={Colors.primary} />
                    <Text style={styles.detailText}>{faceEnrollmentDisplay.adminReviewGuidance}</Text>
                  </View>
                </>
              )}
              {uploadFeedback && (
                <View
                  style={[
                    styles.uploadFeedbackBox,
                    uploadFeedback.kind === 'success'
                      ? styles.uploadFeedbackSuccess
                      : styles.uploadFeedbackError,
                  ]}
                >
                  {uploadFeedback.kind === 'success' ? (
                    <CheckCircle2 size={15} color="#047857" />
                  ) : (
                    <AlertCircle size={15} color="#B91C1C" />
                  )}
                  <Text
                    style={[
                      styles.uploadFeedbackText,
                      {
                        color: uploadFeedback.kind === 'success' ? '#065F46' : '#991B1B',
                      },
                    ]}
                  >
                    {uploadFeedback.message}
                  </Text>
                </View>
              )}
            </ScrollView>
            <View style={styles.footer}>
              <TouchableOpacity style={styles.secondary} accessibilityRole="button" disabled={isUploadingAvatar}
                onPress={showAvatarChooser ? closeAvatarChooser : requestDismiss}>
                <Text style={styles.secondaryText}>{showAvatarChooser ? 'Hủy' : 'Đóng'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.primary, showAvatarChooser && (!previewValidation?.valid || isUploadingAvatar || isCameraCaptureOpen) && styles.disabledBtn]}
                accessibilityRole="button" disabled={showAvatarChooser && (!previewValidation?.valid || isUploadingAvatar || isCameraCaptureOpen)}
                onPress={() => {
                  if (showAvatarChooser) void handleUploadSelectedAvatar();
                  else { setUploadFeedback(null); setShowAvatarChooser(true); }
                }}>
                {isUploadingAvatar ? <ActivityIndicator size="small" color={Colors.textInverse} />
                  : showAvatarChooser ? <Upload size={17} color={Colors.textInverse} /> : <Camera size={17} color={Colors.textInverse} />}
                <Text style={styles.primaryText}>{isUploadingAvatar ? 'Đang tải lên…' : showAvatarChooser ? 'Tải ảnh lên' : 'Cập nhật ảnh'}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </SwipeableOverlaySheet>
    </>
  );
};
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 68, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border },
  flex: { flex: 1, minWidth: 0 },
  compactTitle: { fontSize: 20, lineHeight: 26, letterSpacing: -0.4 },
  screenTitle: { color: Colors.textPrimary, fontSize: 25, lineHeight: 31, letterSpacing: -0.6, fontWeight: '700' },
  subtitle: { fontSize: 12, lineHeight: 17, color: Colors.textSecondary, marginTop: 2 },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  avatarButton: { width: 44, height: 44, backgroundColor: Colors.primaryLight, borderRadius: 13, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { color: Colors.primary, fontWeight: '700', fontSize: 14 },
  headerAvatarImage: { width: '100%', height: '100%' },
  profileSheet: { alignSelf: 'center', width: '100%', maxWidth: 520, maxHeight: '90%', paddingHorizontal: 16, paddingBottom: 22, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: Colors.surface },
  sheetHeading: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 12 },
  sheetTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, color: Colors.textPrimary },
  sheetContent: { gap: 10, paddingBottom: 8 },
  identityCard: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.primaryLight, borderRadius: 13, padding: 12 },
  pill: { paddingHorizontal: 8, paddingVertical: 4, maxWidth: '36%', overflow: 'hidden', borderRadius: 12, fontSize: 11, fontWeight: '700' },
  onDuty: { backgroundColor: Colors.successSurface, color: Colors.successText },
  offDuty: { backgroundColor: Colors.surface, color: Colors.textSecondary },
  list: { borderRadius: 14, borderColor: Colors.border, borderWidth: 1, overflow: 'hidden' },
  listRow: { padding: 12, minHeight: 47, flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: Colors.surface },
  separated: { borderTopWidth: 1, borderTopColor: Colors.border },
  rowTitle: { fontSize: 14, fontWeight: '600', lineHeight: 19, color: Colors.textPrimary },
  details: { padding: 12, gap: 5, backgroundColor: Colors.surfaceMuted },
  detailText: { flexShrink: 1, fontSize: 12, lineHeight: 18, color: Colors.textSecondary },
  hint: { borderRadius: 10, padding: 12, color: Colors.textSecondary, fontSize: 13, lineHeight: 19, backgroundColor: Colors.primaryLight },
  guidance: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, backgroundColor: Colors.surfaceMuted, borderRadius: 10 },
  footer: { flexDirection: 'row', gap: 8, paddingTop: 8 },
  primary: { flex: 1.4, minHeight: 46, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: Colors.actionSurface },
  primaryText: { fontSize: 14, color: Colors.textInverse, fontWeight: '700' },
  secondary: { flex: 1, minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, justifyContent: 'center', alignItems: 'center' },
  secondaryText: { fontSize: 14, fontWeight: '600', color: Colors.textPrimary },
  disabledBtn: { opacity: 0.5 },
  removePhoto: { minHeight: 44, alignSelf: 'flex-end', justifyContent: 'center', paddingHorizontal: 8 },
  sourceButtonsRow: { gap: 8 },
  sourceBtn: { minHeight: 48, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, backgroundColor: Colors.surface },
  sourceBtnText: { fontWeight: '600', color: Colors.textPrimary, fontSize: 14 },
  cameraCaptureBox: {
    gap: 8,
    alignItems: 'center',
  },
  cameraFrame: {
    width: '100%',
    height: 220,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#0A293B',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cameraOvalGuide: {
    width: 130,
    height: 165,
    borderRadius: 65,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.8)',
  },
  cameraGuideCaption: {
    fontSize: 11,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  cameraControlsRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    alignItems: 'center',
  },
  cameraCancelBtn: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cameraCancelBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  cameraFlipBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraShootBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    backgroundColor: Colors.actionSurface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  cameraShootBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  previewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 10,
    gap: 10,
  },
  previewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  previewThumb: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#E2E8F0',
  },
  previewFileName: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  previewMetaText: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  previewErrorText: {
    fontSize: 11,
    color: '#B91C1C',
    fontWeight: '600',
    marginTop: 3,
  },
  uploadFeedbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  uploadFeedbackSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  uploadFeedbackError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  uploadFeedbackText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
});
