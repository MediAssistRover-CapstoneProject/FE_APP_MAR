const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const QRCode = require('qrcode');

const { outputText } = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, '../src/components/scanning/webQrCamera.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }
);
const flush = () => new Promise(resolve => setImmediate(resolve));

// Generate an inert, high-density code at the expected size of a delivery QR.
const payload = 'sample-data-only-'.repeat(14);
const qr = QRCode.create(payload).modules;
const size = (qr.size + 8) * 6;
const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
for (let y = 0; y < qr.size * 6; y++) {
  for (let x = 0; x < qr.size * 6; x++) {
    if (!qr.get(Math.floor(y / 6), Math.floor(x / 6))) continue;
    const offset = 4 * ((y + 24) * size + x + 24);
    pixels.fill(0, offset, offset + 3);
  }
}

function setup(t, { getMedia, secure = true, ready = true } = {}) {
  const win = Object.assign(new EventTarget(), { isSecureContext: secure });
  const ctx = {
    drawImage(...args) { this.crop = args.slice(1); },
    getImageData: () => ({ data: pixels }),
  };
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: () => ({ getContext: () => ctx }),
  });
  const events = [];
  const requests = [];
  const track = Object.assign(new EventTarget(), { stops: 0, stop() { this.stops++; } });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const nav = {
    mediaDevices: {
      async getUserMedia(options) {
        requests.push(options);
        return getMedia ? getMedia(stream) : stream;
      },
    },
  };
  const video = Object.assign(new EventTarget(), {
    async play() {}, readyState: ready ? 2 : 0, currentTime: 1, videoWidth: size, videoHeight: size + 180,
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', 'window', 'document', 'navigator', outputText)(
    mod, mod.exports, require, win, doc, nav
  );
  const start = () => {
    const stop = mod.exports.startWebQrCamera(video, {
      onReady: () => events.push('ready'),
      onScan: data => events.push(data),
      onError: message => events.push(message),
    });
    t.after(stop);
    return stop;
  };
  return { start, track, ctx, doc, events, requests, video };
}

test('iPhone-compatible inline camera decodes one local QR without BarcodeDetector or createImageBitmap', async t => {
  const { start, track, ctx, events, requests, video } = setup(t);
  const stop = start();
  await flush();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].audio, false);
  assert.equal(requests[0].video.facingMode.ideal, 'environment');
  assert.ok(video.playsInline && video.muted);
  assert.deepEqual(ctx.crop, [0, 90, size, size, 0, 0, size, size]);
  assert.deepEqual(events, ['ready', payload]);
  assert.equal(track.stops, 1);
  assert.equal(video.srcObject, null);
  stop();
  assert.equal(track.stops, 1);
});

test('an insecure context never requests media and gives a usable alternative', async t => {
  const { start, events, requests } = setup(t, { secure: false });
  start();
  await flush();
  assert.match(events[0], /HTTPS.+Hiện mã QR/);
  assert.equal(requests.length, 0);
});

test('a permission denial is recoverable on retry', async t => {
  let first = true;
  const { start, events } = setup(t, { getMedia(stream) {
    if (first) {
      first = false;
      throw Object.assign(new Error('private detail'), { name: 'NotAllowedError' });
    }
    return stream;
  } });
  start();
  await flush();
  assert.match(events[0], /Cho phép/);
  assert.doesNotMatch(events[0], /private detail/);
  start();
  await flush();
  assert.deepEqual(events.slice(1), ['ready', payload]);
});

test('closing a pending permission request stops late tracks and ignores callbacks', async t => {
  let resolve;
  const { start, events, track } = setup(t, {
    getMedia: stream => new Promise(done => { resolve = () => done(stream); }),
  });
  const stop = start();
  stop();
  resolve();
  await flush();
  assert.equal(track.stops, 1);
  assert.deepEqual(events, []);
});

test('hiding the page stops capture, including before the first frame', async t => {
  const { start, doc, events, track, video } = setup(t, { ready: false });
  start();
  await flush();
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(track.stops, 1);
  assert.equal(video.srcObject, null);
  assert.equal(events.length, 1);
  assert.match(events[0], /Quét lại/);
});

test('a playback rejection closes the stream, without exposing browser error details', async t => {
  const { start, events, track, video } = setup(t);
  video.play = async () => { throw new Error('private detail'); };
  start();
  await flush();
  assert.equal(track.stops, 1);
  assert.equal(events.length, 1);
  assert.match(events[0], /Quét lại/);
  assert.doesNotMatch(events[0], /private detail/);
});
