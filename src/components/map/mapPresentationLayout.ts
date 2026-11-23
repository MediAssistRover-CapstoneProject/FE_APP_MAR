import type { MapPresentationFeature } from '../../api/types';

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface PolygonInteriorBox {
  cx: number;
  cy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  innerWidth: number;
  innerHeight: number;
}

export interface RoomLabelLayout {
  featureId: string;
  endpointId?: string | null;
  roomId?: string | null;
  text: string;
  lines: string[];
  cx: number;
  cy: number;
  fontSize: number;
  lineHeight: number;
  plateWidth: number;
  plateHeight: number;
  plateX: number;
  plateY: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  interior: PolygonInteriorBox;
}

export interface PresentationWallRotationParams {
  features: MapPresentationFeature[];
  resolution: number;
  pixelHeight: number;
  baseRotationDeg?: number | null;
}

const STRUCTURAL_TYPES = new Set<string>(['ROOM', 'CORRIDOR', 'WALL', 'DOOR']);
const ROTATION_TYPES = new Set<string>(['WALL', 'ROOM', 'CORRIDOR']);

export function formatRoomDisplayLabel(rawLabel: string): string {
  const collapsed = String(rawLabel || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!collapsed) return '';

  const capitalized =
    collapsed.charAt(0).toUpperCase() + collapsed.slice(1);

  return capitalized.replace(
    /(^|[^a-zA-ZÀ-ỹ0-9])sos(?=$|[^a-zA-ZÀ-ỹ0-9])/gi,
    '$1SOS'
  );
}

function foldAngleMod90(deg: number): number {
  return ((((deg + 45) % 90) + 90) % 90) - 45;
}

function circularDiffMod90(a: number, b: number): number {
  return ((((a - b + 45) % 90) + 90) % 90) - 45;
}

/**
 * Tự động phát hiện góc nghiêng tổng thể của tường trong bản vẽ presentation (JSON vector)
 * bằng chế độ histogram có trọng số theo chiều dài cạnh (bỏ qua các tường vát chéo có chủ đích).
 */
export function computePresentationWallRotationDeg({
  features,
  resolution,
  pixelHeight,
  baseRotationDeg,
}: PresentationWallRotationParams): number {
  const baseDeg =
    typeof baseRotationDeg === 'number' && Number.isFinite(baseRotationDeg)
      ? baseRotationDeg
      : 0;
  if (!Array.isArray(features) || features.length === 0) {
    return baseDeg;
  }

  const safeRes = Math.max(Number(resolution) || 0.05, 0.000001);
  const safeH = Math.max(Number(pixelHeight) || 1, 1);
  const baseRad = (baseDeg * Math.PI) / 180;
  const cosB = Math.cos(baseRad);
  const sinB = Math.sin(baseRad);

  const rotateUv = (xM: number, yM: number): LayoutPoint => {
    const u = xM / safeRes;
    const v = safeH - yM / safeRes;
    return {
      x: cosB * u - sinB * v,
      y: sinB * u + cosB * v,
    };
  };

  const segments: Array<{ folded: number; weight: number }> = [];

  for (const feature of features) {
    if (!feature || !ROTATION_TYPES.has(feature.type)) continue;
    const pts = feature.points;
    if (!Array.isArray(pts) || pts.length < 2) continue;

    const projected = pts.map((pt) => rotateUv(Number(pt.x) || 0, Number(pt.y) || 0));
    const isClosed =
      (feature.type === 'ROOM' || feature.type === 'CORRIDOR') && projected.length >= 3;
    const edgeCount = isClosed ? projected.length : projected.length - 1;
    const typeWeight = feature.type === 'WALL' ? 1.5 : 1.0;

    for (let i = 0; i < edgeCount; i++) {
      const p1 = projected[i];
      const p2 = projected[(i + 1) % projected.length];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 4) continue;

      const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      segments.push({
        folded: foldAngleMod90(deg),
        weight: len * typeWeight,
      });
    }
  }

  if (segments.length === 0) {
    return baseDeg;
  }

  let peakDeg = 0;
  let bestScore = -1;
  for (let cand = -45; cand < 45; cand += 0.25) {
    let score = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const dist = Math.abs(circularDiffMod90(seg.folded, cand));
      if (dist <= 1.5) {
        score += seg.weight * (1 - dist / 2.25);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      peakDeg = cand;
    }
  }

  let sumDiff = 0;
  let sumWeight = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const diff = circularDiffMod90(seg.folded, peakDeg);
    if (Math.abs(diff) <= 6) {
      sumDiff += diff * seg.weight;
      sumWeight += seg.weight;
    }
  }

  const residualTiltDeg =
    sumWeight > 0 ? circularDiffMod90(peakDeg + sumDiff / sumWeight, 0) : 0;

  return baseDeg - residualTiltDeg;
}

