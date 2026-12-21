const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const sdk = require('livekit-client');
const { RoomEvent, Track, DisconnectReason } = sdk;

const source = fs.readFileSync(path.resolve(__dirname, '../src/components/media/webRoom.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});
const originSource = fs.readFileSync(path.resolve(__dirname, '../src/components/media/secureMediaOrigin.ts'), 'utf8');
const origin = {};
new Function('exports', ts.transpileModule(originSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(origin);
const flush = () => new Promise(resolve => setImmediate(resolve));

function participant(id) {
  const trackPublications = new Map();
  return {
    identity: `robot-${id}`,
    trackPublications,
    publish(kind) {
      const publication = {
        kind,
        source: kind === Track.Kind.Video ? Track.Source.Camera : Track.Source.Microphone,
        isSubscribed: false,
        setSubscribed(enabled) { this.isSubscribed = enabled; },
      };
      trackPublications.set(kind, publication);
      return publication;
    },
  };
}

class MediaElement extends EventTarget {
  muted = false;
  srcObject = null;
  readyState = 0;
  async play() {}
  pause() {}
  firstFrame() {
    this.readyState = 4;
    this.videoWidth = 640;
    this.videoHeight = 480;
    this.dispatchEvent(new Event('loadeddata'));
    this.dispatchEvent(new Event('playing'));
  }
}

function setup(t, mode, { connect, microphone, livekitUrl = 'wss://media.invalid', onPlaybackBlocked } = {}) {
  const robot = participant('A');
  const other = participant('B');
  const camera = robot.publish(Track.Kind.Video);
  const mic = robot.publish(Track.Kind.Audio);
  const otherCamera = other.publish(Track.Kind.Video);
  const video = new MediaElement();
  const audio = mode === 'ASSIST' ? new MediaElement() : null;
  const events = [];
  const micCalls = [];
  let room;
  class Room extends EventEmitter {
    remoteParticipants = new Map([[robot.identity, robot], [other.identity, other]]);
    canPlaybackAudio = true;
    starts = 0;
    disconnected = false;
    localParticipant = {
      isMicrophoneEnabled: false,
      setMicrophoneEnabled: async enabled => {
        micCalls.push(enabled);
        const publication = await microphone?.(enabled);
        this.localParticipant.isMicrophoneEnabled = enabled;
        return publication;
      },
    };
    constructor() { super(); room = this; }
    async connect(url, token, options) {
      this.connection = { url, token, options };
      await connect?.();
      this.emit(RoomEvent.Connected);
    }
    async startAudio() { this.starts++; this.canPlaybackAudio = true; }
    async disconnect() { this.disconnected = true; }
  }

  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (name === './secureMediaOrigin') return origin;
    assert.equal(name, 'livekit-client');
    return { ...sdk, Room, setLogLevel() {} };
  }, mod, mod.exports);
  const controller = mod.exports.startWebRoom({
    livekitUrl, onPlaybackBlocked, livekitToken: 'session-token', existingSessionId: 'sample',
    robotId: 'A', mode, video, audio, onEvent: event => events.push(event),
  });
  t.after(() => controller.close());

  // Also emulate unsolicited tracks to test filtering independently of server-side subscriptions.
  function deliver(publication, owner = robot) {
    const track = {
      kind: publication.kind,
      source: publication.source,
      attach(element) { element.srcObject = this; return element; },
      detach(element) { if (element?.srcObject === this) element.srcObject = null; },
    };
    publication.track = track;
    room.emit(RoomEvent.TrackSubscribed, track, publication, owner);
    return track;
  }
  return {
    controller, get room() { return room; }, robot, other, camera, otherCamera, mic, video, audio, events,
    last: type => events.findLast(event => event.type === type), deliver, micCalls,
  };
}

test('only root HTTPS and WSS media origins are accepted and no staff data is sent in a URL', async t => {
  for (const url of ['http://media.invalid', 'ws://media.invalid', 'https://host/path', 'wss://host?token=x',
    'https://user:pass@host', 'https://example.invalid#x', '//host', '', undefined]) {
    assert.equal(origin.secureMediaOrigin(url), null);
  }
  const s = setup(t, 'MONITOR', { livekitUrl: 'https://media.invalid:8443/' });
  await flush();
  assert.equal(s.room.connection.url, 'wss://media.invalid:8443');
  assert.equal(s.room.connection.token, 'session-token');
});

test('a blocked inline video can resume with a tap, without opening a second session or a mic', async t => {
  const changes = [];
  const s = setup(t, 'MONITOR', { onPlaybackBlocked: value => changes.push(value) });
  await flush();
  const connection = s.room.connection;
  s.video.play = async () => { throw Object.assign(Error('blocked'), { name: 'NotAllowedError' }); };
  s.deliver(s.camera);
  await flush();
  assert.deepEqual(changes, [true]);
  s.video.play = async () => s.video.firstFrame();
  s.controller.playVideo();
  await flush();
  assert.deepEqual(changes, [true, false]);
  assert.equal(s.last('status').status, 'CONNECTED');
  assert.equal(s.room.connection, connection);
  assert.deepEqual(s.micCalls, []);
});

test('an unlabelled camera source must have a camera name and belong to the exact robot', async t => {
  const s = setup(t, 'MONITOR');
  await flush();
  const pub = { ...s.camera, source: Track.Source.Unknown, trackName: 'camera' };
  s.deliver(pub, s.other);
  s.deliver({ ...pub, trackName: 'screen' });
  s.deliver({ ...pub, source: Track.Source.ScreenShare });
  assert.equal(s.video.srcObject, null);
  const track = s.deliver(pub);
  assert.equal(s.video.srcObject, track);
});

test('MONITOR renders the requested robot only, waits for a frame and never enables audio', async t => {
  const s = setup(t, 'MONITOR');
  await flush();
  assert.equal(s.room.connection.url, 'wss://media.invalid');
  assert.equal(s.room.connection.token, 'session-token');
  assert.equal(s.room.connection.options.autoSubscribe, false);
  assert.equal(s.camera.isSubscribed, true);
  assert.equal(s.otherCamera.isSubscribed, false);
  assert.equal(s.mic.isSubscribed, false);
  s.deliver(s.otherCamera, s.other);
  s.deliver(s.mic);
  assert.equal(s.video.srcObject, null);
  const track = s.deliver(s.camera);
  await flush();
  assert.equal(s.video.srcObject, track);
  assert.equal(s.video.muted, true);
  assert.equal(s.last('status').status, 'ROOM_CONNECTED');
  s.video.firstFrame();
  assert.equal(s.last('status').status, 'CONNECTED');
  s.controller.toggleMic();
  s.controller.toggleAudio();
  await flush();
  assert.deepEqual(s.micCalls, []);
  assert.equal(s.room.starts, 0);
});

test('MONITOR resubscribes to video on reconnection and filters late publications', async t => {
  const s = setup(t, 'MONITOR');
  await flush();
  s.room.emit(RoomEvent.Reconnecting);
  const replacement = s.robot.publish(Track.Kind.Video);
  s.room.emit(RoomEvent.Reconnected);
  assert.equal(replacement.isSubscribed, true);
  const late = s.other.publish(Track.Kind.Audio);
  s.room.emit(RoomEvent.TrackPublished, late, s.other);
  assert.equal(late.isSubscribed, false);
  const screen = s.robot.publish(Track.Kind.Video);
  screen.source = Track.Source.ScreenShare;
  s.room.emit(RoomEvent.TrackPublished, screen, s.robot);
  assert.equal(screen.isSubscribed, false);
  const next = s.robot.publish(Track.Kind.Video);
  s.room.emit(RoomEvent.TrackPublished, next, s.robot);
  assert.equal(next.isSubscribed, true);
});

test('ASSIST receives robot audio and video and responds to mic and speaker buttons', async t => {
  const s = setup(t, 'ASSIST');
  await flush();
  assert.equal(s.room.connection.options.autoSubscribe, false);
  assert.equal(s.camera.isSubscribed, true);
  assert.equal(s.mic.isSubscribed, true);
  assert.equal(s.otherCamera.isSubscribed, false);
  const wrongAudio = s.other.publish(Track.Kind.Audio);
  s.deliver(wrongAudio, s.other);
  assert.equal(s.audio.srcObject, null);
  const audioTrack = s.deliver(s.mic);
  s.deliver(s.camera);
  s.video.firstFrame();
  await flush();
  assert.equal(s.audio.srcObject, audioTrack);
  assert.equal(s.last('mic').enabled, true);
  s.controller.toggleMic();
  await flush();
  assert.equal(s.last('mic').enabled, false);
  s.controller.toggleMic();
  await flush();
  assert.deepEqual(s.micCalls, [true, false, true]);
  s.controller.toggleAudio();
  await flush();
  assert.equal(s.last('audio').muted, true);
  assert.ok(s.audio.muted || !s.audio.srcObject);
  s.controller.toggleAudio();
  await flush();
  assert.equal(s.last('audio').muted, false);
  assert.equal(s.audio.srcObject, audioTrack);
});

test('denying microphone access preserves incoming video and permits a later retry', async t => {
  let denied = true;
  const s = setup(t, 'ASSIST', { microphone(enabled) {
    if (enabled && denied) throw new DOMException('Not allowed', 'NotAllowedError');
  } });
  await flush();
  assert.equal(s.last('mic').enabled, false);
  assert.ok(s.last('mic').error);
  s.deliver(s.camera);
  s.video.firstFrame();
  assert.equal(s.last('status').status, 'CONNECTED');
  denied = false;
  s.controller.toggleMic();
  await flush();
  assert.equal(s.last('mic').enabled, true);
});

test('closing during a pending connection prevents stale events and microphone capture', async t => {
  const gate = Promise.withResolvers();
  const s = setup(t, 'ASSIST', { connect: () => gate.promise });
  await flush();
  s.controller.close();
  const count = s.events.length;
  gate.resolve();
  await flush();
  s.deliver(s.camera);
  s.video.firstFrame();
  s.room.emit(RoomEvent.Disconnected, DisconnectReason.DUPLICATE_IDENTITY);
  assert.equal(s.room.disconnected, true);
  assert.equal(s.events.length, count);
  assert.deepEqual(s.micCalls, []);
  assert.equal(s.video.srcObject, null);
});

test('connection failure is visible without leaking credentials or activating the mic', async t => {
  const s = setup(t, 'ASSIST', { connect() { throw Error('session-token'); } });
  await flush();
  assert.equal(s.last('status').status, 'ERROR');
  assert.doesNotMatch(JSON.stringify(s.events), /session-token/);
  assert.deepEqual(s.micCalls, []);
});

test('MONITOR times out even if the robot never publishes video and releases the room', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(t, 'MONITOR');
  s.robot.trackPublications.clear();
  await flush();
  assert.equal(s.last('status').status, 'ROOM_CONNECTED');
  t.mock.timers.tick(15_000);
  assert.equal(s.last('status').status, 'TIMEOUT');
  assert.ok(s.last('status').error);
  assert.equal(s.room.disconnected, true);
  assert.equal(s.room.listenerCount(RoomEvent.TrackSubscribed), 0);
  assert.deepEqual(s.micCalls, []);
});

test('audio controls remain available during ASSIST if video is late', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(t, 'ASSIST');
  await flush();
  const track = s.deliver(s.mic);
  t.mock.timers.tick(15_000);
  assert.equal(s.last('status').status, 'TIMEOUT');
  assert.equal(s.room.disconnected, false);
  assert.equal(s.audio.srcObject, track);
  await s.controller.toggleMic();
  assert.equal(s.last('mic').enabled, false);
  s.deliver(s.camera);
  s.video.firstFrame();
  assert.equal(s.last('status').status, 'CONNECTED');
});

