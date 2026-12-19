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

const readWorkspaceFile = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const userMessages = loadTsModule('src/api/userMessage.ts');
const organizer = loadTsModule('src/screens/main/deliveryNotificationOrganizer.ts', {
  './deliveryHandoff': loadTsModule('src/screens/main/deliveryHandoff.ts', { '../../api/userMessage': userMessages }),
});
const fbFeed = loadTsModule('src/screens/main/facebookNotificationFeed.ts', {
  '../../api/userMessage': userMessages,
  './sosDecision': loadTsModule('src/screens/main/sosDecision.ts'),
  './deliveryNotificationOrganizer': organizer,
});

test('failed SOS return stays in delivery and never claims an arrival or opens an emergency call', () => {
  const decision = loadTsModule('src/screens/main/sosDecision.ts');
  const alert = { alertId: 'failed-return', status: 'OPEN', notificationType: 'DELIVERY_SOS_RETURN_FAILED',
    dataJson: { job_id: 'job-8' } };
  assert.equal(decision.classifyEmergencyAlertKind(alert), 'OTHER');
  const feed = fbFeed.buildSosUnifiedFacebookFeed({ emergencyAlerts: [alert], handoverAlerts: [alert],
    deliveryItems: [], incidents: [], readKeys: [], filter: 'delivery' });
  assert.equal(feed.sosCount, 0);
  assert.equal(feed.totalCount, 1);
  assert.equal(feed.newEntries[0].handoverJobId, 'job-8');
  assert.match(feed.newEntries[0].title, /chưa về tới/);
  assert.equal(feed.newEntries[0].isActiveEmergency, false);
});

test('SOS cargo arrival opens its job from the delivery feed without triggering an emergency', () => {
  const alert = { alertId: 'arrival', status: 'OPEN', notificationType: 'DELIVERY_SOS_HANDOVER_ARRIVED',
    dataJson: { job_id: 'job-7' } };
  const decision = loadTsModule('src/screens/main/sosDecision.ts');
  assert.equal(decision.classifyEmergencyAlertKind(alert), 'OTHER');
  const input = { emergencyAlerts: [alert], handoverAlerts: [alert], deliveryItems: [], incidents: [], readKeys: [] };
  const feed = fbFeed.buildSosUnifiedFacebookFeed({ ...input, filter: 'delivery' });
  assert.equal(feed.totalCount, 1);
  assert.equal(feed.sosCount, 0);
  assert.equal(feed.newEntries[0].handoverJobId, 'job-7');
  assert.equal(feed.newEntries[0].isActiveEmergency, false);
  assert.equal(fbFeed.buildSosUnifiedFacebookFeed({ ...input, readKeys: ['alert:arrival'] }).unreadCount, 0);
});

test('cảnh báo pin nằm trong thông báo chung và không chiếm thẻ của sự cố SOS', () => {
  const battery = {
    alertId: 'battery-1',
    incidentId: 'incident-1',
    notificationType: 'LOW_BATTERY',
    status: 'OPEN',
    severity: 'CRITICAL',
    dataJson: { battery: 5 },
  };
  const sos = { ...battery, alertId: 'sos-1', notificationType: 'SOS', dataJson: {} };
  const data = { emergencyAlerts: [battery, sos], incidents: [], deliveryItems: [], readKeys: [] };
  const all = fbFeed.buildSosUnifiedFacebookFeed(data);
  assert.equal(all.sosCount, 1);
  assert.equal(all.unreadCount, 2);
  assert.deepEqual(all.newEntries.map((entry) => entry.kind), ['SOS', 'SYSTEM']);
  assert.equal(all.newEntries[1].title, 'Cảnh báo pin robot');
  assert.equal(all.newEntries[1].incidentId, undefined);
  assert.deepEqual(
    fbFeed.buildSosUnifiedFacebookFeed({ ...data, filter: 'sos' }).newEntries.map((entry) => entry.alertId),
    ['sos-1']
  );
});