interface VertexRef {
  featureIndex: number;
  pointIndex: number;
  x: number;
  y: number;
}

interface SegmentInfo {
  nodeA: number;
  nodeB: number;
  featureType: string;
  length: number;
  angleFromHoriz: number;
}

/**
 * Chỉnh thẳng các cạnh gần ngang / gần dọc của phòng, hành lang, tường và cửa thành góc vuông 90°
 * đồng thời giữ nguyên tường vát chéo có chủ đích và hàn kín các góc chung.
 */
export function rectifyPresentationFeatures(
  features: MapPresentationFeature[],
  projectPoint: (point: LayoutPoint) => LayoutPoint
): MapPresentationFeature[] {
  if (!Array.isArray(features) || features.length === 0) {
    return [];
  }

  const projectedPointsPerFeature: LayoutPoint[][] = features.map((feature) =>
    (feature.points || []).map((pt) => projectPoint({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 }))
  );

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const vertices: VertexRef[] = [];
  const featureVertexIndices: number[][] = features.map(() => []);

  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const feature = features[fIdx];
    const pts = projectedPointsPerFeature[fIdx];
    for (let pIdx = 0; pIdx < pts.length; pIdx++) {
      const pt = pts[pIdx];
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;

      if (STRUCTURAL_TYPES.has(feature.type)) {
        const vIdx = vertices.length;
        vertices.push({ featureIndex: fIdx, pointIndex: pIdx, x: pt.x, y: pt.y });
        featureVertexIndices[fIdx].push(vIdx);
      } else {
        featureVertexIndices[fIdx].push(-1);
      }
    }
  }

  if (vertices.length === 0 || !Number.isFinite(minX)) {
    return features.map((feature, fIdx) => ({
      ...feature,
      points: projectedPointsPerFeature[fIdx],
    }));
  }

  const mapSpan = Math.max(10, Math.hypot(maxX - minX, maxY - minY));
  const weldTol = Math.max(2.2, mapSpan * 0.011);
  const collinearTol = Math.max(3.5, mapSpan * 0.015);

  // Union-Find cho vertex welding, không tự sáp nhập 2 đỉnh khác nhau trong cùng 1 feature
  // ngoại trừ đỉnh đóng vòng cuối == đỉnh đầu của ROOM/CORRIDOR.
  const parent = new Int32Array(vertices.length);
  const compFeatures: Array<Set<number>> = new Array(vertices.length);
  for (let i = 0; i < vertices.length; i++) {
    parent[i] = i;
    compFeatures[i] = new Set([vertices[i].featureIndex]);
  }

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  // Gộp đỉnh đóng vòng cuối với đỉnh đầu nếu trùng nhau
  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const fType = features[fIdx].type;
    if (fType !== 'ROOM' && fType !== 'CORRIDOR') continue;
    const vList = featureVertexIndices[fIdx];
    if (vList.length >= 4) {
      const firstV = vList[0];
      const lastV = vList[vList.length - 1];
      const d = Math.hypot(vertices[firstV].x - vertices[lastV].x, vertices[firstV].y - vertices[lastV].y);
      if (d <= weldTol) {
        parent[lastV] = firstV;
      }
    }
  }

  // Hàn đỉnh lân cận giữa các feature khác nhau theo thứ tự khoảng cách tăng dần
  const closePairs: Array<{ a: number; b: number; dist: number }> = [];
  for (let i = 0; i < vertices.length; i++) {
    const va = vertices[i];
    for (let j = i + 1; j < vertices.length; j++) {
      const vb = vertices[j];
      if (va.featureIndex === vb.featureIndex) continue;
      const d = Math.hypot(va.x - vb.x, va.y - vb.y);
      if (d <= weldTol) {
        closePairs.push({ a: i, b: j, dist: d });
      }
    }
  }
  closePairs.sort((p1, p2) => p1.dist - p2.dist);

  for (let k = 0; k < closePairs.length; k++) {
    const { a, b } = closePairs[k];
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) continue;

    // Không cho 2 đỉnh phân biệt của cùng 1 feature rơi vào 1 cụm
    let conflict = false;
    const setA = compFeatures[ra];
    const setB = compFeatures[rb];
    for (const fid of setA) {
      if (setB.has(fid)) {
        conflict = true;
        break;
      }
    }
    if (conflict) continue;

    parent[rb] = ra;
    for (const fid of setB) {
      setA.add(fid);
    }
  }

  // Tạo mảng nodes từ các cụm đã hàn
  const rootToNode = new Map<number, number>();
  const nodes: Array<{ x: number; y: number; count: number }> = [];
  const vertexNode = new Int32Array(vertices.length);

  for (let i = 0; i < vertices.length; i++) {
    const r = find(i);
    let nIdx = rootToNode.get(r);
    if (nIdx === undefined) {
      nIdx = nodes.length;
      rootToNode.set(r, nIdx);
      nodes.push({ x: 0, y: 0, count: 0 });
    }
    vertexNode[i] = nIdx;
    nodes[nIdx].x += vertices[i].x;
    nodes[nIdx].y += vertices[i].y;
    nodes[nIdx].count += 1;
  }

  for (let n = 0; n < nodes.length; n++) {
    if (nodes[n].count > 0) {
      nodes[n].x /= nodes[n].count;
      nodes[n].y /= nodes[n].count;
    }
  }

  // Thu thập cạnh cấu trúc
  const segments: SegmentInfo[] = [];
  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const feature = features[fIdx];
    if (!STRUCTURAL_TYPES.has(feature.type)) continue;
    const vList = featureVertexIndices[fIdx];
    if (vList.length < 2) continue;

    const isPolygon = (feature.type === 'ROOM' || feature.type === 'CORRIDOR') && vList.length >= 3;
    const count = isPolygon ? vList.length : vList.length - 1;

    for (let i = 0; i < count; i++) {
      const va = vList[i];
      const vb = vList[(i + 1) % vList.length];
      const na = vertexNode[va];
      const nb = vertexNode[vb];
      if (na === nb) continue;

      const dx = nodes[nb].x - nodes[na].x;
      const dy = nodes[nb].y - nodes[na].y;
      const length = Math.hypot(dx, dy);
      if (length < 3.5) continue;

      const angleFromHoriz = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
      segments.push({
        nodeA: na,
        nodeB: nb,
        featureType: feature.type,
        length,
        angleFromHoriz,
      });
    }
  }

  // Helper gom nhóm thành phần liên thông theo trục ngang (Y) hoặc trục dọc (X)
  const alignAxis = (
    axis: 'x' | 'y',
    matchingSegs: SegmentInfo[]
  ): number[] => {
    const ufParent = new Int32Array(nodes.length);
    for (let i = 0; i < nodes.length; i++) ufParent[i] = i;

    const findComp = (u: number): number => {
      while (ufParent[u] !== u) {
        ufParent[u] = ufParent[ufParent[u]];
        u = ufParent[u];
      }
      return u;
    };

    for (let i = 0; i < matchingSegs.length; i++) {
      const ra = findComp(matchingSegs[i].nodeA);
      const rb = findComp(matchingSegs[i].nodeB);
      if (ra !== rb) ufParent[rb] = ra;
    }

    const compNodesMap = new Map<number, number[]>();
    const compWeightMap = new Map<number, { sumVal: number; sumW: number }>();

    for (let i = 0; i < matchingSegs.length; i++) {
      const seg = matchingSegs[i];
      const r = findComp(seg.nodeA);
      const avgVal = (nodes[seg.nodeA][axis] + nodes[seg.nodeB][axis]) * 0.5;
      const cur = compWeightMap.get(r) || { sumVal: 0, sumW: 0 };
      cur.sumVal += avgVal * seg.length;
      cur.sumW += seg.length;
      compWeightMap.set(r, cur);
    }

    for (let n = 0; n < nodes.length; n++) {
      const r = findComp(n);
      if (!compWeightMap.has(r)) continue;
      const list = compNodesMap.get(r) || [];
      list.push(n);
      compNodesMap.set(r, list);
    }

    const components = Array.from(compWeightMap.entries())
      .map(([root, stats]) => ({
        root,
        mean: stats.sumW > 0 ? stats.sumVal / stats.sumW : nodes[root][axis],
        weight: stats.sumW,
        nodeIds: compNodesMap.get(root) || [],
      }))
      .sort((a, b) => a.mean - b.mean);

    const alignedLines: number[] = [];
    let i = 0;
    while (i < components.length) {
      let sumVal = components[i].mean * components[i].weight;
      let sumW = components[i].weight;
      const clusterNodes = [...components[i].nodeIds];
      let j = i + 1;

      while (j < components.length) {
        const clusterMean = sumVal / Math.max(sumW, 1e-6);
        if (Math.abs(components[j].mean - clusterMean) <= collinearTol) {
          sumVal += components[j].mean * components[j].weight;
          sumW += components[j].weight;
          clusterNodes.push(...components[j].nodeIds);
          j += 1;
        } else {
          break;
        }
      }

      const finalCoord = sumVal / Math.max(sumW, 1e-6);
      alignedLines.push(finalCoord);
      for (let k = 0; k < clusterNodes.length; k++) {
        nodes[clusterNodes[k]][axis] = finalCoord;
      }

      i = j;
    }

    return alignedLines;
  };

  const hSegs = segments.filter((s) => s.angleFromHoriz <= 11);
  const vSegs = segments.filter((s) => s.angleFromHoriz >= 79);

  const hLines = alignAxis('y', hSegs);
  const vLines = alignAxis('x', vSegs);

  // Ghi nhận các node thuộc ROOM hoặc CORRIDOR để không làm lệch phòng khi hít DOOR/WALL
  const roomNodeSet = new Set<number>();
  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const fType = features[fIdx].type;
    if (fType !== 'ROOM' && fType !== 'CORRIDOR') continue;
    const vList = featureVertexIndices[fIdx];
    for (let k = 0; k < vList.length; k++) {
      if (vList[k] >= 0) roomNodeSet.add(vertexNode[vList[k]]);
    }
  }

  // Hít các đoạn DOOR / WALL nằm gần đường tường ngang/dọc đã căn thẳng vào đúng mép tường
  const snapThreshold = collinearTol * 1.2;
  const findNearestLine = (val: number, lines: number[]): number | null => {
    let best: number | null = null;
    let bestDist = snapThreshold;
    for (let k = 0; k < lines.length; k++) {
      const d = Math.abs(lines[k] - val);
      if (d <= bestDist) {
        bestDist = d;
        best = lines[k];
      }
    }
    return best;
  };

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.featureType !== 'DOOR' && seg.featureType !== 'WALL') continue;

    if (seg.angleFromHoriz <= 14) {
      const midY = (nodes[seg.nodeA].y + nodes[seg.nodeB].y) * 0.5;
      const targetY = findNearestLine(midY, hLines);
      if (targetY !== null) {
        if (seg.featureType === 'DOOR' || !roomNodeSet.has(seg.nodeA)) {
          nodes[seg.nodeA].y = targetY;
        }
        if (seg.featureType === 'DOOR' || !roomNodeSet.has(seg.nodeB)) {
          nodes[seg.nodeB].y = targetY;
        }
      }
    } else if (seg.angleFromHoriz >= 76) {
      const midX = (nodes[seg.nodeA].x + nodes[seg.nodeB].x) * 0.5;
      const targetX = findNearestLine(midX, vLines);
      if (targetX !== null) {
        if (seg.featureType === 'DOOR' || !roomNodeSet.has(seg.nodeA)) {
          nodes[seg.nodeA].x = targetX;
        }
        if (seg.featureType === 'DOOR' || !roomNodeSet.has(seg.nodeB)) {
          nodes[seg.nodeB].x = targetX;
        }
      }
    }
  }

  // Xuất lại features với tọa độ đã chỉnh thẳng
  return features.map((feature, fIdx) => {
    if (!STRUCTURAL_TYPES.has(feature.type)) {
      return {
        ...feature,
        points: projectedPointsPerFeature[fIdx].map((pt) => ({ x: pt.x, y: pt.y })),
      };
    }

    const vList = featureVertexIndices[fIdx];
    const nextPoints = vList.map((vIdx, idx) => {
      if (vIdx >= 0) {
        const node = nodes[vertexNode[vIdx]];
        return { x: node.x, y: node.y };
      }
      return projectedPointsPerFeature[fIdx][idx];
    });

    return {
      ...feature,
      points: nextPoints,
    };
  });
}

