const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relativePath) {
  const fullPath = path.resolve(__dirname, '..', relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = (id) => {
    throw new Error(`Unexpected runtime require("${id}") in ${relativePath}`);
  };
  new Function('module', 'exports', 'require', transpiled)(mod, mod.exports, req);
  return mod.exports;
}

const layoutMod = loadTsModule('src/components/map/mapPresentationLayout.ts');

function buildTiltedHospitalPresentation(tiltDeg = 3.8) {
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const centerX = 6.5;
  const centerY = 6.0;

  // Quay xuôi chiều theo hệ toạ độ màn hình (y hướng lên trong presentation, v = H - y/res quay +tiltDeg)
  const rotM = (x, y) => {
    const dx = x - centerX;
    const dy = y - centerY;
    // Muốn trong màn hình (v xuống dưới) bị nghiêng +tiltDeg, suy ra (rx, -ry) quay +tiltDeg
    const rx = cos * dx + sin * dy;
    const ry = -sin * dx + cos * dy;
    return { x: Number((centerX + rx).toFixed(3)), y: Number((centerY + ry).toFixed(3)) };
  };

  // Bản đồ ~13m x 12m (0.05 m/px => ~260 x 240 px), 11 phòng với méo click tay nhẹ
  const rawRooms = [
    // Hàng trên (y: 9.0 -> 11.4), Phòng x quang vát góc dưới-phải
    {
      id: 'r-xquang',
      label: 'Phòng x quang',
      color: '#EA580C',
      pts: [
        [0.8, 11.42],
        [2.65, 11.38],
        [2.68, 9.75],
        [1.55, 8.98],
        [0.83, 9.02],
      ],
    },
    {
      id: 'r-sieuam',
      label: 'Phòng siêu âm',
      color: '#9333EA',
      pts: [
        [2.66, 11.41],
        [4.55, 11.39],
        [4.52, 8.99],
        [2.69, 9.04],
      ],
    },
    {
      id: 'r-trilieu',
      label: 'Phòng trị liệu',
      color: '#2563EB',
      pts: [
        [4.56, 11.37],
        [6.45, 11.42],
        [6.48, 9.01],
        [4.54, 8.97],
      ],
    },
    {
      id: 'r-noisoi',
      label: 'Phòng nội soi',
      color: '#0D9488',
      pts: [
        [6.46, 11.40],
        [8.45, 11.38],
        [8.42, 9.02],
        [6.49, 8.99],
      ],
    },
    {
      id: 'r-letan',
      label: 'Phòng lễ tân',
      color: '#0284C7',
      pts: [
        [8.46, 11.41],
        [11.40, 11.36],
        [11.35, 8.98],
        [8.44, 9.00],
      ],
    },
    // Hai phòng đảo ở giữa
    {
      id: 'r-tiemchung',
      label: 'Phòng tiêm chủng',
      color: '#0F766E',
      pts: [
        [3.15, 7.12],
        [5.12, 7.06],
        [5.06, 5.20],
        [3.18, 5.26],
      ],
    },
    {
      id: 'r-thuoc',
      label: 'Phòng thuốc',
      color: '#BE123C',
      pts: [
        [7.40, 7.14],
        [9.35, 7.05],
        [9.26, 5.18],
        [7.48, 5.28],
      ],
    },
    // Hàng dưới (y: 0.9 -> 3.0)
    {
      id: 'r-vs',
      label: 'nhà vệ sinh',
      color: '#3B82F6',
      pts: [
        [0.82, 3.04],
        [2.62, 2.98],
        [2.58, 0.92],
        [0.85, 0.96],
      ],
    },
    {
      id: 'r-phu',
      label: 'Phòng phụ',
      color: '#10B981',
      pts: [
        [2.64, 3.01],
        [4.62, 2.97],
        [4.58, 0.90],
        [2.60, 0.95],
      ],
    },
    {
      id: 'r-dieuduong',
      label: 'Phòng điều dưỡng',
      color: '#7C3AED',
      pts: [
        [4.64, 2.99],
        [6.72, 3.03],
        [6.68, 0.94],
        [4.60, 0.91],
      ],
    },
    {
      id: 'r-sos',
      label: 'Phòng sos',
      color: '#B45309',
      pts: [
        [6.74, 3.02],
        [8.72, 2.96],
        [8.68, 0.91],
        [6.70, 0.93],
      ],
    },
  ];

  const features = [
    {
      id: 'corridor-main',
      type: 'CORRIDOR',
      label: '',
      color: '#334155',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        [0.80, 11.40],
        [11.38, 11.38],
        [11.36, 0.92],
        [0.84, 0.94],
      ].map(([x, y]) => rotM(x, y)),
    },
    ...rawRooms.map((r) => ({
      id: r.id,
      type: 'ROOM',
      label: r.label,
      color: r.color,
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: r.pts.map(([x, y]) => rotM(x, y)),
    })),
    {
      id: 'wall-north',
      type: 'WALL',
      label: '',
      color: '#334155',
      lineWidthM: 0.05,
      fontSizeM: 0.11,
      points: [
        [0.80, 11.41],
        [11.39, 11.37],
      ].map(([x, y]) => rotM(x, y)),
    },
    {
      id: 'door-sieuam',
      type: 'DOOR',
      label: '',
      color: '#9333EA',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        [3.15, 9.05],
        [3.95, 8.97],
      ].map(([x, y]) => rotM(x, y)),
    },
  ];

  return features;
}

