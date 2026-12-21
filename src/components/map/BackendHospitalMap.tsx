import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  Pattern,
  Polygon,
  Polyline,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { Layers } from 'lucide-react-native';
import { API_CONFIG } from '../../api/config';
import {
  EndpointResponse,
  MapPresentationFeature,
  MapPresentationPublishedResponse,
  MapResponse,
  ZoneDto,
} from '../../api/types';
import { normalizeRobotPose } from './robotPose';
import type { RestrictedMapMarker } from '../../screens/main/restrictedIntrusionHelper';
import { SosRenderableRoute } from './sosResponseRoute';
import {
  analyzeSlamMapGeometry,
  decodePngGrayscale,
  SlamAutoAlignResult,
} from './slamMapAutoAlign';
import {
  computePresentationWallRotationDeg,
  layoutPresentationRoomLabels,
  rectifyPresentationFeatures,
  RoomLabelLayout,
} from './mapPresentationLayout';
import {
  PoseInterpolator,
  RenderedPoseState,
  splitPlannedPathByProgress,
} from './poseInterpolation';

export interface MapRobotPose {
  robotId?: string;
  mapId?: string;
  xM: number;
  yM: number;
  yawRad: number;
  fresh?: boolean;
  capturedAt?: string;
  localizationConfidence?: number;
  navigationSessionId?: string | null;
  initializationRevision?: number | null;
}

export interface MapPlanPoint {
  xM: number;
  yM: number;
}

export interface PatrolMapWaypoint {
  order: number;
  xM: number;
  yM: number;
  label?: string;
  status?: 'DONE' | 'RUNNING' | 'PAUSED' | 'QUEUED' | 'FAILED' | 'CANCELLED';
}

interface BackendHospitalMapProps {
  map: MapResponse;
  metadata?: Record<string, any> | null;
  presentation?: MapPresentationPublishedResponse | null;
  endpoints: EndpointResponse[];
  zones: ZoneDto[];
  token: string | null;
  selectedEndpointId?: string | null;
  onSelectEndpoint: (endpoint: EndpointResponse) => void;
  robotPose?: MapRobotPose | null;
  isPoseLive?: boolean;
  poseEpoch?: number;
  plannedPath?: MapPlanPoint[] | null;
  patrolWaypoints?: PatrolMapWaypoint[] | null;
  sosRoute?: SosRenderableRoute | null;
  restrictedMarker?: RestrictedMapMarker | null;
}

interface MapPoint {
  x: number;
  y: number;
}

interface LiveRobotAndPathOverlayProps {
  robotPose: MapRobotPose | null;
  isPoseLive: boolean;
  poseEpoch?: number;
  plannedPath: MapPlanPoint[] | null;
  viewWidth: number;
  toViewPixel: (point: MapPoint) => { x: number; y: number };
  toViewHeadingRad: (yawRad: number) => number;
}

/**
 * Lớp động 60 FPS tách biệt hoàn toàn với lớp sàn/tường/nhãn phòng tĩnh:
 * - Tự nội suy trượt mượt tọa độ `(xM, yM)` & xoay góc đầu `yawRad` qua `PoseInterpolator`.
 * - Chỉ chạy `requestAnimationFrame` trong lúc robot đang dịch chuyển (đứng yên = 0% CPU).
 * - Tách tuyến `plannedPath` thành đoạn đã đi (mờ) + đoạn còn lại (phát sáng) + điểm đích ngay trên client.
 */