function scanlineHorizontalIntervals(pts: LayoutPoint[], scanY: number): Array<[number, number]> {
  const xs: number[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    if (Math.abs(p2.y - p1.y) < 1e-6) continue;
    if ((p1.y <= scanY && p2.y > scanY) || (p2.y <= scanY && p1.y > scanY)) {
      const ix = p1.x + ((scanY - p1.y) * (p2.x - p1.x)) / (p2.y - p1.y);
      if (Number.isFinite(ix)) xs.push(ix);
    }
  }
  xs.sort((a, b) => a - b);
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] > xs[i]) {
      intervals.push([xs[i], xs[i + 1]]);
    }
  }
  return intervals;
}

function scanlineVerticalIntervals(pts: LayoutPoint[], scanX: number): Array<[number, number]> {
  const swapped = pts.map((p) => ({ x: p.y, y: p.x }));
  return scanlineHorizontalIntervals(swapped, scanX);
}

function intersectThreeIntervalLists(
  aList: Array<[number, number]>,
  bList: Array<[number, number]>,
  cList: Array<[number, number]>
): [number, number] | null {
  let best: [number, number] | null = null;
  let bestWidth = 0;

  for (let i = 0; i < aList.length; i++) {
    for (let j = 0; j < bList.length; j++) {
      const lo2 = Math.max(aList[i][0], bList[j][0]);
      const hi2 = Math.min(aList[i][1], bList[j][1]);
      if (hi2 <= lo2) continue;

      for (let k = 0; k < cList.length; k++) {
        const lo3 = Math.max(lo2, cList[k][0]);
        const hi3 = Math.min(hi2, cList[k][1]);
        const w = hi3 - lo3;
        if (w > bestWidth) {
          bestWidth = w;
          best = [lo3, hi3];
        }
      }
    }
  }
  return best;
}

