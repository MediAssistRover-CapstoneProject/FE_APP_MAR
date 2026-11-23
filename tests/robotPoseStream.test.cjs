const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const cache = new Map();

function loadTs(relPath) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  if (cache.has(fullPath)) return cache.get(fullPath);

  const src = fs.readFileSync(fullPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  cache.set(fullPath, mod.exports);

  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), specifier);
      const candidates = [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          const rel = path.relative(path.resolve(__dirname, '..'), candidate);
          return loadTs(rel);
        }
      }
    }
    return require(specifier);
  };

  new Function('module', 'exports', 'require', js)(mod, mod.exports, localRequire);
  cache.set(fullPath, mod.exports);
  return mod.exports;
}

const interp = loadTs('src/components/map/poseInterpolation.ts');
const streamMod = loadTs('src/components/map/robotPoseStream.ts');

test('PoseInterpolator glides smoothly in (x, y) and takes shortest angle arc across +-PI', () => {
  const interpolator = new interp.PoseInterpolator({
    minDurationMs: 120,
    maxDurationMs: 400,
    snapDistanceM: 1.8,
  });

  // Sample 1: initial snap
  const p0 = interpolator.pushSample(
    { mapId: 'map-1', xM: 1.0, yM: 2.0, yawRad: 3.0 },
    { isPoseLive: true, nowMs: 1000, poseEpoch: 1 }
  );
  assert.equal(p0.xM, 1.0);
  assert.equal(p0.yM, 2.0);
  assert.equal(interpolator.isAnimating(1000), false);

  // Sample 2: 200ms later, moved +0.4m in X, yaw wrapped across +PI to -3.0 (+0.283 rad shortest arc)
  interpolator.pushSample(
    { mapId: 'map-1', xM: 1.4, yM: 2.0, yawRad: -3.0 },
    { isPoseLive: true, nowMs: 1200, poseEpoch: 1 }
  );
  assert.equal(interpolator.isAnimating(1200), true);

  // Midpoint check (cubic ease-out at t=0.5 => progress = 0.875)
  const mid = interpolator.sampleAt(1300);
  assert.ok(mid.xM > 1.0 && mid.xM < 1.4, `expected mid.xM in (1.0, 1.4), got ${mid.xM}`);
  // Shortest arc goes through PI (magnitude close to PI), NOT through 0
  assert.ok(Math.abs(mid.yawRad) > 2.9, `expected yaw near +-PI, got ${mid.yawRad}`);

  // After duration finishes -> settled at exact target
  const done = interpolator.sampleAt(1600);
  assert.equal(done.xM, 1.4);
  assert.equal(done.yM, 2.0);
  assert.ok(Math.abs(done.yawRad - -3.0) < 1e-6);
  assert.equal(interpolator.isAnimating(1600), false);
});

test('PoseInterpolator snaps immediately on map change, poseEpoch bump, relocalization jump, or offline pose', () => {
  const interpolator = new interp.PoseInterpolator({ snapDistanceM: 1.8 });

  interpolator.pushSample(
    { mapId: 'map-1', xM: 0, yM: 0, yawRad: 0 },
    { isPoseLive: true, nowMs: 1000, poseEpoch: 1 }
  );

  // Large relocalization jump (> 1.8m) -> snap immediately
  const jumped = interpolator.pushSample(
    { mapId: 'map-1', xM: 5.0, yM: 0, yawRad: 1.0 },
    { isPoseLive: true, nowMs: 1200, poseEpoch: 1 }
  );
  assert.equal(jumped.xM, 5.0);
  assert.equal(interpolator.isAnimating(1200), false);

  // poseEpoch bump -> snap immediately even for small move
  const epochSnap = interpolator.pushSample(
    { mapId: 'map-1', xM: 5.2, yM: 0, yawRad: 1.1 },
    { isPoseLive: true, nowMs: 1400, poseEpoch: 2 }
  );
  assert.equal(epochSnap.xM, 5.2);
  assert.equal(interpolator.isAnimating(1400), false);

  // Map change -> snap immediately
  const mapSnap = interpolator.pushSample(
    { mapId: 'map-2', xM: 5.3, yM: 0, yawRad: 1.1 },
    { isPoseLive: true, nowMs: 1600, poseEpoch: 2 }
  );
  assert.equal(mapSnap.mapId, 'map-2');
  assert.equal(mapSnap.xM, 5.3);
  assert.equal(interpolator.isAnimating(1600), false);

  // Offline pose -> snap immediately
  const offlineSnap = interpolator.pushSample(
    { mapId: 'map-2', xM: 5.5, yM: 0, yawRad: 1.2 },
    { isPoseLive: false, nowMs: 1800, poseEpoch: 2 }
  );
  assert.equal(offlineSnap.xM, 5.5);
  assert.equal(interpolator.isAnimating(1800), false);

  // Null pose -> clears cleanly
  assert.equal(interpolator.pushSample(null, { isPoseLive: false, nowMs: 2000 }), null);
});

test('splitPlannedPathByProgress separates traversed and remaining path cleanly around robot projection', () => {
  const lPath = [
    { xM: 0, yM: 0 },
    { xM: 4, yM: 0 },
    { xM: 4, yM: 4 },
  ];

  // Robot near midpoint of first segment (2.0, 0.1)
  const split1 = interp.splitPlannedPathByProgress(lPath, { xM: 2.0, yM: 0.1 });
  assert.equal(split1.traversed.length, 2);
  assert.equal(split1.traversed[0].xM, 0);
  assert.ok(Math.abs(split1.traversed[1].xM - 2.0) < 1e-6);
  assert.equal(split1.remaining.length, 3);
  assert.ok(Math.abs(split1.remaining[0].xM - 2.0) < 1e-6);
  assert.deepEqual(split1.destination, { xM: 4, yM: 4 });

  // Robot far off-path (> 1.25m) -> keeps full path in remaining, empty traversed
  const splitOff = interp.splitPlannedPathByProgress(lPath, { xM: 2.0, yM: 3.0 });
  assert.equal(splitOff.traversed.length, 0);
  assert.equal(splitOff.remaining.length, 3);
  assert.deepEqual(splitOff.destination, { xM: 4, yM: 4 });
});