test('Thông báo SOS chia theo ngày Việt Nam, gộp mọi loại và giữ bộ lọc chưa đọc', () => {
  const now = Date.parse('2030-01-01T17:05:00Z'); // 00:05 ngày 02/01
  const alerts = [
    { alertId: 's', notificationType: 'SOS', status: 'OPEN', createdAt: '2030-01-01T16:59:00Z' },
    { alertId: 'b', notificationType: 'LOW_BATTERY', status: 'OPEN', createdAt: '2030-01-01T17:00:00Z' },
    { alertId: 'x', notificationType: 'FALL', status: 'OPEN', createdAt: 'invalid' },
  ];
  const deliveryItems = [{ alertId: 'd', createdAt: '2029-12-31T16:59:00Z' }];
  const zones = [{ alertId: 'z', createdAt: 'bad', dataJson: { detected_at: '2030-01-01T17:04:00Z' } }];
  const args = { emergencyAlerts: alerts, incidents: [], deliveryItems, readKeys: ['sos:b'], nowMs: now };
  const groups = fbFeed.groupSosNotificationsByDay(fbFeed.buildSosUnifiedFacebookFeed(args), zones, now);
  assert.deepEqual(groups.map(g => g.key), ['2030-01-02', '2030-01-01', '2029-12-31', 'unknown']);
  assert.deepEqual(groups.slice(0, 2).map(g => g.label), ['Hôm nay · 02/01/2030', 'Hôm qua · 01/01/2030']);
  assert.match(groups[2].label, /31\/12\/2029/);
  assert.deepEqual(groups[0].rows.map(r => [r.entry.kind, r.time]), [['ZONE', '00:04'], ['SYSTEM', '00:00']]);
  assert.equal(groups[0].rows[1].entry.isUnread, false);
  assert.equal(groups[2].rows[0].entry.kind, 'DELIVERY');
  assert.equal(groups[3].rows[0].time, '');
  const byFilter = filter => fbFeed.groupSosNotificationsByDay(
    fbFeed.buildSosUnifiedFacebookFeed({ ...args, filter }), [], now
  ).flatMap(g => g.rows.map(r => r.entry.alertId));
  assert.deepEqual(byFilter('unread').filter(id => id === 'b'), []);
  assert.deepEqual(byFilter('delivery'), ['d']);
  assert.deepEqual(byFilter('sos'), ['s', 'x']);
  assert.deepEqual(fbFeed.groupSosNotificationsByDay({ newEntries: [], earlierEntries: [] }, [], now), []);
  const tomorrow = fbFeed.groupSosNotificationsByDay(fbFeed.buildSosUnifiedFacebookFeed(args), zones, now + 86400000);
  assert.equal(tomorrow[0].label, 'Hôm qua · 02/01/2030');
});

test('1. formatFacebookRelativeTime định dạng giống Facebook (Vừa xong / phút / giờ / ngày / DD/MM lúc HH:mm)', () => {
  const nowMs = Date.parse('2026-11-24T12:00:00Z');
  assert.equal(fbFeed.formatFacebookRelativeTime(null, nowMs), 'Vừa xong');
  assert.equal(fbFeed.formatFacebookRelativeTime('2026-11-24T11:59:35Z', nowMs), 'Vừa xong');
  assert.equal(fbFeed.formatFacebookRelativeTime('2026-11-24T11:24:00Z', nowMs), '36 phút');
  assert.equal(fbFeed.formatFacebookRelativeTime('2026-11-24T09:00:00Z', nowMs), '3 giờ');
  assert.equal(fbFeed.formatFacebookRelativeTime('2026-11-22T12:00:00Z', nowMs), '2 ngày');
  assert.equal(
    fbFeed.formatFacebookRelativeTime('2026-11-10T03:05:00Z', nowMs, 420),
    '10/11 lúc 10:05'
  );
});