/**
 * Tìm vùng an toàn bên trong polygon (hoạt động chuẩn cho cả phòng hình chữ nhật và phòng vát góc / hình chữ L).
 */
export function computePolygonInteriorBox(points: LayoutPoint[]): PolygonInteriorBox {
  const raw = Array.isArray(points) ? points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
  if (raw.length === 0) {
    return { cx: 0, cy: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, innerWidth: 10, innerHeight: 10 };
  }

  // Bỏ đỉnh lặp cuối nếu trùng đỉnh đầu
  const pts =
    raw.length >= 4 &&
    Math.hypot(raw[0].x - raw[raw.length - 1].x, raw[0].y - raw[raw.length - 1].y) < 1e-4
      ? raw.slice(0, -1)
      : raw;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].x < minX) minX = pts[i].x;
    if (pts[i].x > maxX) maxX = pts[i].x;
    if (pts[i].y < minY) minY = pts[i].y;
    if (pts[i].y > maxY) maxY = pts[i].y;
  }

  const boxW = Math.max(1, maxX - minX);
  const boxH = Math.max(1, maxY - minY);
  const midY = (minY + maxY) * 0.5;

  if (pts.length < 3) {
    return {
      cx: (minX + maxX) * 0.5,
      cy: midY,
      minX,
      maxX,
      minY,
      maxY,
      innerWidth: boxW,
      innerHeight: boxH,
    };
  }

  let bestScore = -1;
  let bestCx = (minX + maxX) * 0.5;
  let bestCy = midY;
  let bestLeft = minX;
  let bestRight = maxX;
  let bestWidth = boxW;

  const bandH = boxH * 0.16;
  const steps = 9;
  for (let s = 0; s < steps; s++) {
    const frac = 0.28 + (s / (steps - 1)) * (0.72 - 0.28);
    const cy = minY + frac * boxH;

    let interval = intersectThreeIntervalLists(
      scanlineHorizontalIntervals(pts, cy - bandH),
      scanlineHorizontalIntervals(pts, cy),
      scanlineHorizontalIntervals(pts, cy + bandH)
    );

    if (!interval) {
      const centerList = scanlineHorizontalIntervals(pts, cy);
      if (centerList.length > 0) {
        interval = centerList.reduce((prev, cur) =>
          cur[1] - cur[0] > prev[1] - prev[0] ? cur : prev
        );
      }
    }

    if (!interval) continue;
    const width = interval[1] - interval[0];
    if (width <= 0) continue;

    const score = width * (1 - (0.18 * Math.abs(cy - midY)) / (boxH * 0.5 || 1));
    if (score > bestScore) {
      bestScore = score;
      bestLeft = interval[0];
      bestRight = interval[1];
      bestCx = (bestLeft + bestRight) * 0.5;
      bestCy = cy;
      bestWidth = width;
    }
  }

  // Đo chiều cao nội tại tại bestCx để phòng bị vát không bị tràn theo chiều dọc
  let bestTop = minY;
  let bestBottom = maxY;
  let bestHeight = boxH;
  const vIntervals = scanlineVerticalIntervals(pts, bestCx);
  const matchingV =
    vIntervals.find(([top, bot]) => bestCy >= top - 0.5 && bestCy <= bot + 0.5) ||
    (vIntervals.length > 0
      ? vIntervals.reduce((prev, cur) => (cur[1] - cur[0] > prev[1] - prev[0] ? cur : prev))
      : null);
  if (matchingV && matchingV[1] > matchingV[0]) {
    bestTop = matchingV[0];
    bestBottom = matchingV[1];
    bestHeight = bestBottom - bestTop;
    bestCy = Math.max(bestTop + bestHeight * 0.22, Math.min(bestBottom - bestHeight * 0.22, (bestTop + bestBottom) * 0.5));
  }

  return {
    cx: bestCx,
    cy: bestCy,
    minX: bestLeft,
    maxX: bestRight,
    minY: bestTop,
    maxY: bestBottom,
    innerWidth: Math.max(4, bestWidth),
    innerHeight: Math.max(4, bestHeight),
  };
}

