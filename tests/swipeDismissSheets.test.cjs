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

test('1. clampSheetDragTranslateY giữ nguyên kéo xuống 1:1 và giảm chấn nhẹ khi kéo ngược lên trên', () => {
  assert.equal(swipeHelper.clampSheetDragTranslateY(120), 120);
  assert.equal(swipeHelper.clampSheetDragTranslateY(0), 0);
  const upward = swipeHelper.clampSheetDragTranslateY(-100);
  assert.ok(upward < 0 && upward >= -20);
  assert.equal(swipeHelper.clampSheetDragTranslateY(NaN), 0);
});

test('2. shouldClaimHeaderSwipeDown & shouldClaimBodyPullDownAtTop phối hợp mượt với ScrollView mà không cướp cuộn nội dung', () => {
  // Kéo trên thanh nắm / header -> nhận cử chỉ dọc ngay
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(2, 12, true), true);
  // Vuốt ngang -> nhường cho nút/tab bên trong
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(25, 10, true), false);
  // Khi đang gửi API quan trọng (enabled=false) -> khóa đóng
  assert.equal(swipeHelper.shouldClaimHeaderSwipeDown(0, 30, false), false);

  // Kéo xuống khi danh sách đang ở đỉnh (scrollOffsetY <= 2) -> chuyển mượt sang kéo đóng sheet
  assert.equal(
    swipeHelper.shouldClaimBodyPullDownAtTop({ dx: 2, dy: 16, scrollOffsetY: 0, enabled: true }),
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

test('3. shouldDismissSheetOnRelease đóng khi vượt ngưỡng quãng đường hoặc vuốt nhanh và bật lại khi kéo nhẹ', () => {
  // Kéo qua ngưỡng 82px -> đóng
  assert.equal(swipeHelper.shouldDismissSheetOnRelease({ dy: 95, vy: 0.1 }), true);
  // Vuốt nhanh hướng xuống dù quãng đường ngắn (dy=32, vy=0.95) -> đóng
  assert.equal(swipeHelper.shouldDismissSheetOnRelease({ dy: 32, vy: 0.95 }), true);
  // Kéo nhẹ rồi thả tay (dy=40, vy=0.15) -> đàn hồi quay về vị trí mở
  assert.equal(swipeHelper.shouldDismissSheetOnRelease({ dy: 40, vy: 0.15 }), false);
  // Đang khóa đóng (enabled=false) -> không đóng
  assert.equal(swipeHelper.shouldDismissSheetOnRelease({ dy: 180, vy: 1.4, enabled: false }), false);
});

test('4. Static guards: Toàn bộ Bottom Sheet & Popup đè lên màn hình trong dự án đều gắn SwipeableOverlaySheet (native driver + reduced motion)', () => {
  const overlaySrc = readFile('src/components/common/SwipeableOverlaySheet.tsx');
  assert.match(overlaySrc, /useNativeDriver:\s*true/);
  assert.match(overlaySrc, /isReduceMotionEnabled/);
  assert.match(overlaySrc, /PanResponder\.create/);

  const bottomSheetSrc = readFile('src/components/common/MobileBottomSheet.tsx');
  assert.match(bottomSheetSrc, /SwipeableOverlaySheet/);

  const mapSrc = readFile('src/screens/main/MapScreen.tsx');
  assert.equal((mapSrc.match(/<SwipeableOverlaySheet/g) || []).length, 5);

  const patrolModalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.equal((patrolModalSrc.match(/<SwipeableOverlaySheet/g) || []).length, 3);

  const headerSrc = readFile('src/components/common/StaffHeader.tsx');
  assert.match(headerSrc, /<SwipeableOverlaySheet/);

  const alertSrc = readFile('src/screens/main/AlertScreen.tsx');
  assert.equal((alertSrc.match(/<SwipeableOverlaySheet/g) || []).length, 2);

  const cancelSrc = readFile('src/components/delivery/DeliveryCancelAction.tsx');
  assert.match(cancelSrc, /<SwipeableOverlaySheet/);

  const loginSrc = readFile('src/screens/auth/LoginScreen.tsx');
  assert.match(loginSrc, /<SwipeableOverlaySheet/);
});