test('a blocked speaker can be enabled by a user gesture', async t => {
  const s = setup(t, 'ASSIST');
  await flush();
  s.deliver(s.mic);
  await flush();
  s.room.canPlaybackAudio = false;
  s.room.emit(RoomEvent.AudioPlaybackStatusChanged, false);
  assert.ok(s.last('audio').error);
  assert.equal(s.last('audio').muted, true);
  s.controller.toggleAudio();
  assert.equal(s.room.starts, 1, 'startAudio must run within the user gesture');
  await flush();
  assert.equal(s.last('audio').muted, false);
  assert.ok(!s.last('audio').error);
});

test('ASSIST distinguishes video from missing or muted robot audio and clears on recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(t, 'ASSIST');
  await flush();
  s.deliver(s.camera);
  s.video.firstFrame();
  t.mock.timers.tick(5000);
  assert.equal(s.last('status').status, 'CONNECTED');
  assert.match(s.last('audio').error, /micro của robot/);
  const audio = s.deliver(s.mic);
  await flush();
  assert.equal(s.last('audio').error, undefined);
  audio.isMuted = true;
  s.room.emit(RoomEvent.TrackMuted, s.mic);
  assert.match(s.last('audio').error, /micro của robot/);
  audio.isMuted = false;
  s.room.emit(RoomEvent.TrackUnmuted, s.mic);
  await flush();
  assert.equal(s.last('audio').error, undefined);
  s.room.emit(RoomEvent.TrackUnsubscribed, audio);
  t.mock.timers.tick(5000);
  assert.match(s.last('audio').error, /micro của robot/);
});

test('microphone permission resolving after close immediately stops the new track', async t => {
  const gate = Promise.withResolvers();
  const s = setup(t, 'ASSIST', { microphone: () => gate.promise });
  await flush();
  assert.deepEqual(s.micCalls, [true]);
  s.controller.close();
  const count = s.events.length;
  const stop = t.mock.fn();
  gate.resolve({ track: { stop } });
  await flush();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(s.events.length, count);
});

test('disconnect detaches tracks without reporting a voluntary end', async t => {
  const s = setup(t, 'ASSIST');
  await flush();
  s.deliver(s.mic);
  s.deliver(s.camera);
  s.video.firstFrame();
  s.room.emit(RoomEvent.Disconnected, DisconnectReason.ROOM_DELETED);
  await flush();
  assert.equal(s.last('status').status, 'DISCONNECTED');
  assert.equal(s.video.srcObject, null);
  assert.equal(s.audio.srcObject, null);
  assert.equal(s.room.disconnected, true);
  assert.equal(s.events.some(event => event.status === 'ENDED'), false);
});