function estimateVisualChars(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === ' ') {
      count += 0.55;
    } else if ('ijlIíìỉĩị1|.,:;!'.includes(ch)) {
      count += 0.62;
    } else if (
      ch === ch.toUpperCase() &&
      ch !== ch.toLowerCase()
    ) {
      count += 1.08;
    } else if ('mwMWđĐưƯơƠ'.includes(ch)) {
      count += 1.08;
    } else {
      count += 0.96;
    }
  }
  return Math.max(1, count);
}

function generateLinePartitions(words: string[]): string[][] {
  const candidates: string[][] = [];
  if (words.length === 0) return candidates;

  candidates.push([words.join(' ')]);

  if (words.length >= 2) {
    for (let i = 1; i < words.length; i++) {
      candidates.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
    }
  }

  if (words.length >= 3) {
    for (let i = 1; i < words.length - 1; i++) {
      for (let j = i + 1; j < words.length; j++) {
        candidates.push([
          words.slice(0, i).join(' '),
          words.slice(i, j).join(' '),
          words.slice(j).join(' '),
        ]);
      }
    }
  }

  return candidates;
}

function createLayoutItem(params: {
  featureId: string;
  endpointId?: string | null;
  roomId?: string | null;
  text: string;
  lines: string[];
  cx: number;
  cy: number;
  fontSize: number;
  interior: PolygonInteriorBox;
}): RoomLabelLayout {
  const { featureId, endpointId, roomId, text, lines, fontSize, interior } = params;
  const maxLineChars = Math.max(...lines.map(estimateVisualChars));
  const lineHeight = fontSize * 1.22;
  const textWidth = maxLineChars * 0.58 * fontSize;
  const textHeight = lines.length * lineHeight;
  const hPad = Math.max(fontSize * 0.72, Math.min(4.4, fontSize * 0.92));
  const vPad = Math.max(fontSize * 0.45, Math.min(2.6, fontSize * 0.56));
  const plateWidth = textWidth + hPad;
  const plateHeight = textHeight + vPad;

  // Giữ hộp nhãn nằm gọn trong phạm vi nội thất phòng nếu kích thước cho phép
  let cx = params.cx;
  let cy = params.cy;
  if (plateWidth <= interior.innerWidth - 1.2) {
    const halfW = plateWidth * 0.5 + 0.6;
    cx = Math.max(interior.minX + halfW, Math.min(interior.maxX - halfW, cx));
  }
  if (plateHeight <= interior.innerHeight - 1.2) {
    const halfH = plateHeight * 0.5 + 0.6;
    cy = Math.max(interior.minY + halfH, Math.min(interior.maxY - halfH, cy));
  }

  const plateX = cx - plateWidth * 0.5;
  const plateY = cy - plateHeight * 0.5;

  return {
    featureId,
    endpointId,
    roomId,
    text,
    lines,
    cx,
    cy,
    fontSize,
    lineHeight,
    plateWidth,
    plateHeight,
    plateX,
    plateY,
    bounds: {
      minX: plateX,
      maxX: plateX + plateWidth,
      minY: plateY,
      maxY: plateY + plateHeight,
    },
    interior,
  };
}