test('parseRobotRealtimeSseChunk parses multi-frame chunks, keepalives, partial remainders, and ignores bad JSON', () => {
  const chunk1 = [
    ': keep-alive\r\n\r\n',
    'event: robot-pose\r\n',
    'data: {"robotId":"r-1","mapId":"m-1","sequenceNo":10,"pose":{"xM":1.2,"yM":2.3,"yawRad":0.5}}\r\n\r\n',
    'event: robot-state\r\n',
    'data: {broken-json}\r\n\r\n',
    'event: robot-state\r\n',
    'data: {"mqttConnected":true,',
  ].join('');

  const r1 = streamMod.parseRobotRealtimeSseChunk(chunk1);
  assert.equal(r1.events.length, 1);
  assert.equal(r1.events[0].eventName, 'robot-pose');
  assert.equal(r1.events[0].data.sequenceNo, 10);
  assert.ok(r1.remainder.includes('event: robot-state'));

  const chunk2 = `${r1.remainder}"heartbeatFresh":true,"robot":{"robotId":"r-1","status":"BUSY"}}\n\n`;
  const r2 = streamMod.parseRobotRealtimeSseChunk(chunk2);
  assert.equal(r2.events.length, 1);
  assert.equal(r2.events[0].eventName, 'robot-state');
  assert.equal(r2.events[0].data.robot.status, 'BUSY');
  assert.equal(r2.remainder, '');
});

test('RobotPoseOrderingGuard prevents regressions, blocks stale HTTP snapshots, and preserves new navigationPlan', () => {
  const guard = new streamMod.RobotPoseOrderingGuard('r-1');

  // 1. Initial SSE pose seq=10
  const a1 = guard.applySsePose(
    {
      robotId: 'r-1',
      mapId: 'm-1',
      navigationSessionId: 'nav-1',
      sequenceNo: 10,
      capturedAt: '2026-11-23T10:00:10.000Z',
      pose: { xM: 2.0, yM: 1.0, yawRad: 0.2 },
    },
    10_000
  );
  assert.equal(a1.accepted, true);
  assert.equal(a1.update.poseEpoch, 1);
  assert.equal(a1.update.source, 'sse-pose');

  // 2. Out-of-order seq=9 rejected
  const a2 = guard.applySsePose(
    {
      robotId: 'r-1',
      mapId: 'm-1',
      navigationSessionId: 'nav-1',
      sequenceNo: 9,
      capturedAt: '2026-11-23T10:00:09.000Z',
      pose: { xM: 1.5, yM: 1.0, yawRad: 0.1 },
    },
    10_100
  );
  assert.equal(a2.accepted, false);
  assert.equal(a2.reason, 'sequence_regression');

  // 3. SSE state arrives 200ms later with new navigationPlan.points AND slightly older pose
  // Must keep source='sse-state' so MapScreen updates plannedPath, while preserving fresher SSE pose (xM=2.0)
  const a3 = guard.applySnapshot(
    {
      robot: { robotId: 'r-1', status: 'BUSY' },
      mqttConnected: true,
      heartbeatFresh: true,
      latestPose: {
        robotId: 'r-1',
        mapId: 'm-1',
        xM: 1.8,
        yM: 1.0,
        yawRad: 0.15,
        fresh: true,
        capturedAt: '2026-11-23T10:00:09.500Z',
      },
      navigationPlan: {
        mapId: 'm-1',
        sessionId: 'nav-1',
        points: [
          { xM: 2.0, yM: 1.0 },
          { xM: 5.0, yM: 1.0 },
        ],
      },
    },
    { source: 'sse-state', nowMs: 10_200 }
  );
  assert.equal(a3.accepted, true);
  assert.equal(a3.update.source, 'sse-state');
  assert.equal(a3.update.pose.xM, 2.0);
  assert.equal(a3.update.snapshot.navigationPlan.points.length, 2);

  // 4. Slow HTTP snapshot started at t=9500 (before sse-state at 10200) must be rejected
  const a4 = guard.applySnapshot(
    {
      robot: { robotId: 'r-1', status: 'IDLE' },
      mqttConnected: true,
      heartbeatFresh: true,
      latestPose: { robotId: 'r-1', mapId: 'm-1', xM: 0.5, yM: 0.5, yawRad: 0, fresh: true },
    },
    { source: 'http-snapshot', requestStartedAtMs: 9_500, nowMs: 10_300 }
  );
  assert.equal(a4.accepted, false);
  assert.equal(a4.reason, 'stale_http_snapshot');

  // 5. Map or navigationSession change bumps poseEpoch so interpolator snaps immediately
  const a5 = guard.applySsePose(
    {
      robotId: 'r-1',
      mapId: 'm-2',
      navigationSessionId: 'nav-2',
      sequenceNo: 1,
      capturedAt: '2026-11-23T10:00:12.000Z',
      pose: { xM: 0.1, yM: 0.2, yawRad: 0 },
    },
    12_000
  );
  assert.equal(a5.accepted, true);
  assert.equal(a5.update.poseEpoch, 2);
  assert.equal(a5.update.pose.mapId, 'm-2');
});
