const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, customRequire);
  return mod.exports;
}

const readFile = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const swipeHelper = loadTsModule('src/components/common/swipeDismissHelper.ts');

test('1. clampSheetDragTranslateY giữ nguyên kéo xuống 1:1, cộng mượt baseTranslateY và giảm chấn mượt khi kéo ngược lên trên', () => {
  assert.equal(swipeHelper.clampSheetDragTranslateY(120), 120);
  assert.equal(swipeHelper.clampSheetDragTranslateY(30, undefined, 25), 55);
  assert.equal(swipeHelper.clampSheetDragTranslateY(0), 0);
  const upward = swipeHelper.clampSheetDragTranslateY(-100);
  assert.ok(upward < 0 && upward >= -30);
  assert.equal(swipeHelper.clampSheetDragTranslateY(NaN), 0);
});

test('2. shouldClaimHeaderSwipeDown & shouldClaimBodyPullDownAtTop phối hợp mượt với ScrollView mà không cướp cuộn nội dung', () => {
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(2, 8, true), true);
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(25, 10, true), false);
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(0, 30, false), false);

  // Kéo xuống khi danh sách đang ở đỉnh (scrollOffsetY <= 3) -> chuyển mượt sang kéo đóng sheet
  assert.equal(
    swipeHelper.shouldClaimBodyPullDownAtTop({ dx: 2, dy: 10, scrollOffsetY: 0, enabled: true }),
    true
  );
  // Khi người dùng đã cuộn xuống sâu trong danh sách (scrollOffsetY = 80) -> nhường hoàn toàn cho ScrollView cuộn lên
  assert.equal(
    swipeHelper.shouldClaimBodyPullDownAtTop({ dx: 2, dy: 30, scrollOffsetY: 80, enabled: true }),
    false
  );
  // Vuốt lên để đọc tiếp danh sách (dy < 0) -> nhường hoàn toàn cho ScrollView
  assert.equal(
    swipeHelper.shouldClaimBodyPullDownAtTop({ dx: 1, dy: -24, scrollOffsetY: 0, enabled: true }),
    false
  );
});

test('3. shouldDismissSheetOnRelease nhận diện chuẩn quán tính vuốt nhẹ, ngưỡng chiều cao thích ứng và hủy đóng khi hất ngược lên', () => {
  // Kéo qua ngưỡng 20% chiều cao sheet (sheet cao 400px -> ngưỡng 80px) -> đóng
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 84, vy: 0.05, sheetHeightPx: 400 }),
    true
  );
  // Hất nhẹ ngón tay tự nhiên hướng xuống (dy=34, vy=0.45 px/ms) -> đóng mượt ngay
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 34, vy: 0.45, sheetHeightPx: 600 }),
    true
  );
  // Quán tính dự phóng (dy=55, vy=0.25 -> projected = 55 + 40 = 95 >= ngưỡng 80) -> đóng mượt
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 55, vy: 0.25, sheetHeightPx: 400 }),
    true
  );
  // Người dùng kéo sâu (dy=130) nhưng đổi ý hất ngược lên trên (vy=-0.4) -> HỦY ĐÓNG, bật đàn hồi mở lại!
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 130, vy: -0.4, sheetHeightPx: 400 }),
    false
  );
  // Kéo nhẹ rồi thả chậm (dy=35, vy=0.05) -> bật đàn hồi quay về vị trí mở
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 35, vy: 0.05, sheetHeightPx: 500 }),
    false
  );
  // Đang khóa đóng (enabled=false) -> không đóng
  assert.equal(
    swipeHelper.shouldDismissSheetOnRelease({ dy: 180, vy: 1.4, enabled: false }),
    false
  );

  // Thời lượng thoát khớp vận tốc ngón tay trong dải 115ms..220ms
  const fastExitMs = swipeHelper.computeDismissExitDurationMs({
    currentTranslateY: 120,
    targetExitY: 520,
    vy: 2.8,
  });
  const slowExitMs = swipeHelper.computeDismissExitDurationMs({
    currentTranslateY: 120,
    targetExitY: 520,
    vy: 0.1,
  });
  assert.ok(fastExitMs >= 115 && fastExitMs < slowExitMs && slowExitMs <= 220);
});

test('4. Static guards: SwipeableOverlaySheet khóa giữ cử chỉ, nội suy UI thread, khử giật frame đầu và phủ các bảng trượt', () => {
  const overlaySrc = readFile('src/components/common/SwipeableOverlaySheet.tsx');
  assert.match(overlaySrc, /useNativeDriver:\s*true/);
  assert.match(overlaySrc, /isReduceMotionEnabled/);
  assert.match(overlaySrc, /onPanResponderTerminationRequest:\s*\(\)\s*=>\s*false/);
  assert.match(overlaySrc, /sheetTranslateY\.interpolate/);
  assert.match(overlaySrc, /gestureOriginDyRef/);
  assert.match(overlaySrc, /stiffness:\s*380/);

  const bottomSheetSrc = readFile('src/components/common/MobileBottomSheet.tsx');
  assert.match(bottomSheetSrc, /SwipeableOverlaySheet/);

  const mapSrc = readFile('src/screens/main/MapScreen.tsx');
  assert.equal((mapSrc.match(/<SwipeableOverlaySheet/g) || []).length, 5);

  const patrolModalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.equal((patrolModalSrc.match(/<SwipeableOverlaySheet/g) || []).length, 3);

  const headerSrc = readFile('src/components/common/StaffHeader.tsx');
  assert.match(headerSrc, /<SwipeableOverlaySheet/);

  const alertSrc = readFile('src/screens/main/AlertScreen.tsx');
  assert.equal((alertSrc.match(/<SwipeableOverlaySheet/g) || []).length, 1);
  assert.match(alertSrc, /<SosCompletionSheet/);
  assert.match(mapSrc, /<SosCompletionSheet/);

  const cancelSrc = readFile('src/components/delivery/DeliveryCancelAction.tsx');
  assert.match(cancelSrc, /<SwipeableOverlaySheet/);

  const completeSheetSrc = readFile('src/components/sos/SosCompletionSheet.tsx');
  assert.match(completeSheetSrc, /<SwipeableOverlaySheet/);

});