/**
 * Chia dòng (1-3 dòng), tự căn cỡ chữ vừa lòng phòng và giải quyết triệt để va chạm giữa mọi nhãn tên phòng.
 */
export function layoutPresentationRoomLabels(
  rectifiedFeatures: MapPresentationFeature[],
  viewWidth: number,
  _viewHeight: number
): RoomLabelLayout[] {
  if (!Array.isArray(rectifiedFeatures) || rectifiedFeatures.length === 0) {
    return [];
  }

  const minFont = Math.max(3.6, viewWidth / 72);
  const maxFont = Math.min(8.2, Math.max(5.4, viewWidth / 34));

  const layouts: RoomLabelLayout[] = [];

  for (let i = 0; i < rectifiedFeatures.length; i++) {
    const feature = rectifiedFeatures[i];
    if (!feature || feature.type !== 'ROOM') continue;
    const rawName = feature.label || feature.roomName || '';
    const displayText = formatRoomDisplayLabel(rawName);
    if (!displayText) continue;

    const pts = (feature.points || []).filter(
      (pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y)
    );
    if (pts.length < 3) continue;

    const interior = computePolygonInteriorBox(pts);
    const safeW = Math.max(8, interior.innerWidth - Math.max(3.0, interior.innerWidth * 0.12));
    const safeH = Math.max(8, interior.innerHeight - Math.max(2.6, interior.innerHeight * 0.14));

    const words = displayText.split(/\s+/).filter(Boolean);
    const partitions = generateLinePartitions(words);
    const startsWithPhong = /^phòng\s+/i.test(displayText);

    // Đánh giá phương án 1 dòng để áp dụng quy tắc ưu tiên xuống 2 dòng khi tên phòng dài
    const singleLineChars = estimateVisualChars(words.join(' '));
    const singleLineFont = Math.max(
      2.2,
      Math.min(
        maxFont,
        safeW / Math.max(1, singleLineChars * 0.58 + 0.92),
        safeH / (1.22 + 0.56)
      )
    );
    const singleLineWidth =
      singleLineChars * 0.58 * singleLineFont + Math.min(4.4, singleLineFont * 0.92);
    const preferTwoLinesOverOne =
      startsWithPhong && words.length >= 2 && singleLineWidth > safeW * 0.82;

    let bestLines = partitions[0];
    let bestFont = singleLineFont;
    let bestScore = -Infinity;

    for (let p = 0; p < partitions.length; p++) {
      const lines = partitions[p];
      const lineChars = lines.map(estimateVisualChars);
      const maxChars = Math.max(...lineChars);
      const minChars = Math.min(...lineChars);

      const rawFitFontW = safeW / Math.max(1, maxChars * 0.58 + 0.92);
      const rawFitFontH = safeH / Math.max(1, lines.length * 1.22 + 0.56);
      const rawFitFont = Math.min(maxFont, rawFitFontW, rawFitFontH);
      const fontSize = Math.max(2.2, rawFitFont);

      // Tính điểm dựa trên kích thước thực sự vừa khít trước khi kẹp ngưỡng tối thiểu
      let score = rawFitFont * 12;
      if (rawFitFont < minFont) {
        score -= (minFont - rawFitFont) * 14;
      }
      const estPlateW =
        maxChars * 0.58 * fontSize + Math.max(fontSize * 0.72, Math.min(4.4, fontSize * 0.92));
      if (estPlateW > safeW) {
        score -= (estPlateW - safeW) * 8;
      }

      // Ưu tiên tách "Phòng ..." sang 2 dòng thay vì dồn 1 dòng chật sát tường
      if (preferTwoLinesOverOne && lines.length === 1) {
        score -= 6.5;
      } else {
        // Khi đạt cùng cỡ chữ tối đa, ưu tiên ít dòng hơn
        score -= (lines.length - 1) * 1.4;
      }

      // Khuyến khích cân đối độ dài giữa các dòng
      if (lines.length >= 2) {
        const imbalance = maxChars - minChars;
        score -= imbalance * 0.25;
        if (startsWithPhong && /^phòng$/i.test(lines[0])) {
          score += 0.6;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestLines = lines;
        bestFont = fontSize;
      }
    }

    layouts.push(
      createLayoutItem({
        featureId: feature.id,
        endpointId: feature.endpointId,
        roomId: feature.roomId,
        text: displayText,
        lines: bestLines,
        cx: interior.cx,
        cy: interior.cy,
        fontSize: bestFont,
        interior,
      })
    );
  }

  // Giải quyết va chạm giữa các hộp nhãn bằng tối đa 6 lượt dịch chuyển + thu nhỏ có kiểm soát
  const safetyGap = 1.4;
  for (let pass = 0; pass < 6; pass++) {
    let hadCollision = false;

    for (let i = 0; i < layouts.length; i++) {
      for (let j = i + 1; j < layouts.length; j++) {
        let a = layouts[i];
        let b = layouts[j];

        const overlapX =
          Math.min(a.bounds.maxX, b.bounds.maxX) - Math.max(a.bounds.minX, b.bounds.minX) + safetyGap;
        const overlapY =
          Math.min(a.bounds.maxY, b.bounds.maxY) - Math.max(a.bounds.minY, b.bounds.minY) + safetyGap;

        if (overlapX <= 0 || overlapY <= 0) continue;
        hadCollision = true;

        // 1. Thử dịch chuyển trong giới hạn từng phòng trước
        const maxShiftAX = Math.max(0, (a.interior.innerWidth - a.plateWidth) * 0.45);
        const maxShiftBX = Math.max(0, (b.interior.innerWidth - b.plateWidth) * 0.45);
        const maxShiftAY = Math.max(0, (a.interior.innerHeight - a.plateHeight) * 0.45);
        const maxShiftBY = Math.max(0, (b.interior.innerHeight - b.plateHeight) * 0.45);

        const dirX = a.cx <= b.cx ? -1 : 1;
        const dirY = a.cy <= b.cy ? -1 : 1;

        if (overlapX <= overlapY || maxShiftAX + maxShiftBX >= overlapX) {
          const need = overlapX * 0.5 + 0.2;
          const nextAx = a.cx + dirX * Math.min(need, maxShiftAX);
          const nextBx = b.cx - dirX * Math.min(need, maxShiftBX);
          a = createLayoutItem({ ...a, cx: nextAx });
          b = createLayoutItem({ ...b, cx: nextBx });
        } else {
          const need = overlapY * 0.5 + 0.2;
          const nextAy = a.cy + dirY * Math.min(need, maxShiftAY);
          const nextBy = b.cy - dirY * Math.min(need, maxShiftBY);
          a = createLayoutItem({ ...a, cy: nextAy });
          b = createLayoutItem({ ...b, cy: nextBy });
        }

        // 2. Nếu vẫn còn giao nhau sau dịch chuyển -> thu nhỏ cả hai nhãn theo tỷ lệ phần đè
        const postOverlapX =
          Math.min(a.bounds.maxX, b.bounds.maxX) - Math.max(a.bounds.minX, b.bounds.minX) + safetyGap;
        const postOverlapY =
          Math.min(a.bounds.maxY, b.bounds.maxY) - Math.max(a.bounds.minY, b.bounds.minY) + safetyGap;

        if (postOverlapX > 0 && postOverlapY > 0) {
          const dx = Math.abs(b.cx - a.cx);
          const dy = Math.abs(b.cy - a.cy);
          const totalW = (a.plateWidth + b.plateWidth) * 0.5;
          const totalH = (a.plateHeight + b.plateHeight) * 0.5;

          const scaleX = totalW > 0 ? Math.max(0.25, (dx - safetyGap) / totalW) : 0.85;
          const scaleY = totalH > 0 ? Math.max(0.25, (dy - safetyGap) / totalH) : 0.85;
          const chosenScale =
            dx >= dy
              ? Math.min(0.92, scaleX)
              : Math.min(0.92, scaleY);

          a = createLayoutItem({
            ...a,
            fontSize: Math.max(1.4, a.fontSize * chosenScale),
          });
          b = createLayoutItem({
            ...b,
            fontSize: Math.max(1.4, b.fontSize * chosenScale),
          });
        }

        layouts[i] = a;
        layouts[j] = b;
      }
    }

    if (!hadCollision) break;
  }

  return layouts;
}