test('2. Chuẩn Facebook 2 tầng: Chuông đỏ mất ngay khi bấm tab, item chưa bấm vẫn ở mục Mới, chặng mới nổi chuông lại', () => {
  const deliveryItems = [
    {
      alertId: '11111111-1111-4111-8111-111111111111',
      isLocked: false,
      lifecycleState: 'CREATED_ACTIONABLE',
      isCompleted: false,
    },
    {
      alertId: '22222222-2222-4222-8222-222222222222',
      isLocked: true,
      lifecycleState: 'EXPIRED_LOCKED',
      isCompleted: false,
    },
    {
      alertId: '33333333-3333-4333-8333-333333333333',
      isLocked: false,
      lifecycleState: 'COMPLETED',
      isCompleted: true,
    },
  ];

  // Chỉ thông báo mở hợp lệ (chưa khóa, chưa hoàn thành) mới làm sáng chuông
  const candidates1 = fbFeed.collectStaffBellCandidateIds({
    isSosDuty: false,
    organizedDeliveryItems: deliveryItems,
  });
  assert.deepEqual(candidates1, ['alert:11111111-1111-4111-8111-111111111111']);

  // Khi chưa vào tab Thông báo -> chuông đỏ hiện số 1
  assert.deepEqual(
    fbFeed.computeBellUnseenCount({
      candidateIds: candidates1,
      bellSeenKeys: [],
      isBellTabFocused: false,
    }),
    { unseenCount: 1, unseenIds: ['alert:11111111-1111-4111-8111-111111111111'] }
  );

  // Người dùng bấm vào tab Thông báo -> đánh dấu bellSeen, chuông đỏ biến mất (0)
  assert.deepEqual(
    fbFeed.computeBellUnseenCount({
      candidateIds: candidates1,
      bellSeenKeys: candidates1,
      isBellTabFocused: false,
    }),
    { unseenCount: 0, unseenIds: [] }
  );

  // Mặc dù chuông đỏ đã tắt, nhưng item #1 CHƯA ĐƯỢC BẤM nên vẫn nằm ở mục "Mới" (unreadCount = 1)
  const monthGroups = [
    {
      monthKey: '2026-11',
      monthLabel: 'Tháng 11 / 2026',
      totalOrders: 2,
      actionableCount: 1,
      completedCount: 1,
      lockedCount: 0,
      days: [
        {
          dateKey: '2026-11-24',
          monthKey: '2026-11',
          title: 'Hôm nay',
          subtitle: 'Thứ Ba, 24/11/2026',
          isToday: true,
          isYesterday: false,
          isPastDay: false,
          actionableCount: 1,
          completedCount: 1,
          lockedCount: 0,
          items: [
            {
              ...deliveryItems[0],
              id: deliveryItems[0].alertId,
              createdAt: '2026-11-24T10:00:00Z',
            },
            {
              ...deliveryItems[2],
              id: deliveryItems[2].alertId,
              createdAt: '2026-11-24T09:00:00Z',
            },
          ],
        },
      ],
    },
  ];

  const feedBeforeClick = fbFeed.partitionFacebookDeliveryFeed({
    monthGroups,
    readKeys: [],
  });
  assert.equal(feedBeforeClick.newItems.length, 1);
  assert.equal(feedBeforeClick.newItems[0].alertId, deliveryItems[0].alertId);
  assert.equal(feedBeforeClick.earlierMonthGroups.length, 1);
  assert.equal(feedBeforeClick.earlierMonthGroups[0].days[0].items.length, 1);

  // Khi bấm vào item #1 -> chuyển từ "Mới" xuống "Trước đó"
  const feedAfterClick = fbFeed.partitionFacebookDeliveryFeed({
    monthGroups,
    readKeys: ['alert:11111111-1111-4111-8111-111111111111'],
  });
  assert.equal(feedAfterClick.newItems.length, 0);
  assert.equal(feedAfterClick.earlierMonthGroups[0].days[0].items.length, 2);

  // Khi robot tới nơi sinh alertId mới (DELIVERY_ARRIVED) -> chuông đỏ sáng lại
  const candidates2 = fbFeed.collectStaffBellCandidateIds({
    isSosDuty: false,
    organizedDeliveryItems: [
      {
        alertId: '44444444-4444-4444-8444-444444444444',
        isLocked: false,
        lifecycleState: 'ARRIVED_ACTIONABLE',
        isCompleted: false,
      },
    ],
  });
  assert.equal(
    fbFeed.computeBellUnseenCount({
      candidateIds: candidates2,
      bellSeenKeys: candidates1,
      isBellTabFocused: false,
    }).unseenCount,
    1
  );
});