const LiveRobotAndPathOverlay: React.FC<LiveRobotAndPathOverlayProps> = React.memo(
  ({
    robotPose,
    isPoseLive,
    poseEpoch,
    plannedPath,
    viewWidth,
    toViewPixel,
    toViewHeadingRad,
  }) => {
    const interpolatorRef = useRef<PoseInterpolator>(new PoseInterpolator());
    const rafRef = useRef<number | null>(null);
    const [displayPose, setDisplayPose] = useState<RenderedPoseState | null>(() =>
      robotPose
        ? {
            xM: robotPose.xM,
            yM: robotPose.yM,
            yawRad: robotPose.yawRad,
            mapId: robotPose.mapId,
          }
        : null
    );

    useEffect(() => {
      if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const now = Date.now();
      const immediate = interpolatorRef.current.pushSample(robotPose, {
        isPoseLive,
        nowMs: now,
        poseEpoch,
        navigationSessionId: robotPose?.navigationSessionId,
        initializationRevision: robotPose?.initializationRevision,
      });
      setDisplayPose(immediate);

      if (
        !interpolatorRef.current.isAnimating(now) ||
        typeof requestAnimationFrame !== 'function'
      ) {
        return;
      }

      let active = true;
      const tick = () => {
        if (!active) return;
        const ts = Date.now();
        const sampled = interpolatorRef.current.sampleAt(ts);
        setDisplayPose(sampled);
        if (interpolatorRef.current.isAnimating(ts)) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(tick);
      return () => {
        active = false;
        if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }, [robotPose, isPoseLive, poseEpoch]);

    const splitPath = useMemo(
      () => splitPlannedPathByProgress(plannedPath, displayPose),
      [plannedPath, displayPose]
    );

    const traversedStr =
      splitPath.traversed.length >= 2
        ? splitPath.traversed
            .map((pt) => {
              const p = toViewPixel({ x: Number(pt.xM), y: Number(pt.yM) });
              return `${p.x},${p.y}`;
            })
            .join(' ')
        : '';

    const remainingStr =
      splitPath.remaining.length >= 2
        ? splitPath.remaining
            .map((pt) => {
              const p = toViewPixel({ x: Number(pt.xM), y: Number(pt.yM) });
              return `${p.x},${p.y}`;
            })
            .join(' ')
        : '';

    const destPt = splitPath.destination
      ? toViewPixel({
          x: Number(splitPath.destination.xM),
          y: Number(splitPath.destination.yM),
        })
      : null;

    const robotPt = displayPose
      ? toViewPixel({ x: displayPose.xM, y: displayPose.yM })
      : null;
    const headingDeg = displayPose
      ? (toViewHeadingRad(displayPose.yawRad) * 180) / Math.PI
      : 0;

    const chassisLen = Math.max(9.5, viewWidth / 22);
    const chassisWid = chassisLen * 0.72;
    const safetyLen = chassisLen * 1.36;
    const safetyWid = chassisWid * 1.38;
    const safetyStroke = isPoseLive ? '#0EA5E9' : '#64748B';
    const safetyFill = isPoseLive ? 'rgba(14, 165, 233, 0.22)' : 'rgba(100, 116, 139, 0.18)';
    const frontLedColor = isPoseLive ? '#10B981' : '#94A3B8';
    const goalRadius = Math.max(2.6, viewWidth / 76);

    return (
      <G>
        {/* Đoạn đường đã đi qua (vẽ mờ để làm nổi bật hướng phía trước) */}
        {!!traversedStr && (
          <Polyline
            points={traversedStr}
            fill="none"
            stroke="rgba(14, 165, 233, 0.28)"
            strokeWidth={Math.max(1.3, viewWidth / 155)}
            strokeDasharray="3.2,2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Đoạn đường còn lại phát sáng (Glowing Nav2 Trajectory) */}
        {!!remainingStr && (
          <>
            <Polyline
              points={remainingStr}
              fill="none"
              stroke="rgba(14, 165, 233, 0.34)"
              strokeWidth={Math.max(3.4, viewWidth / 70)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Polyline
              points={remainingStr}
              fill="none"
              stroke="#0EA5E9"
              strokeWidth={Math.max(1.6, viewWidth / 138)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}

        {/* Điểm đích trên đường dẫn Nav2 */}
        {destPt && (!!remainingStr || !!traversedStr) && (
          <>
            <Circle
              cx={destPt.x}
              cy={destPt.y}
              r={goalRadius * 1.7}
              fill="rgba(14, 165, 233, 0.22)"
            />
            <Circle
              cx={destPt.x}
              cy={destPt.y}
              r={goalRadius}
              fill="#0284C7"
              stroke="#FFFFFF"
              strokeWidth={Math.max(0.85, viewWidth / 220)}
            />
          </>
        )}

        {/* Thân xe AMR (OTTO Chassis Footprint + Safety LiDAR Field) */}
        {robotPt && (
          <G transform={`translate(${robotPt.x}, ${robotPt.y}) rotate(${headingDeg})`}>
            <Rect
              x={-safetyLen / 2}
              y={-safetyWid / 2}
              width={safetyLen}
              height={safetyWid}
              rx={safetyWid * 0.26}
              fill={safetyFill}
              stroke={safetyStroke}
              strokeWidth={Math.max(0.9, viewWidth / 210)}
            />
            <Rect
              x={-chassisLen / 2}
              y={-chassisWid / 2}
              width={chassisLen}
              height={chassisWid}
              rx={chassisWid * 0.2}
              fill="#FFFFFF"
              stroke="#0F172A"
              strokeWidth={Math.max(0.7, viewWidth / 260)}
            />
            <Rect
              x={chassisLen * 0.18}
              y={-chassisWid * 0.32}
              width={chassisLen * 0.22}
              height={chassisWid * 0.64}
              rx={chassisWid * 0.12}
              fill={frontLedColor}
            />
            <Rect
              x={-chassisLen * 0.44}
              y={-chassisWid * 0.34}
              width={chassisLen * 0.1}
              height={chassisWid * 0.2}
              rx={0.6}
              fill="#EF4444"
            />
            <Rect
              x={-chassisLen * 0.44}
              y={chassisWid * 0.14}
              width={chassisLen * 0.1}
              height={chassisWid * 0.2}
              rx={0.6}
              fill="#EF4444"
            />
          </G>
        )}
      </G>
    );
  }
);

type MapFilterMode = 'otto_cad' | 'otto_dark' | 'raw';

const readPoint = (value: any): MapPoint | null => {
  if (Array.isArray(value) && value.length >= 2) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  if (value && typeof value === 'object') {
    const x = Number(value.xM ?? value.x_m ?? value.x ?? value.lng);
    const y = Number(value.yM ?? value.y_m ?? value.y ?? value.lat);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  return null;
};

const readPolygon = (polygonJson: unknown): MapPoint[] => {
  if (!polygonJson) return [];

  let value: any = polygonJson;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }

  const candidates =
    value?.type === 'Polygon'
      ? value.coordinates?.[0]
      : value?.points ?? value?.vertices ?? value?.coordinates ?? value;

  if (!Array.isArray(candidates)) return [];
  return candidates.map(readPoint).filter((point): point is MapPoint => point !== null);
};

export const BackendHospitalMap: React.FC<BackendHospitalMapProps> = ({
  map,
  metadata,
  presentation,
  endpoints,
  zones,
  token,
  selectedEndpointId,
  onSelectEndpoint,
  robotPose,
  isPoseLive = false,
  poseEpoch,
  plannedPath,
  patrolWaypoints,
  sosRoute,
  restrictedMarker,
}) => {
  const [isLoadingImage, setIsLoadingImage] = useState(true);
  const [imageFailed, setImageFailed] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [autoAlign, setAutoAlign] = useState<SlamAutoAlignResult | null>(null);
  const [filterMode, setFilterMode] = useState<MapFilterMode>('otto_cad');

  const imageUrl = `${API_CONFIG.BASE_URL}/maps/${map.mapId}/image.png`;
  const mapImageSource = useMemo(
    () => ({
      uri: imageUrl,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }),
    [imageUrl, token]
  );

  useEffect(() => {
    let cancelled = false;
    setIsLoadingImage(true);
    setImageFailed(false);
    setNaturalSize(null);
    setAutoAlign(null);

    // Tải trực tiếp binary PNG từ Backend để tự động nhận diện góc nghiêng của tường (Wall Alignment)
    // và tìm khung chữ nhật bao quanh viền tường (Tight Bounding Box) cho bất kỳ map mới nào quét từ Raspi.
    const analyzeMapBinary = async () => {
      try {
        const res = await fetch(imageUrl, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const buffer = await res.arrayBuffer();
        if (cancelled) return;
        const decoded = decodePngGrayscale(new Uint8Array(buffer));
        if (!decoded || cancelled) return;

        setNaturalSize({ width: decoded.width, height: decoded.height });
        const aligned = analyzeSlamMapGeometry(decoded.width, decoded.height, decoded.gray);
        if (!cancelled) {
          setAutoAlign(aligned);
          setIsLoadingImage(false);
        }
      } catch {
        // Fallback sang Image.getSizeWithHeaders nếu không đọc được binary
        if (!cancelled && imageUrl && typeof Image.getSizeWithHeaders === 'function') {
          Image.getSizeWithHeaders(
            imageUrl,
            token ? { Authorization: `Bearer ${token}` } : {},
            (width, height) => {
              if (!cancelled && width > 0 && height > 0) {
                setNaturalSize({ width, height });
              }
              if (!cancelled) setIsLoadingImage(false);
            },
            () => {
              if (!cancelled) setIsLoadingImage(false);
            }
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingImage(false);
        }
      }
    };

    analyzeMapBinary();

    return () => {
      cancelled = true;
    };
  }, [imageUrl, map.mapId, token]);

  const visibleEndpoints = useMemo(
    () =>
      endpoints.filter(
        (endpoint) =>
          endpoint.mapId === map.mapId &&
          endpoint.active !== false &&
          Number.isFinite(Number(endpoint.xM)) &&
          Number.isFinite(Number(endpoint.yM))
      ),
    [endpoints, map.mapId]
  );

  const visibleZones = useMemo(
    () =>
      zones
        .filter((zone) => zone.mapId === map.mapId && zone.active !== false)
        .map((zone) => ({ zone, points: readPolygon(zone.polygonJson) }))
        .filter(({ points }) => points.length >= 3),
    [map.mapId, zones]
  );

  const validPlannedPath = useMemo(() => {
    if (!Array.isArray(plannedPath) || plannedPath.length < 2) return null;
    const pts = plannedPath.filter(
      (p) => Number.isFinite(Number(p.xM)) && Number.isFinite(Number(p.yM))
    );
    return pts.length >= 2 ? pts : null;
  }, [plannedPath]);

  const validRobotPose = useMemo(() => {
    const pose = normalizeRobotPose(robotPose);
    if (!pose || (pose.mapId && pose.mapId !== map.mapId)) return null;
    return pose;
  }, [map.mapId, robotPose]);

  const validSosRoute = useMemo(() => {
    if (!sosRoute) return null;
    if (sosRoute.mapId && sosRoute.mapId !== map.mapId) return null;
    const hasOrigin =
      Boolean(sosRoute.origin) &&
      Number.isFinite(sosRoute.origin?.x) &&
      Number.isFinite(sosRoute.origin?.y);
    const hasDestination =
      Number.isFinite(sosRoute.destination?.x) &&
      Number.isFinite(sosRoute.destination?.y);
    const hasPatient =
      Boolean(sosRoute.patientLocation) &&
      Number.isFinite(sosRoute.patientLocation?.x) &&
      Number.isFinite(sosRoute.patientLocation?.y);
    const hasEstimatedPatient =
      Boolean(sosRoute.estimatedPatientLocation) &&
      Number.isFinite(sosRoute.estimatedPatientLocation?.x) &&
      Number.isFinite(sosRoute.estimatedPatientLocation?.y);
    const hasObservation =
      Boolean(sosRoute.robotObservationLocation) &&
      Number.isFinite(sosRoute.robotObservationLocation?.x) &&
      Number.isFinite(sosRoute.robotObservationLocation?.y);

    if (sosRoute.isPreviewOnly) {
      return hasDestination || hasPatient || hasEstimatedPatient || hasObservation ? sosRoute : null;
    }
    if (!hasOrigin || !hasDestination) {
      return null;
    }
    return sosRoute;
  }, [map.mapId, sosRoute]);

  const validRestrictedMarker = useMemo(() => {
    if (!restrictedMarker) return null;
    if (restrictedMarker.mapId && restrictedMarker.mapId !== map.mapId) return null;
    return restrictedMarker;
  }, [map.mapId, restrictedMarker]);

  const presentationFeatures = presentation?.document?.features || [];
  const hasPresentation = presentationFeatures.length > 0;
  // Chỉ dùng vị trí robot để mở rộng khung nhìn khi map trống hoàn toàn (tránh tính lại toàn bộ mặt bằng mỗi nhịp SSE)
  const fallbackRobotPoseForBounds =
    !hasPresentation && !autoAlign && visibleEndpoints.length === 0 && visibleZones.length === 0
      ? validRobotPose
      : null;

  const geometry = useMemo(() => {
    const presSource = presentation?.source;
    const resolution = Math.max(
      Number(
        (hasPresentation ? presSource?.resolutionMPerPixel : undefined) ??
          metadata?.resolution ??
          metadata?.resolution_m_per_pixel ??
          metadata?.resolutionMPerPixel ??
          map.resolutionMPerPixel
      ) || 0.05,
      0.000001
    );

    const metaWidthPx = Number(
      metadata?.width_px ?? metadata?.widthPx ?? metadata?.imageWidthPx ?? metadata?.width
    );
    const metaHeightPx = Number(
      metadata?.height_px ?? metadata?.heightPx ?? metadata?.imageHeightPx ?? metadata?.height
    );

    const pixelWidth = Math.max(
      1,
      (hasPresentation && presSource?.widthPx && presSource.widthPx > 0 ? presSource.widthPx : 0) ||
        (autoAlign?.width && autoAlign.width > 0 ? autoAlign.width : 0) ||
        (metaWidthPx > 0 ? metaWidthPx : 0) ||
        (naturalSize?.width && naturalSize.width > 0 ? naturalSize.width : 0) ||
        (Number(map.widthM) > 0 ? Number(map.widthM) / resolution : 1)
    );
    const pixelHeight = Math.max(
      1,
      (hasPresentation && presSource?.heightPx && presSource.heightPx > 0 ? presSource.heightPx : 0) ||
        (autoAlign?.height && autoAlign.height > 0 ? autoAlign.height : 0) ||
        (metaHeightPx > 0 ? metaHeightPx : 0) ||
        (naturalSize?.height && naturalSize.height > 0 ? naturalSize.height : 0) ||
        (Number(map.heightM) > 0 ? Number(map.heightM) / resolution : 1)
    );

    const origin = Array.isArray(metadata?.origin) ? metadata.origin : [];
    const originX =
      Number(
        (hasPresentation ? presSource?.originXM : undefined) ??
          metadata?.origin_x_m ??
          metadata?.originXM ??
          metadata?.originX ??
          origin[0] ??
          map.originXM
      ) || 0;
    const originY =
      Number(
        (hasPresentation ? presSource?.originYM : undefined) ??
          metadata?.origin_y_m ??
          metadata?.originYM ??
          metadata?.originY ??
          origin[1] ??
          map.originYM
      ) || 0;
    const originYaw =
      Number(
        (hasPresentation ? presSource?.originYawRad : undefined) ??
          metadata?.origin_yaw_rad ??
          metadata?.originYawRad ??
          metadata?.originYaw ??
          metadata?.yaw ??
          origin[2] ??
          map.originYawRad
      ) || 0;
    const cosO = Math.cos(originYaw);
    const sinO = Math.sin(originYaw);

    // Góc xoay chuẩn từ bản vẽ presentation (nếu có) hoặc từ bộ nhận diện viền tường SLAM
    const docRotation = presentation?.document?.rotationDegrees;
    const baseDocRotation =
      typeof docRotation === 'number' && Number.isFinite(docRotation)
        ? docRotation
        : autoAlign?.rotationDeg;
    const rotationDeg = hasPresentation
      ? computePresentationWallRotationDeg({
          features: presentationFeatures,
          resolution,
          pixelHeight,
          baseRotationDeg: baseDocRotation,
        })
      : autoAlign
      ? autoAlign.rotationDeg
      : -20;
    const rotationRad = (rotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotationRad);
    const sinR = Math.sin(rotationRad);

    const uvToRotatedCenter = (u: number, v: number) => {
      const relU = u - pixelWidth / 2;
      const relV = v - pixelHeight / 2;
      return {
        rx: cosR * relU - sinR * relV,
        ry: sinR * relU + cosR * relV,
        rawU: u,
        rawV: v,
      };
    };

    // Quy đổi tọa độ mét (xM, yM) sang tọa độ xoay quanh tâm ảnh (pixelWidth/2, pixelHeight/2)
    const worldToRotatedCenter = (point: MapPoint) => {
      const dx = point.x - originX;
      const dy = point.y - originY;
      const u = (cosO * dx + sinO * dy) / resolution;
      const v = pixelHeight - (-sinO * dx + cosO * dy) / resolution;
      return uvToRotatedCenter(u, v);
    };

    // Tọa độ trong presentation/published là mét tương đối từ góc gốc bản đồ (dx, dy)
    const presentationToRotatedCenter = (point: MapPoint) => {
      const u = point.x / resolution;
      const v = pixelHeight - point.y / resolution;
      return uvToRotatedCenter(u, v);
    };

    const rectifiedFeatures: MapPresentationFeature[] = hasPresentation
      ? rectifyPresentationFeatures(presentationFeatures, (pt) => {
          const { rx, ry } = presentationToRotatedCenter(pt);
          return { x: rx, y: ry };
        })
      : [];

    // Khung bao từ bản vẽ presentation hoặc từ thuật toán nhận diện viền tường SLAM
    let xMin = hasPresentation ? Infinity : autoAlign ? autoAlign.xMin : -pixelWidth * 0.45;
    let xMax = hasPresentation ? -Infinity : autoAlign ? autoAlign.xMax : pixelWidth * 0.45;
    let yMin = hasPresentation ? Infinity : autoAlign ? autoAlign.yMin : -pixelHeight * 0.42;
    let yMax = hasPresentation ? -Infinity : autoAlign ? autoAlign.yMax : pixelHeight * 0.42;

    const expandRotated = (rx: number, ry: number, margin = 6) => {
      if (rx - margin < xMin) xMin = rx - margin;
      if (rx + margin > xMax) xMax = rx + margin;
      if (ry - margin < yMin) yMin = ry - margin;
      if (ry + margin > yMax) yMax = ry + margin;
    };

    if (hasPresentation) {
      rectifiedFeatures.forEach((f) => {
        f.points?.forEach((pt) => {
          expandRotated(pt.x, pt.y, 10);
        });
      });
    }

    // Đảm bảo mọi Zone, Endpoint và vị trí Robot trên map cũng nằm trọn trong khung nhìn
    const expandWithPoint = (pt: MapPoint) => {
      const { rx, ry } = worldToRotatedCenter(pt);
      expandRotated(rx, ry, 6);
    };

    visibleEndpoints.forEach((ep) =>
      expandWithPoint({ x: Number(ep.xM), y: Number(ep.yM) })
    );
    visibleZones.forEach(({ points }) => points.forEach(expandWithPoint));
    if (fallbackRobotPoseForBounds) {
      expandWithPoint({
        x: fallbackRobotPoseForBounds.xM,
        y: fallbackRobotPoseForBounds.yM,
      });
    }
    if (validSosRoute) {
      if (
        validSosRoute.origin &&
        Number.isFinite(validSosRoute.origin.x) &&
        Number.isFinite(validSosRoute.origin.y)
      ) {
        expandWithPoint({ x: validSosRoute.origin.x, y: validSosRoute.origin.y });
      }
      if (
        Number.isFinite(validSosRoute.destination?.x) &&
        Number.isFinite(validSosRoute.destination?.y)
      ) {
        expandWithPoint({ x: validSosRoute.destination.x, y: validSosRoute.destination.y });
      }
      if (
        validSosRoute.patientLocation &&
        Number.isFinite(validSosRoute.patientLocation.x) &&
        Number.isFinite(validSosRoute.patientLocation.y)
      ) {
        expandWithPoint({
          x: validSosRoute.patientLocation.x,
          y: validSosRoute.patientLocation.y,
        });
      }
      if (
        validSosRoute.estimatedPatientLocation &&
        Number.isFinite(validSosRoute.estimatedPatientLocation.x) &&
        Number.isFinite(validSosRoute.estimatedPatientLocation.y)
      ) {
        expandWithPoint({
          x: validSosRoute.estimatedPatientLocation.x,
          y: validSosRoute.estimatedPatientLocation.y,
        });
      }
      if (
        validSosRoute.robotObservationLocation &&
        Number.isFinite(validSosRoute.robotObservationLocation.x) &&
        Number.isFinite(validSosRoute.robotObservationLocation.y)
      ) {
        expandWithPoint({
          x: validSosRoute.robotObservationLocation.x,
          y: validSosRoute.robotObservationLocation.y,
        });
      }
      if (
        validSosRoute.robotApproach?.position &&
        Number.isFinite(validSosRoute.robotApproach.position.x) &&
        Number.isFinite(validSosRoute.robotApproach.position.y)
      ) {
        expandWithPoint({
          x: validSosRoute.robotApproach.position.x,
          y: validSosRoute.robotApproach.position.y,
        });
      }
      validSosRoute.points.forEach((pt) => {
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          expandWithPoint({ x: pt.x, y: pt.y });
        }
      });
    }

    if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
      xMin = -pixelWidth * 0.45;
      xMax = pixelWidth * 0.45;
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = -pixelHeight * 0.42;
      yMax = pixelHeight * 0.42;
    }

    if (hasPresentation) {
      const spanX = Math.max(10, xMax - xMin);
      const spanY = Math.max(10, yMax - yMin);
      const padX = Math.max(12, spanX * 0.045);
      const padY = Math.max(12, spanY * 0.055);
      xMin -= padX;
      xMax += padX;
      yMin -= padY;
      yMax += padY;
    }

    const viewWidth = Math.max(10, xMax - xMin);
    const viewHeight = Math.max(10, yMax - yMin);

    const viewFeatures: MapPresentationFeature[] = hasPresentation
      ? rectifiedFeatures.map((feature) => ({
          ...feature,
          points: (feature.points || []).map((pt) => ({
            x: pt.x - xMin,
            y: pt.y - yMin,
          })),
        }))
      : [];
    const roomLabels: RoomLabelLayout[] = hasPresentation
      ? layoutPresentationRoomLabels(viewFeatures, viewWidth, viewHeight)
      : [];

    const toViewPixel = (point: MapPoint) => {
      const { rx, ry, rawU, rawV } = worldToRotatedCenter(point);
      return {
        x: rx - xMin,
        y: ry - yMin,
        rawU,
        rawV,
      };
    };

    const presentationToViewPixel = (point: MapPoint) => {
      const { rx, ry, rawU, rawV } = presentationToRotatedCenter(point);
      return {
        x: rx - xMin,
        y: ry - yMin,
        rawU,
        rawV,
      };
    };

    const toViewHeadingRad = (yawRad: number) => {
      const safeYaw = Number.isFinite(yawRad) ? yawRad : 0;
      return -(safeYaw - originYaw) + rotationRad;
    };

    return {
      pixelWidth,
      pixelHeight,
      resolution,
      originYaw,
      rotationDeg,
      rotationRad,
      xMin,
      xMax,
      yMin,
      yMax,
      viewWidth,
      viewHeight,
      viewFeatures,
      roomLabels,
      toViewPixel,
      presentationToViewPixel,
      toViewHeadingRad,
    };
  }, [
    autoAlign,
    hasPresentation,
    map,
    metadata,
    naturalSize,
    presentation,
    presentationFeatures,
    fallbackRobotPoseForBounds,
    validSosRoute,
    visibleEndpoints,
    visibleZones,
  ]);

  const cycleFilterMode = () => {
    setFilterMode((prev) =>
      prev === 'otto_cad' ? 'otto_dark' : prev === 'otto_dark' ? 'raw' : 'otto_cad'
    );
  };

  const viewWidth = geometry.viewWidth;
  const viewHeight = geometry.viewHeight;
  const aspectRatio = viewWidth / viewHeight;

  // Đặt tâm của ảnh PNG gốc tại đúng tọa độ (-xMin, -yMin) trong hệ quy chiếu [0..viewWidth, 0..viewHeight]
  // để dù Robot bắt đầu quét SLAM ở góc phòng hay giữa phòng thì bản đồ vẫn luôn căn giữa và hiện đủ 4 viền tường!
  const imageWidthPct = (geometry.pixelWidth / viewWidth) * 100;
  const imageHeightPct = (geometry.pixelHeight / viewHeight) * 100;
  const imageLeftPct = ((-geometry.xMin - geometry.pixelWidth / 2) / viewWidth) * 100;
  const imageTopPct = ((-geometry.yMin - geometry.pixelHeight / 2) / viewHeight) * 100;

  // Bước lưới 1 mét chuẩn CAD (quy đổi sang đơn vị viewBox)
  const gridStepPx = Math.max(12, 1 / geometry.resolution);

  // Memoize toàn bộ lớp bản đồ tĩnh (lưới CAD, sàn, phòng, tường, cửa, nhãn phòng, phân khu)
  // để khi robot trượt mượt 60 FPS không phải vẽ lại lớp bản đồ tĩnh.
  const staticFloorLayer = useMemo(() => {
    const isDark = filterMode === 'otto_dark';
    const findFeatureEndpoint = (feature: MapPresentationFeature) =>
      (feature.endpointId
        ? visibleEndpoints.find((ep) => ep.endpointId === feature.endpointId)
        : undefined) ||
      (feature.roomId
        ? visibleEndpoints.find((ep) => ep.roomId === feature.roomId)
        : undefined);

    const areaFeatures = hasPresentation
      ? geometry.viewFeatures
          .filter((f) => f.type === 'CORRIDOR' || f.type === 'ROOM')
          .sort((a, b) => (a.type === 'CORRIDOR' ? 0 : 1) - (b.type === 'CORRIDOR' ? 0 : 1))
      : [];
    const structureFeatures = hasPresentation
      ? geometry.viewFeatures.filter((f) => f.type === 'WALL' || f.type === 'DOOR')
      : [];
    const markerFeatures = hasPresentation
      ? geometry.viewFeatures.filter((f) => f.type === 'LANDMARK' || f.type === 'LABEL')
      : [];

    return (
      <G>
        {/* 0. Lớp lưới kỹ thuật CAD đè lên mặt sàn */}
        {filterMode !== 'raw' && (
          <Rect x="0" y="0" width={viewWidth} height={viewHeight} fill="url(#ottoCadGrid)" />
        )}

        {/* 0.5. Lớp bản đồ vector chuẩn kiến trúc từ GET /maps/{mapId}/presentation/published */}
        {hasPresentation && (
          <G>
            {/* Layer 1: Sàn hành lang (CORRIDOR) & các phòng (ROOM) */}
            {areaFeatures.map((feature) => {
              const pts = feature.points || [];
              if (pts.length === 0) return null;
              const ptsStr = pts.map((p) => `${p.x},${p.y}`).join(' ');
              const strokePx = Math.max(
                1.1,
                (Number(feature.lineWidthM) || 0.04) / geometry.resolution
              );
              const featureColor = feature.color || '#334155';
              const isCorridor = feature.type === 'CORRIDOR';
              const fillColor = isCorridor
                ? isDark
                  ? 'rgba(30, 41, 59, 0.72)'
                  : '#F8FAFC'
                : `${featureColor}${isDark ? '38' : '24'}`;
              const strokeColor = isCorridor
                ? isDark
                  ? 'rgba(148, 163, 184, 0.28)'
                  : '#CBD5E1'
                : featureColor;
              const matchingEndpoint =
                feature.type === 'ROOM' ? findFeatureEndpoint(feature) : undefined;
              const isSelected =
                Boolean(selectedEndpointId) &&
                matchingEndpoint?.endpointId === selectedEndpointId;

              return (
                <G
                  key={`area-${feature.id}`}
                  onPress={matchingEndpoint ? () => onSelectEndpoint(matchingEndpoint) : undefined}
                >
                  {pts.length >= 3 ? (
                    <Polygon
                      points={ptsStr}
                      fill={fillColor}
                      stroke={isSelected ? '#2563EB' : strokeColor}
                      strokeWidth={
                        isSelected
                          ? Math.max(1.8, strokePx * 1.15)
                          : isCorridor
                          ? Math.max(0.8, strokePx * 0.65)
                          : Math.max(0.95, strokePx * 0.75)
                      }
                      strokeLinejoin="round"
                    />
                  ) : (
                    <Polyline
                      points={ptsStr}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={strokePx}
                      strokeLinecap="round"
                    />
                  )}
                </G>
              );
            })}

            {/* Layer 2: Tường kiến trúc (WALL) & cửa (DOOR) */}
            {structureFeatures.map((feature) => {
              const pts = feature.points || [];
              if (pts.length < 2) return null;
              const ptsStr = pts.map((p) => `${p.x},${p.y}`).join(' ');
              const strokePx = Math.max(
                1.2,
                (Number(feature.lineWidthM) || 0.04) / geometry.resolution
              );
              const isDoor = feature.type === 'DOOR';
              const wallStroke = isDark ? '#CBD5E1' : '#1E293B';
              const doorStroke = feature.color || '#0284C7';
              return (
                <Polyline
                  key={`struct-${feature.id}`}
                  points={ptsStr}
                  fill="none"
                  stroke={isDoor ? doorStroke : wallStroke}
                  strokeWidth={isDoor ? strokePx * 1.15 : strokePx}
                  strokeDasharray={isDoor ? '3,2' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}

            {/* Layer 3: Điểm mốc (LANDMARK) & nhãn độc lập (LABEL) */}
            {markerFeatures.map((feature) => {
              const pts = feature.points || [];
              if (pts.length === 0) return null;
              const pt0 = pts[0];
              const fontPx = Math.max(
                4.2,
                Math.min(10, (Number(feature.fontSizeM) || 0.11) / geometry.resolution)
              );
              const featureColor = feature.color || '#334155';
              const labelText = feature.label || feature.endpointName || '';
              return (
                <G key={`marker-${feature.id}`}>
                  {feature.type === 'LANDMARK' && (
                    <Circle cx={pt0.x} cy={pt0.y} r={2.5} fill={featureColor} />
                  )}
                  {!!labelText && (
                    <SvgText
                      x={pt0.x}
                      y={pt0.y - 3.5}
                      fontSize={fontPx}
                      fontWeight="600"
                      fill={isDark ? '#E2E8F0' : featureColor}
                      textAnchor="middle"
                    >
                      {labelText}
                    </SvgText>
                  )}
                </G>
              );
            })}

            {/* Layer 4: Nhãn tên phòng chuyên dụng nằm trên cùng, chia dòng & tránh đè */}
            {geometry.roomLabels.map((label) => {
              const matchingEndpoint =
                (label.endpointId
                  ? visibleEndpoints.find((ep) => ep.endpointId === label.endpointId)
                  : undefined) ||
                (label.roomId
                  ? visibleEndpoints.find((ep) => ep.roomId === label.roomId)
                  : undefined);
              const firstLineCenterY =
                label.cy - ((label.lines.length - 1) * label.lineHeight) * 0.5;
              const cornerRadius = Math.min(3.2, label.plateHeight * 0.28);

              return (
                <G
                  key={`room-label-${label.featureId}`}
                  onPress={matchingEndpoint ? () => onSelectEndpoint(matchingEndpoint) : undefined}
                >
                  <Rect
                    x={label.plateX}
                    y={label.plateY}
                    width={label.plateWidth}
                    height={label.plateHeight}
                    rx={cornerRadius}
                    fill={isDark ? 'rgba(15, 23, 42, 0.84)' : 'rgba(255, 255, 255, 0.88)'}
                    stroke={isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.12)'}
                    strokeWidth={0.45}
                  />
                  {label.lines.map((lineText, idx) => (
                    <SvgText
                      key={`${label.featureId}-line-${idx}`}
                      x={label.cx}
                      y={firstLineCenterY + idx * label.lineHeight + label.fontSize * 0.34}
                      fontSize={label.fontSize}
                      fontWeight="700"
                      fill={isDark ? '#F8FAFC' : '#0F172A'}
                      textAnchor="middle"
                    >
                      {lineText}
                    </SvgText>
                  ))}
                </G>
              );
            })}
          </G>
        )}

        {/* 1. Vẽ các phân khu Traffic Control (Zones) theo chuẩn OTTO Fleet Manager */}
        {visibleZones.map(({ zone, points }) => {
          const pixelPoints = points.map(geometry.toViewPixel);
          const pointsText = pixelPoints.map((point) => `${point.x},${point.y}`).join(' ');
          const labelX =
            pixelPoints.reduce((sum, point) => sum + point.x, 0) / pixelPoints.length;
          const labelY =
            pixelPoints.reduce((sum, point) => sum + point.y, 0) / pixelPoints.length;
          const zoneEndpoint = visibleEndpoints.find(
            (endpoint) => endpoint.zoneId === zone.zoneId
          );
          const isKeepOut = zone.zoneType === 'KEEP_OUT';
          const isFocusedRestrictedZone = Boolean(
            validRestrictedMarker &&
              ((validRestrictedMarker.zoneId && zone.zoneId === validRestrictedMarker.zoneId) ||
                (!validRestrictedMarker.zoneId &&
                  validRestrictedMarker.zoneName &&
                  (zone.zoneName || '').trim().toLowerCase() ===
                    validRestrictedMarker.zoneName.trim().toLowerCase()))
          );
          const strokeColor = isFocusedRestrictedZone
            ? validRestrictedMarker?.isFalseAlarm
              ? '#D97706'
              : '#DC2626'
            : isKeepOut
            ? '#EF4444'
            : '#0284C7';
          const innerDashColor = isFocusedRestrictedZone
            ? validRestrictedMarker?.isFalseAlarm
              ? '#FDE68A'
              : '#FECACA'
            : isKeepOut
            ? '#FCA5A5'
            : '#38BDF8';
          const badgeBg = isFocusedRestrictedZone
            ? validRestrictedMarker?.isFalseAlarm
              ? 'rgba(180, 83, 9, 0.95)'
              : 'rgba(185, 28, 28, 0.96)'
            : isKeepOut
            ? 'rgba(153, 27, 27, 0.90)'
            : 'rgba(3, 105, 161, 0.90)';
          const zoneLabel = (zone.zoneName || zone.zoneCode || '').trim();
          const zoneFontSize = Math.max(4.6, viewWidth / 38);
          const badgeW = Math.max(zoneLabel.length * zoneFontSize * 0.58 + 7, 18);
          const badgeH = zoneFontSize + 3.4;

          return (
            <G
              key={zone.zoneId}
              onPress={zoneEndpoint ? () => onSelectEndpoint(zoneEndpoint) : undefined}
            >
              <Polygon
                points={pointsText}
                fill={
                  isFocusedRestrictedZone
                    ? validRestrictedMarker?.isFalseAlarm
                      ? 'rgba(217, 119, 6, 0.16)'
                      : 'rgba(220, 38, 38, 0.18)'
                    : isKeepOut
                    ? 'url(#ottoHazardStripe)'
                    : 'url(#ottoSpeedPattern)'
                }
                stroke={strokeColor}
                strokeWidth={
                  isFocusedRestrictedZone
                    ? Math.max(2.4, viewWidth / 95)
                    : Math.max(1.3, viewWidth / 165)
                }
              />
              <Polygon
                points={pointsText}
                fill="none"
                stroke={innerDashColor}
                strokeWidth={
                  isFocusedRestrictedZone
                    ? Math.max(1.0, viewWidth / 210)
                    : Math.max(0.7, viewWidth / 280)
                }
                strokeDasharray="3,2"
              />
              <Rect
                x={labelX - badgeW / 2}
                y={labelY - badgeH / 2}
                width={badgeW}
                height={badgeH}
                rx={badgeH / 2}
                fill={badgeBg}
                stroke={innerDashColor}
                strokeWidth={0.5}
              />
              <SvgText
                x={labelX}
                y={labelY + zoneFontSize * 0.32}
                textAnchor="middle"
                fontSize={zoneFontSize}
                fontWeight="800"
                fill="#FFFFFF"
              >
                {zoneLabel}
              </SvgText>
            </G>
          );
        })}
      </G>
    );
  }, [
    filterMode,
    geometry,
    hasPresentation,
    onSelectEndpoint,
    selectedEndpointId,
    viewHeight,
    viewWidth,
    visibleEndpoints,
    visibleZones,
    validRestrictedMarker,
  ]);

  const endpointsHitLayer = useMemo(
    () => (
      <G>
        {visibleEndpoints.map((endpoint) => {
          const point = geometry.toViewPixel({
            x: Number(endpoint.xM),
            y: Number(endpoint.yM),
          });
          const hitRadius = Math.max(12, viewWidth / 16);

          return (
            <G key={endpoint.endpointId} onPress={() => onSelectEndpoint(endpoint)}>
              <Circle
                cx={point.x}
                cy={point.y}
                r={hitRadius}
                fill="rgba(0, 0, 0, 0.001)"
                stroke="none"
              />
            </G>
          );
        })}
      </G>
    ),
    [geometry, onSelectEndpoint, viewWidth, visibleEndpoints]
  );

  return (
    <View style={styles.outerWrapper}>
      <View
        style={[
          styles.canvasContainer,
          {
            aspectRatio,
            backgroundColor:
              filterMode === 'otto_dark'
                ? '#0F172A'
                : hasPresentation
                ? '#F1F5F9'
                : '#CDCDCD',
          },
        ]}
      >
        {!hasPresentation && filterMode === 'raw' && <View style={styles.gridBackground} />}

        {!hasPresentation && !imageFailed && (
          <Image
            source={mapImageSource}
            resizeMode="stretch"
            style={[
              styles.rotatedMapImage,
              {
                width: `${imageWidthPct}%`,
                height: `${imageHeightPct}%`,
                left: `${imageLeftPct}%`,
                top: `${imageTopPct}%`,
                opacity: filterMode === 'otto_dark' ? 0.88 : 0.98,
                transform: [{ rotate: `${geometry.rotationDeg}deg` }],
              },
            ]}
            onLoad={(event) => {
              const src = event.nativeEvent?.source;
              if (src?.width && src?.height) {
                setNaturalSize((prev) => prev || { width: src.width, height: src.height });
              }
              setIsLoadingImage(false);
            }}
            onLoadEnd={() => setIsLoadingImage(false)}
            onError={() => {
              setImageFailed(true);
              setIsLoadingImage(false);
            }}
          />
        )}

        {/* Lớp phủ Filter công nghiệp chuẩn OTTO Fleet Manager (chỉ dùng cho ảnh SLAM PNG thô) */}
        {!hasPresentation && filterMode !== 'raw' && (
          <View
            pointerEvents="none"
            style={[
              styles.fullSize,
              filterMode === 'otto_cad' ? styles.ottoCadTint : styles.ottoDarkTint,
            ]}
          />
        )}

        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          preserveAspectRatio="xMidYMid meet"
          style={styles.fullSize}
        >
          <Defs>
            {/* Lưới tọa độ kỹ thuật 1m x 1m chuẩn OTTO Fleet Manager */}
            <Pattern
              id="ottoCadGrid"
              width={gridStepPx}
              height={gridStepPx}
              patternUnits="userSpaceOnUse"
            >
              <Line
                x1="0"
                y1="0"
                x2={gridStepPx}
                y2="0"
                stroke={
                  filterMode === 'otto_dark'
                    ? 'rgba(56, 189, 248, 0.14)'
                    : 'rgba(14, 116, 144, 0.11)'
                }
                strokeWidth="0.45"
              />
              <Line
                x1="0"
                y1="0"
                x2="0"
                y2={gridStepPx}
                stroke={
                  filterMode === 'otto_dark'
                    ? 'rgba(56, 189, 248, 0.14)'
                    : 'rgba(14, 116, 144, 0.11)'
                }
                strokeWidth="0.45"
              />
            </Pattern>

            {/* Sọc chéo cảnh báo công nghiệp cho Exclusion Zone (Vùng cấm KEEP_OUT) */}
            <Pattern
              id="ottoHazardStripe"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <Rect width="6" height="6" fill="rgba(239, 68, 68, 0.18)" />
              <Line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="rgba(220, 38, 38, 0.52)"
                strokeWidth="2.2"
              />
            </Pattern>

            {/* Sọc mịn cho Speed Limit Zone (Vùng giảm tốc SPEED) */}
            <Pattern
              id="ottoSpeedPattern"
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-30)"
            >
              <Rect width="5" height="5" fill="rgba(14, 165, 233, 0.18)" />
              <Line
                x1="0"
                y1="0"
                x2="0"
                y2="5"
                stroke="rgba(2, 132, 199, 0.36)"
                strokeWidth="1.4"
              />
            </Pattern>
          </Defs>

          {/* 0 + 0.5 + 1. Lớp sàn, tường, tên phòng và phân khu tĩnh (memoized, không re-render theo pose 60 FPS) */}
          {staticFloorLayer}

          {/* 2b. Lớp tuyến đi bộ hỗ trợ SOS & ghim vị trí té ngã (tách biệt hẳn với đường dẫn Nav2 của Robot) */}
          {validSosRoute && (() => {
            const routePixelPoints = validSosRoute.points.map((pt) =>
              geometry.toViewPixel({ x: pt.x, y: pt.y })
            );
            const routePolyText = routePixelPoints.map((p) => `${p.x},${p.y}`).join(' ');
            const hasOrigin =
              !validSosRoute.isPreviewOnly &&
              Boolean(validSosRoute.origin) &&
              Number.isFinite(validSosRoute.origin?.x) &&
              Number.isFinite(validSosRoute.origin?.y);
            const originPx = hasOrigin
              ? geometry.toViewPixel({
                  x: validSosRoute.origin!.x,
                  y: validSosRoute.origin!.y,
                })
              : null;
            const activePatientMarker =
              validSosRoute.patientLocation || validSosRoute.estimatedPatientLocation || null;
            const isEstimatedPatient =
              !validSosRoute.patientLocation && Boolean(validSosRoute.estimatedPatientLocation);
            const patientPx =
              activePatientMarker &&
              Number.isFinite(activePatientMarker.x) &&
              Number.isFinite(activePatientMarker.y)
                ? geometry.toViewPixel({
                    x: activePatientMarker.x,
                    y: activePatientMarker.y,
                  })
                : null;
            const observationPx =
              validSosRoute.robotObservationLocation &&
              Number.isFinite(validSosRoute.robotObservationLocation.x) &&
              Number.isFinite(validSosRoute.robotObservationLocation.y)
                ? geometry.toViewPixel({
                    x: validSosRoute.robotObservationLocation.x,
                    y: validSosRoute.robotObservationLocation.y,
                  })
                : null;
            const approachPx =
              validSosRoute.robotApproach?.position &&
              Number.isFinite(validSosRoute.robotApproach.position.x) &&
              Number.isFinite(validSosRoute.robotApproach.position.y)
                ? geometry.toViewPixel({
                    x: validSosRoute.robotApproach.position.x,
                    y: validSosRoute.robotApproach.position.y,
                  })
                : null;
            const destMatchesObservation =
              Boolean(validSosRoute.robotObservationLocation) &&
              Number.isFinite(validSosRoute.destination?.x) &&
              Number.isFinite(validSosRoute.destination?.y) &&
              Math.abs(validSosRoute.destination.x - validSosRoute.robotObservationLocation!.x) < 1e-4 &&
              Math.abs(validSosRoute.destination.y - validSosRoute.robotObservationLocation!.y) < 1e-4;
            const isViewpointOnlyBasis =
              String(validSosRoute.destinationBasis || '').toUpperCase() === 'ROBOT_VIEWPOINT' ||
              (!validSosRoute.destinationBasis && destMatchesObservation && !patientPx);
            const showFallbackDestination = !patientPx && (!isViewpointOnlyBasis || !observationPx);
            const destPx =
              showFallbackDestination &&
              Number.isFinite(validSosRoute.destination?.x) &&
              Number.isFinite(validSosRoute.destination?.y)
                ? geometry.toViewPixel({
                    x: validSosRoute.destination.x,
                    y: validSosRoute.destination.y,
                  })
                : null;

            const markerR = Math.max(3.6, viewWidth / 62);
            const labelFont = Math.max(4.4, viewWidth / 44);
            const pillH = labelFont + 3.2;
            const originText = validSosRoute.origin?.label || 'Phòng trực SOS';
            const patientText =
              activePatientMarker?.label ||
              (isEstimatedPatient ? 'Vị trí người té (ước tính)' : 'Vị trí người té ngã');
            const obsText = validSosRoute.robotObservationLocation?.label || 'Robot lúc quan sát';
            const approachText =
              validSosRoute.robotApproach?.endpointName ||
              validSosRoute.robotApproach?.endpointCode ||
              'Điểm tiếp cận';
            const destText = isViewpointOnlyBasis
              ? 'Vị trí robot lúc quan sát'
              : validSosRoute.destination.label || 'Vị trí SOS đã ghi nhận';

            const originPillW = Math.max(originText.length * labelFont * 0.56 + 7, 36);
            const patientPillW = Math.max(patientText.length * labelFont * 0.56 + 7, 44);
            const obsPillW = Math.max(obsText.length * labelFont * 0.56 + 7, 42);
            const approachPillW = Math.max(approachText.length * labelFont * 0.56 + 7, 38);
            const destPillW = Math.max(destText.length * labelFont * 0.56 + 7, 44);

            // On short routes the two labels can cover the whole path. Keep the pins and legend.
            const targetPx = patientPx || destPx;
            const labelsOverlap = originPx && targetPx &&
              Math.abs(originPx.x - targetPx.x) < (originPillW + (patientPx ? patientPillW : destPillW)) / 2 &&
              Math.abs(originPx.y - targetPx.y) < 3 * markerR + 2 * pillH + 6;

            return (
              <G>
                {routePixelPoints.length >= 2 && (
                  <>
                    <Polyline
                      points={routePolyText}
                      fill="none"
                      stroke="rgba(255, 255, 255, 0.94)"
                      strokeWidth={Math.max(4.2, viewWidth / 58)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <Polyline
                      points={routePolyText}
                      fill="none"
                      stroke="#EA580C"
                      strokeWidth={Math.max(2.1, viewWidth / 105)}
                      strokeDasharray="4.2,2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {/* Điểm xuất phát: Phòng trực SOS */}
                {originPx && (
                  <>
                    <Circle
                      cx={originPx.x}
                      cy={originPx.y}
                      r={markerR * 1.5}
                      fill="rgba(5, 150, 105, 0.2)"
                    />
                    <Circle
                      cx={originPx.x}
                      cy={originPx.y}
                      r={markerR}
                      fill="#059669"
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(1.0, viewWidth / 190)}
                    />
                    {!labelsOverlap && <G>
                      <Rect
                        x={originPx.x - originPillW / 2}
                        y={originPx.y - markerR - pillH - 2}
                        width={originPillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill="rgba(6, 95, 70, 0.92)"
                        stroke="#A7F3D0"
                        strokeWidth={0.5}
                      />
                      <SvgText
                        x={originPx.x}
                        y={originPx.y - markerR - pillH * 0.5 + labelFont * 0.34 - 2}
                        textAnchor="middle"
                        fontSize={labelFont}
                        fontWeight="800"
                        fill="#FFFFFF"
                      >
                        {originText}
                      </SvgText>
                    </G>}
                  </>
                )}

                {/* Điểm tiếp cận đề xuất cho robot (1.2m - 2.0m có tầm nhìn thẳng) */}
                {approachPx && (
                  <>
                    <Circle
                      cx={approachPx.x}
                      cy={approachPx.y}
                      r={markerR * 0.9}
                      fill="#0284C7"
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(0.9, viewWidth / 200)}
                    />
                    <Rect
                      x={approachPx.x - approachPillW / 2}
                      y={approachPx.y - markerR - pillH - 1.5}
                      width={approachPillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill="rgba(3, 105, 161, 0.9)"
                      stroke="#BAE6FD"
                      strokeWidth={0.5}
                    />
                    <SvgText
                      x={approachPx.x}
                      y={approachPx.y - markerR - pillH * 0.5 + labelFont * 0.34 - 1.5}
                      textAnchor="middle"
                      fontSize={labelFont}
                      fontWeight="700"
                      fill="#FFFFFF"
                    >
                      {approachText}
                    </SvgText>
                  </>
                )}

                {/* Điểm robot lúc quan sát (Viewpoint) */}
                {observationPx && (
                  <>
                    <Circle
                      cx={observationPx.x}
                      cy={observationPx.y}
                      r={markerR * 1.5}
                      fill="rgba(217, 119, 6, 0.22)"
                    />
                    <Circle
                      cx={observationPx.x}
                      cy={observationPx.y}
                      r={markerR * 0.95}
                      fill="#D97706"
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(1.0, viewWidth / 190)}
                    />
                    <Rect
                      x={observationPx.x - obsPillW / 2}
                      y={observationPx.y - markerR - pillH - 2}
                      width={obsPillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill="rgba(180, 83, 9, 0.92)"
                      stroke="#FDE68A"
                      strokeWidth={0.5}
                    />
                    <SvgText
                      x={observationPx.x}
                      y={observationPx.y - markerR - pillH * 0.5 + labelFont * 0.34 - 2}
                      textAnchor="middle"
                      fontSize={labelFont}
                      fontWeight="800"
                      fill="#FFFFFF"
                    >
                      {obsText}
                    </SvgText>
                  </>
                )}

                {/* Ghim người nghi té ngã (RGB-D xác thực hoặc ước tính) */}
                {patientPx && (
                  <>
                    <Circle
                      cx={patientPx.x}
                      cy={patientPx.y}
                      r={markerR * 1.85}
                      fill={isEstimatedPatient ? 'rgba(225, 29, 72, 0.22)' : 'rgba(220, 38, 38, 0.24)'}
                      stroke={isEstimatedPatient ? '#FB7185' : undefined}
                      strokeWidth={isEstimatedPatient ? Math.max(0.8, viewWidth / 220) : undefined}
                      strokeDasharray={isEstimatedPatient ? '2.2,1.6' : undefined}
                    />
                    <Circle
                      cx={patientPx.x}
                      cy={patientPx.y}
                      r={markerR * 1.1}
                      fill={isEstimatedPatient ? '#E11D48' : '#DC2626'}
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(1.1, viewWidth / 180)}
                    />
                    <Circle
                      cx={patientPx.x}
                      cy={patientPx.y}
                      r={markerR * 0.38}
                      fill="#FFFFFF"
                    />
                    {!labelsOverlap && <G>
                      <Rect
                        x={patientPx.x - patientPillW / 2}
                        y={patientPx.y + markerR * 1.35 + 1.5}
                        width={patientPillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill={isEstimatedPatient ? 'rgba(159, 18, 57, 0.94)' : 'rgba(153, 27, 27, 0.94)'}
                        stroke="#FECACA"
                        strokeWidth={0.5}
                      />
                      <SvgText
                        x={patientPx.x}
                        y={patientPx.y + markerR * 1.35 + pillH * 0.5 + labelFont * 0.34 + 1.5}
                        textAnchor="middle"
                        fontSize={labelFont}
                        fontWeight="800"
                        fill="#FFFFFF"
                      >
                        {patientText}
                      </SvgText>
                    </G>}
                  </>
                )}

                {/* Điểm đích chung nếu không có riêng ghim người bệnh */}
                {destPx && (
                  <>
                    <Circle
                      cx={destPx.x}
                      cy={destPx.y}
                      r={markerR * 1.85}
                      fill={isViewpointOnlyBasis ? 'rgba(217, 119, 6, 0.24)' : 'rgba(220, 38, 38, 0.24)'}
                    />
                    <Circle
                      cx={destPx.x}
                      cy={destPx.y}
                      r={markerR * 1.1}
                      fill={isViewpointOnlyBasis ? '#D97706' : '#DC2626'}
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(1.1, viewWidth / 180)}
                    />
                    <Circle
                      cx={destPx.x}
                      cy={destPx.y}
                      r={markerR * 0.38}
                      fill="#FFFFFF"
                    />
                    {!labelsOverlap && <G>
                      <Rect
                        x={destPx.x - destPillW / 2}
                        y={destPx.y + markerR * 1.35 + 1.5}
                        width={destPillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill={isViewpointOnlyBasis ? 'rgba(180, 83, 9, 0.94)' : 'rgba(153, 27, 27, 0.94)'}
                        stroke={isViewpointOnlyBasis ? '#FDE68A' : '#FECACA'}
                        strokeWidth={0.5}
                      />
                      <SvgText
                        x={destPx.x}
                        y={destPx.y + markerR * 1.35 + pillH * 0.5 + labelFont * 0.34 + 1.5}
                        textAnchor="middle"
                        fontSize={labelFont}
                        fontWeight="800"
                        fill="#FFFFFF"
                      >
                        {destText}
                      </SvgText>
                    </G>}
                  </>
                )}
              </G>
            );
          })()}

          {/* Ghim số thứ tự điểm tuần tra (1, 2, 3...) — không nối đường thẳng xuyên tường khi chưa có quỹ đạo Nav2 */}
          {Array.isArray(patrolWaypoints) && patrolWaypoints.length > 0 && (() => {
            const pinR = Math.max(4.6, viewWidth / 44);
            const pinFont = Math.max(5.0, viewWidth / 52);
            return (
              <G>
                {patrolWaypoints.map((wp, idx) => {
                  if (!Number.isFinite(wp.xM) || !Number.isFinite(wp.yM)) return null;
                  const pt = geometry.toViewPixel({ x: wp.xM, y: wp.yM });
                  const st = wp.status || 'QUEUED';
                  const fillColor =
                    st === 'DONE'
                      ? '#10B981'
                      : st === 'RUNNING'
                      ? '#0284C7'
                      : st === 'PAUSED'
                      ? '#D97706'
                      : st === 'FAILED'
                      ? '#DC2626'
                      : st === 'CANCELLED'
                      ? '#64748B'
                      : '#0F172A';
                  return (
                    <G key={`patrol-wp-${wp.order}-${idx}`}>
                      {st === 'RUNNING' && (
                        <Circle
                          cx={pt.x}
                          cy={pt.y}
                          r={pinR * 1.75}
                          fill="rgba(2, 132, 199, 0.24)"
                        />
                      )}
                      <Circle
                        cx={pt.x}
                        cy={pt.y}
                        r={pinR}
                        fill={fillColor}
                        stroke="#FFFFFF"
                        strokeWidth={Math.max(1.0, viewWidth / 190)}
                      />
                      <SvgText
                        x={pt.x}
                        y={pt.y + pinFont * 0.34}
                        textAnchor="middle"
                        fontSize={pinFont}
                        fontWeight="800"
                        fill="#FFFFFF"
                      >
                        {st === 'DONE' ? '✓' : String(wp.order)}
                      </SvgText>
                    </G>
                  );
                })}
              </G>
            );
          })()}

          {/* 1c. Ghim cảnh báo xâm nhập vùng cấm (hoặc lịch sử xem lại) */}
          {(() => {
            if (!validRestrictedMarker) return null;
            let pinWorld: { x: number; y: number } | null = null;
            if (
              validRestrictedMarker.xM !== null &&
              validRestrictedMarker.yM !== null &&
              Number.isFinite(validRestrictedMarker.xM) &&
              Number.isFinite(validRestrictedMarker.yM)
            ) {
              pinWorld = { x: validRestrictedMarker.xM, y: validRestrictedMarker.yM };
            } else {
              const matchedZone = visibleZones.find(
                ({ zone }) =>
                  (validRestrictedMarker.zoneId &&
                    zone.zoneId === validRestrictedMarker.zoneId) ||
                  (!validRestrictedMarker.zoneId &&
                    validRestrictedMarker.zoneName &&
                    (zone.zoneName || '').trim().toLowerCase() ===
                      validRestrictedMarker.zoneName.trim().toLowerCase())
              );
              if (matchedZone && matchedZone.points.length > 0) {
                pinWorld = {
                  x:
                    matchedZone.points.reduce((sum, p) => sum + p.x, 0) /
                    matchedZone.points.length,
                  y:
                    matchedZone.points.reduce((sum, p) => sum + p.y, 0) /
                    matchedZone.points.length,
                };
              }
            }
            if (!pinWorld) return null;
            const pinPx = geometry.toViewPixel(pinWorld);
            const pinColor = validRestrictedMarker.isFalseAlarm ? '#D97706' : '#DC2626';
            const haloFill = validRestrictedMarker.isFalseAlarm
              ? 'rgba(217, 119, 6, 0.24)'
              : 'rgba(220, 38, 38, 0.24)';
            const pinRadius = Math.max(4.6, viewWidth / 52);
            const haloRadius = pinRadius * 2.1;
            const labelFont = Math.max(4.8, viewWidth / 46);
            const pillText = `${validRestrictedMarker.isFalseAlarm ? 'Báo nhầm' : 'Vùng cấm'} · ${validRestrictedMarker.zoneName}`;
            const pillW = Math.max(pillText.length * labelFont * 0.56 + 9, 32);
            const pillH = labelFont + 4.4;
            const pillY = pinPx.y - pinRadius - pillH - 3;

            return (
              <G key={`restricted-pin-${validRestrictedMarker.alertId}`}>
                <Circle
                  cx={pinPx.x}
                  cy={pinPx.y}
                  r={haloRadius}
                  fill={haloFill}
                  stroke={pinColor}
                  strokeWidth={Math.max(0.7, viewWidth / 290)}
                  strokeDasharray="2.5,2"
                />
                <Circle
                  cx={pinPx.x}
                  cy={pinPx.y}
                  r={pinRadius}
                  fill={pinColor}
                  stroke="#FFFFFF"
                  strokeWidth={Math.max(0.9, viewWidth / 240)}
                />
                <SvgText
                  x={pinPx.x}
                  y={pinPx.y + labelFont * 0.34}
                  textAnchor="middle"
                  fontSize={labelFont}
                  fontWeight="800"
                  fill="#FFFFFF"
                >
                  !
                </SvgText>
                <Rect
                  x={pinPx.x - pillW / 2}
                  y={pillY}
                  width={pillW}
                  height={pillH}
                  rx={pillH / 2}
                  fill={pinColor}
                  stroke="#FFFFFF"
                  strokeWidth={0.6}
                />
                <SvgText
                  x={pinPx.x}
                  y={pillY + pillH / 2 + labelFont * 0.32}
                  textAnchor="middle"
                  fontSize={labelFont}
                  fontWeight="800"
                  fill="#FFFFFF"
                >
                  {pillText}
                </SvgText>
              </G>
            );
          })()}

          {/* 2 + 4. Lớp động 60 FPS: Đường dẫn Nav2 (đã đi / còn lại / điểm đích) + Thân xe AMR trượt mượt */}
          <LiveRobotAndPathOverlay
            robotPose={validRobotPose}
            isPoseLive={isPoseLive}
            poseEpoch={poseEpoch}
            plannedPath={validPlannedPath}
            viewWidth={viewWidth}
            toViewPixel={geometry.toViewPixel}
            toViewHeadingRad={geometry.toViewHeadingRad}
          />

          {/* 3. Vùng chạm ẩn của các điểm dừng (Endpoints) — đặt trên cùng để luôn bấm được phòng/điểm đến */}
          {endpointsHitLayer}
        </Svg>

        {/* HUD 3 (Góc trên phải): Nút chuyển chế độ Filter lớp bản đồ */}
        <TouchableOpacity
          style={styles.ottoFilterBtn}
          onPress={cycleFilterMode}
          activeOpacity={0.8}
        >
          <Layers size={12} color="#38BDF8" />
          <Text style={styles.ottoFilterBtnText}>
            {filterMode === 'otto_cad'
              ? 'OTTO CAD'
              : filterMode === 'otto_dark'
              ? 'OTTO DARK'
              : 'RAW MAP'}
          </Text>
        </TouchableOpacity>

        {!hasPresentation && isLoadingImage && !naturalSize && !autoAlign && !imageFailed && (
          <View style={styles.loadingOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color="#2563EB" />
            <Text style={styles.loadingText}>Đang tải & căn chỉnh viền map...</Text>
          </View>
        )}

      </View>

      {!hasPresentation && imageFailed && (
        <View style={styles.warningBadge} pointerEvents="none">
          <Text style={styles.warningText}>
            Chưa có ảnh nền bản đồ. Kiểm tra vị trí trước khi di chuyển.
          </Text>
        </View>
      )}

      {/* Thanh chú thích tuyến SOS (chỉ hiện khi có tuyến SOS hợp lệ) */}
      {validSosRoute && (() => {
        const legendHasPatient = Boolean(validSosRoute.patientLocation);
        const legendHasEstimated = Boolean(validSosRoute.estimatedPatientLocation);
        const legendDestMatchesObs =
          Boolean(validSosRoute.robotObservationLocation) &&
          Number.isFinite(validSosRoute.destination?.x) &&
          Number.isFinite(validSosRoute.destination?.y) &&
          Math.abs(validSosRoute.destination.x - validSosRoute.robotObservationLocation!.x) < 1e-4 &&
          Math.abs(validSosRoute.destination.y - validSosRoute.robotObservationLocation!.y) < 1e-4;
        const legendIsViewpointOnly =
          String(validSosRoute.destinationBasis || '').toUpperCase() === 'ROBOT_VIEWPOINT' ||
          (!validSosRoute.destinationBasis && legendDestMatchesObs && !legendHasPatient && !legendHasEstimated);
        const legendHasPersonOrSosPin =
          legendHasPatient ||
          legendHasEstimated ||
          (!legendIsViewpointOnly &&
            Number.isFinite(validSosRoute.destination?.x) &&
            Number.isFinite(validSosRoute.destination?.y));
        if (
          validSosRoute.points.length < 2 &&
          !(!validSosRoute.isPreviewOnly && validSosRoute.origin) &&
          !validSosRoute.robotObservationLocation &&
          !legendHasPersonOrSosPin
        ) {
          return null;
        }
        return (
          <View style={styles.legendBar}>
            <View style={styles.legendRow}>
              {validSosRoute.points.length >= 2 && (
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: '#EA580C' }]} />
                  <Text style={styles.legendLabel}>Tuyến đi bộ SOS</Text>
                </View>
              )}
              {!validSosRoute.isPreviewOnly && validSosRoute.origin && (
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: '#059669' }]} />
                  <Text style={styles.legendLabel}>Phòng trực SOS</Text>
                </View>
              )}
              {validSosRoute.robotObservationLocation && (
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: '#D97706' }]} />
                  <Text style={styles.legendLabel}>Robot lúc quan sát</Text>
                </View>
              )}
              {legendHasPersonOrSosPin && (
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: legendHasEstimated && !legendHasPatient ? '#E11D48' : '#DC2626' }]} />
                  <Text style={styles.legendLabel}>
                    {legendHasPatient
                      ? 'Vị trí người té ngã'
                      : legendHasEstimated
                      ? 'Vị trí người té (ước tính)'
                      : 'Vị trí SOS'}
                  </Text>
                </View>
              )}
              {validRestrictedMarker && (
                <View style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendDot,
                      { backgroundColor: validRestrictedMarker.isFalseAlarm ? '#D97706' : '#DC2626' },
                    ]}
                  />
                  <Text style={styles.legendLabel}>
                    {validRestrictedMarker.isFalseAlarm
                      ? 'Vùng cấm (báo nhầm)'
                      : 'Vị trí xâm nhập vùng cấm'}
                  </Text>
                </View>
              )}
            </View>
          </View>
        );
      })()}

      {!validSosRoute && validRestrictedMarker && (
        <View style={styles.legendBar}>
          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendDot,
                  { backgroundColor: validRestrictedMarker.isFalseAlarm ? '#D97706' : '#DC2626' },
                ]}
              />
              <Text style={styles.legendLabel}>
                {validRestrictedMarker.isFalseAlarm
                  ? `Báo nhầm vùng cấm · ${validRestrictedMarker.zoneName}`
                  : `Vị trí xâm nhập vùng cấm · ${validRestrictedMarker.zoneName}`}
              </Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  outerWrapper: {
    width: '100%',
    backgroundColor: '#0F172A',
    overflow: 'hidden',
  },
  canvasContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  rotatedMapImage: {
    position: 'absolute',
  },
  fullSize: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  ottoCadTint: {
    backgroundColor: 'rgba(14, 116, 144, 0.07)',
  },
  ottoDarkTint: {
    backgroundColor: 'rgba(15, 23, 42, 0.24)',
  },
  gridBackground: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#CDCDCD',
  },
  ottoFilterBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4.5,
    borderRadius: 7,
    backgroundColor: 'rgba(15, 23, 42, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
  },
  ottoFilterBtnText: {
    color: '#E0F2FE',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(248, 250, 252, 0.82)',
  },
  loadingText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  warningBadge: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: 'rgba(254, 243, 199, 0.95)',
  },
  warningText: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  legendBar: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '600',
  },
});
