// One context per web page. Never enqueue an alert while waiting for permission.
const tones = {
  // Hz, offset, duration, gain
  emergency: [[880, 0, .125, .32], [1174.66, .095, .145, .36], [880, .34, .125, .32], [1318.51, .435, .265, .4]],
  notice: [[987.77, 0, .14, .24], [1318.51, .11, .22, .28]],
  delivery: [[1046.5, 0, .11, .22], [1568, .075, .2, .22]],
  scan: [[880, 0, .18, .25], [1318.51, .095, .32, .28]],
  error: [[494, 0, .12, .18], [330, .12, .17, .2]],
} as const;
type Tone = keyof typeof tones;
type AudioStatus = 'unsupported' | 'locked' | 'ready';
let context: AudioContext | undefined;
const active = new Map<OscillatorNode, GainNode>();
const listeners = new Set<() => void>();
let generation = 0;
let failed = false;
let pendingResume = false;

function constructorForAudio() {
  return globalThis.AudioContext || (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

function update() {
  listeners.forEach(listener => listener());
}

export function watchStaffAudio(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function staffAudioStatus(): AudioStatus {
  if (!constructorForAudio()) return 'unsupported';
  return !failed && context?.state === 'running' ? 'ready' : 'locked';
}

export function vibrateWeb(pattern: number | number[]): boolean {
  try {
    return typeof navigator.vibrate === 'function' && navigator.vibrate(pattern) !== false;
  } catch {
    return false;
  }
}

function detach(osc: OscillatorNode, gain: GainNode) {
  active.delete(osc);
  osc.onended = null;
  try { osc.disconnect(); } catch {}
  try { gain.disconnect(); } catch {}
}

export function stopStaffTones() {
  generation++;
  active.forEach((gain, osc) => {
    try { osc.stop(); } catch {}
    detach(osc, gain);
  });
}

export function unlockStaffAudio() {
  const AudioCtor = constructorForAudio();
  if (!AudioCtor || (typeof document !== 'undefined' && document.hidden)) return;
  try {
    if (!context || context.state === 'closed') {
      const next = new AudioCtor();
      context = next;
      next.onstatechange = () => {
        if (context !== next) return;
        if (next.state !== 'running') stopStaffTones();
        update();
      };
      update();
    }
    // Safari also enters "interrupted" on lock or after changing apps.
    if (context.state !== 'running') {
      const current = context;
      pendingResume = true;
      void current.resume().catch(() => {}).finally(() => {
        if (current === context) {
          pendingResume = false;
          update();
        }
      });
    }
  } catch {
    pendingResume = false;
    update();
  }
}

export function installStaffAudio() {
  const gestures = ['touchend', 'click', 'keydown'];
  const stop = () => {
    stopStaffTones();
    vibrateWeb(0);
  };
  const onVisibility = () => {
    if (document.hidden) stop();
    else if (context) unlockStaffAudio();
  };
  for (const event of gestures) window.addEventListener(event, unlockStaffAudio, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', onVisibility);
  return () => {
    for (const event of gestures) window.removeEventListener(event, unlockStaffAudio, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('pageshow', onVisibility);
    stop();
    const previous = context;
    context = undefined;
    pendingResume = false;
    void previous?.close().catch(() => {});
  };
}

export function playStaffTone(kind: Tone): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false;
  if ((!context || context.state !== 'running') && !pendingResume) unlockStaffAudio();
  if (!context || context.state !== 'running') return false;
  if (kind === 'emergency') stopStaffTones();
  else if (active.size) return false;
  const now = context.currentTime;
  try {
    for (const [freq, offset, duration, peak] of tones[kind]) {
      const osc = context.createOscillator();
      const gain = context.createGain();
      active.set(osc, gain);
      osc.onended = () => detach(osc, gain);
      const start = now + offset;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + .008);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      osc.connect(gain);
      gain.connect(context.destination);
      osc.start(start);
      osc.stop(start + duration + .02);
    }
    failed = false;
    update();
    return true;
  } catch {
    stopStaffTones();
    failed = true;
    update();
    return false;
  }
}

// Only an explicit test can wait briefly for resume. Ending a ring invalidates it too.
export async function testStaffAudio(): Promise<boolean> {
  stopStaffTones();
  const request = generation;
  unlockStaffAudio();
  if (!context) return false;
  if (context.state !== 'running') {
    await new Promise<void>(resolve => {
      const finish = () => {
        unsubscribe();
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 1200);
      const unsubscribe = watchStaffAudio(() => {
        if (context?.state === 'running' || request !== generation) finish();
      });
    });
  }
  return request === generation && context?.state === 'running' && playStaffTone('notice');
}