test('3. Staff SOS: buildSosUnifiedFacebookFeed hợp nhất cảnh báo SOS + đơn giao nhận và lọc chuẩn', () => {
  const emergencyAlerts = [
    {
      alertId: 'sos-alert-1',
      incidentId: 'inc-1',
      notificationType: 'SOS_BUTTON',
      severity: 'CRITICAL',
      status: 'OPEN',
      message: 'Bệnh nhân bấm SOS tại hành lang',
      dataJson: { room: 'Phòng 201' },
      createdAt: '2026-11-24T11:55:00Z',
    },
    {
      alertId: 'deliv-dup-alert',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      message: 'Không được đúp thành SOS',
      createdAt: '2026-11-24T11:50:00Z',
    },
  ];
  const incidents = [
    { incidentId: 'inc-1', incidentType: 'BUTTON_SOS', status: 'OPEN' },
  ];
  const deliveryItems = [
    {
      id: 'deliv-item-1',
      alertId: '55555555-5555-4555-8555-555555555555',
      typeLabel: 'Robot đã tới',
      badgeLabel: 'Đã tới nơi',
      itemName: 'Thuốc cấp cứu',
      routeSummary: 'Kho Dược → Phòng SOS',
      message: 'Robot đã tới điểm giao hàng.',
      isLocked: false,
      lifecycleState: 'ARRIVED_ACTIONABLE',
      isCompleted: false,
      createdAt: '2026-11-24T11:58:00Z',
    },
  ];

  // Chuông cho SOS phải tính cả SOS đang OPEN + Delivery hợp lệ
  const sosCandidates = fbFeed.collectStaffBellCandidateIds({
    isSosDuty: true,
    organizedDeliveryItems: deliveryItems,
    emergencyAlerts,
  });
  assert.deepEqual(sosCandidates, [
    'alert:55555555-5555-4555-8555-555555555555',
    'sos:sos-alert-1',
  ]);

  const unifiedAll = fbFeed.buildSosUnifiedFacebookFeed({
    emergencyAlerts,
    incidents,
    deliveryItems,
    readKeys: [],
    filter: 'all',
    nowMs: Date.parse('2026-11-24T12:00:00Z'),
  });
  assert.equal(unifiedAll.totalCount, 2);
  assert.equal(unifiedAll.sosCount, 1);
  assert.equal(unifiedAll.deliveryCount, 1);
  assert.equal(unifiedAll.unreadCount, 2);
  assert.equal(unifiedAll.newEntries.length, 2);
  assert.equal(unifiedAll.newEntries[0].kind, 'SOS');

  const onlyDelivery = fbFeed.buildSosUnifiedFacebookFeed({
    emergencyAlerts,
    incidents,
    deliveryItems,
    readKeys: ['sos:sos-alert-1'],
    filter: 'delivery',
    nowMs: Date.parse('2026-11-24T12:00:00Z'),
  });
  assert.equal(onlyDelivery.newEntries.length, 1);
  assert.equal(onlyDelivery.newEntries[0].kind, 'DELIVERY');
});

test('4. Static guards: MainNavigator chuông đỏ, AlertScreen Facebook Feed cho cả Staff thường & Staff SOS, giữ an toàn không đỏ cho !isSosDuty', () => {
  const navSrc = readWorkspaceFile('src/navigation/MainNavigator.tsx');
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const missionSrc = readWorkspaceFile('src/screens/main/MissionScreen.tsx');

  assert.match(navSrc, /useNotificationBellStore/);
  assert.match(navSrc, /markBellOpened\(\)/);
  assert.match(navSrc, /bellRedBadge/);

  assert.match(alertSrc, /partitionFacebookDeliveryFeed/);
  assert.match(alertSrc, /buildSosUnifiedFacebookFeed/);
  assert.match(alertSrc, /collectStaffBellCandidateIds/);
  assert.match(alertSrc, /handlePressSosFeedEntry/);
  assert.match(alertSrc, /Cảnh báo khẩn cấp/);

  // !isSosDuty giữ tuyệt đối ZERO token màu đỏ khẩn cấp
  const normalBlockMatch = alertSrc.match(
    /if \(!isSosDuty\) \{\r?\n\s*return \([\s\S]*?\r?\n  \}\r?\n\r?\n  return \(/
  );
  assert.ok(normalBlockMatch, 'Expected dedicated !isSosDuty return branch in AlertScreen.tsx');
  assert.doesNotMatch(normalBlockMatch[0], /SosNotificationTimeline|refreshIntrusions/);
  assert.match(alertSrc, /useRestrictedIntrusions\(intrusionScope,/);

  assert.equal(
    /Colors\.danger|dangerSurface|#EF4444|#DC2626|#C62828|#B91C1C|#E41E3F|cardAlertRed|alertDot|activeAlertBadge/.test(
      normalBlockMatch[0]
    ),
    false
  );

  // MissionScreen hiện banner chờ khi người nhận mở đơn sớm
  assert.match(missionSrc, /expectedReceiverAccountId/);
  assert.match(missionSrc, /receiverWaitingStrip/);
});