test('formatRoomDisplayLabel normalizes casing for rooms and SOS token', () => {
  assert.equal(layoutMod.formatRoomDisplayLabel('  nhà vệ sinh  '), 'Nhà vệ sinh');
  assert.equal(layoutMod.formatRoomDisplayLabel('Phòng sos'), 'Phòng SOS');
  assert.equal(layoutMod.formatRoomDisplayLabel('phòng   trực sos 01'), 'Phòng trực SOS 01');
  assert.equal(layoutMod.formatRoomDisplayLabel('Phòng X Quang'), 'Phòng X Quang');
});

test('computePresentationWallRotationDeg accurately levels a 3.8deg tilted 11-room floor plan despite chamfered X-ray corner', () => {
  const jitteredFeatures = buildTiltedHospitalPresentation(3.8);
  const resolution = 0.05;
  const pixelHeight = 260;

  const detectedJitteredDeg = layoutMod.computePresentationWallRotationDeg({
    features: jitteredFeatures,
    resolution,
    pixelHeight,
    baseRotationDeg: 0,
  });

  // Với mặt bằng click tay có dao động nhẹ ~0.4°, vẫn nhận diện đúng góc bù quanh -3.8°
  assert.ok(
    Math.abs(detectedJitteredDeg - -3.8) < 0.6,
    `Expected jittered rotation near -3.8deg, got ${detectedJitteredDeg}`
  );

  // Kiểm tra trên mặt bằng vuông chuẩn nghiêng đúng 3.8° + tường chéo X-quang
  const rad = (3.8 * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotExact = (x, y) => ({
    x: 6.5 + cos * (x - 6.5) + sin * (y - 6.0),
    y: 6.0 - sin * (x - 6.5) + cos * (y - 6.0),
  });
  const exactFeatures = [
    {
      id: 'exact-corridor',
      type: 'CORRIDOR',
      label: '',
      color: '#334155',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        [1.0, 11.0],
        [11.0, 11.0],
        [11.0, 1.0],
        [1.0, 1.0],
      ].map(([x, y]) => rotExact(x, y)),
    },
    {
      id: 'exact-xray',
      type: 'ROOM',
      label: 'Phòng x quang',
      color: '#EA580C',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        [1.0, 11.0],
        [3.0, 11.0],
        [3.0, 9.5],
        [2.0, 8.8],
        [1.0, 8.8],
      ].map(([x, y]) => rotExact(x, y)),
    },
  ];
  const detectedExactDeg = layoutMod.computePresentationWallRotationDeg({
    features: exactFeatures,
    resolution,
    pixelHeight,
    baseRotationDeg: 0,
  });
  assert.ok(
    Math.abs(detectedExactDeg - -3.8) < 0.1,
    `Expected exact rotation near -3.8deg, got ${detectedExactDeg}`
  );
});

test('rectifyPresentationFeatures straightens skewed quads/corridors to 90deg while keeping angled X-ray entrance and welded shared corners', () => {
  const features = buildTiltedHospitalPresentation(3.8);
  const resolution = 0.05;
  const pixelWidth = 260;
  const pixelHeight = 260;

  const rotDeg = layoutMod.computePresentationWallRotationDeg({
    features,
    resolution,
    pixelHeight,
    baseRotationDeg: 0,
  });
  const rotRad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const projectPoint = (pt) => {
    const relU = pt.x / resolution - pixelWidth / 2;
    const relV = pixelHeight - pt.y / resolution - pixelHeight / 2;
    return {
      x: cosR * relU - sinR * relV,
      y: sinR * relU + cosR * relV,
    };
  };

  const rectified = layoutMod.rectifyPresentationFeatures(features, projectPoint);

  // Kiểm tra Phòng thuốc (tứ giác méo) đã vuông vắn (mọi cạnh thẳng ngang hoặc thẳng dọc)
  const pharmacy = rectified.find((f) => f.id === 'r-thuoc');
  assert.ok(pharmacy);
  for (let i = 0; i < pharmacy.points.length; i++) {
    const a = pharmacy.points[i];
    const b = pharmacy.points[(i + 1) % pharmacy.points.length];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    assert.ok(
      dx < 1e-4 || dy < 1e-4,
      `Phòng thuốc edge ${i} should be strictly axis-aligned (dx=${dx}, dy=${dy})`
    );
  }

  // Kiểm tra 5 phòng hàng trên thẳng hàng theo mép trên cùng Y
  const topRoomTopYs = ['r-xquang', 'r-sieuam', 'r-trilieu', 'r-noisoi', 'r-letan'].map((id) => {
    const f = rectified.find((item) => item.id === id);
    return Math.min(...f.points.map((p) => p.y));
  });
  const topSpread = Math.max(...topRoomTopYs) - Math.min(...topRoomTopYs);
  assert.ok(topSpread < 1e-4, `Top row outer wall Y spread should be 0, got ${topSpread}`);

  // Kiểm tra cạnh vát chéo của Phòng x quang vẫn giữ nguyên độ vát (không bị bẻ thành 90°)
  const xray = rectified.find((f) => f.id === 'r-xquang');
  const diagonalEdge = { a: xray.points[2], b: xray.points[3] };
  assert.ok(
    Math.abs(diagonalEdge.b.x - diagonalEdge.a.x) > 5 &&
      Math.abs(diagonalEdge.b.y - diagonalEdge.a.y) > 5,
    'Phòng x quang angled entrance wall must be preserved as diagonal'
  );

  // Kiểm tra cửa trên hàng trên (door-sieuam) hít phẳng theo đường ngang tường dưới của hàng phòng trên
  const door = rectified.find((f) => f.id === 'door-sieuam');
  assert.ok(Math.abs(door.points[0].y - door.points[1].y) < 1e-4);
});

test('layoutPresentationRoomLabels wraps long Vietnamese room names, preserves X-ray interior safety, and guarantees zero overlap across all 11 rooms & narrow stress cases', () => {
  const features = buildTiltedHospitalPresentation(3.8);
  const resolution = 0.05;
  const pixelWidth = 260;
  const pixelHeight = 260;

  const rotDeg = layoutMod.computePresentationWallRotationDeg({
    features,
    resolution,
    pixelHeight,
    baseRotationDeg: 0,
  });
  const rotRad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const projectPoint = (pt) => {
    const relU = pt.x / resolution - pixelWidth / 2;
    const relV = pixelHeight - pt.y / resolution - pixelHeight / 2;
    return {
      x: cosR * relU - sinR * relV,
      y: sinR * relU + cosR * relV,
    };
  };

  const rectified = layoutMod.rectifyPresentationFeatures(features, projectPoint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  rectified.forEach((f) =>
    f.points.forEach((pt) => {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    })
  );
  minX -= 14;
  maxX += 14;
  minY -= 14;
  maxY += 14;
  const viewWidth = maxX - minX;
  const viewHeight = maxY - minY;
  const viewFeatures = rectified.map((f) => ({
    ...f,
    points: f.points.map((pt) => ({ x: pt.x - minX, y: pt.y - minY })),
  }));

  const labels = layoutMod.layoutPresentationRoomLabels(viewFeatures, viewWidth, viewHeight);
  assert.equal(labels.length, 11);

  const vsLabel = labels.find((l) => l.featureId === 'r-vs');
  const sosLabel = labels.find((l) => l.featureId === 'r-sos');
  assert.equal(vsLabel.text, 'Nhà vệ sinh');
  assert.equal(sosLabel.text, 'Phòng SOS');

  const dieuduong = labels.find((l) => l.featureId === 'r-dieuduong');
  assert.ok(dieuduong.lines.length >= 2, 'Long room name in narrow slot should wrap to 2+ lines');

  // Mọi hộp nhãn không được đè lên nhau (zero pairwise bounding-box overlap)
  for (let i = 0; i < labels.length; i++) {
    const a = labels[i];
    assert.ok(
      a.bounds.minX >= a.interior.minX - 1.5 && a.bounds.maxX <= a.interior.maxX + 1.5,
      `Label "${a.text}" overflows its room width`
    );
    for (let j = i + 1; j < labels.length; j++) {
      const b = labels[j];
      const overlapX = Math.min(a.bounds.maxX, b.bounds.maxX) - Math.max(a.bounds.minX, b.bounds.minX);
      const overlapY = Math.min(a.bounds.maxY, b.bounds.maxY) - Math.max(a.bounds.minY, b.bounds.minY);
      assert.ok(
        overlapX <= 0 || overlapY <= 0,
        `Labels "${a.text}" and "${b.text}" must not overlap (overlapX=${overlapX}, overlapY=${overlapY})`
      );
    }
  }

  // Stress case: 2 phòng cực hẹp nằm sát nhau (rộng 18px) với tên rất dài
  const narrowStressFeatures = [
    {
      id: 'narrow-1',
      type: 'ROOM',
      label: 'Phòng phục hồi chức năng',
      color: '#2563EB',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        { x: 10, y: 10 },
        { x: 28, y: 10 },
        { x: 28, y: 60 },
        { x: 10, y: 60 },
      ],
    },
    {
      id: 'narrow-2',
      type: 'ROOM',
      label: 'Phòng chẩn đoán hình ảnh',
      color: '#9333EA',
      lineWidthM: 0.04,
      fontSizeM: 0.11,
      points: [
        { x: 28, y: 10 },
        { x: 46, y: 10 },
        { x: 46, y: 60 },
        { x: 28, y: 60 },
      ],
    },
  ];
  const stressLabels = layoutMod.layoutPresentationRoomLabels(narrowStressFeatures, 220, 200);
  assert.equal(stressLabels.length, 2);
  const sOverlapX =
    Math.min(stressLabels[0].bounds.maxX, stressLabels[1].bounds.maxX) -
    Math.max(stressLabels[0].bounds.minX, stressLabels[1].bounds.minX);
  const sOverlapY =
    Math.min(stressLabels[0].bounds.maxY, stressLabels[1].bounds.maxY) -
    Math.max(stressLabels[0].bounds.minY, stressLabels[1].bounds.minY);
  assert.ok(sOverlapX <= 0 || sOverlapY <= 0, 'Collision resolver must prevent overlap even in 18px narrow rooms');
});
