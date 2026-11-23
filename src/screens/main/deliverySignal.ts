import { Platform, Vibration } from 'react-native';

export const DELIVERY_VIBRATION_DURATION_MS = 180;

export type DeliverySignalOutcome = 'vibration' | 'web_chime' | 'none';

export interface DeliverySignalDeps {
  platformOS?: string;
  vibrate?: (pattern?: number | number[]) => void;
  playWebChime?: () => boolean;
  navigatorVibrate?: (pattern: number) => unknown;
}

/**
 * Phát một tiếng "ting" ngắn và nhẹ riêng cho thông báo nhận đơn giao hàng trên Web.
 * Tần số (1046.5 Hz -> 1568 Hz) tách biệt với âm quét QR và hoàn toàn độc lập với SOS.
 */
export function playDeliveryWebTing(): boolean {
  try {
    const AudioCtx =
      (globalThis as any)?.AudioContext || (globalThis as any)?.webkitAudioContext;
    if (typeof AudioCtx !== 'function') return false;

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }

    const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
    const notes = [
      { freq: 1046.5, start: 0, duration: 0.11 },
      { freq: 1568, start: 0.075, duration: 0.2 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t0 = now + note.start;
      const t1 = t0 + note.duration;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, t0);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t1 + 0.02);
    }

    if (typeof ctx.close === 'function') {
      setTimeout(() => {
        try {
          void ctx.close();
        } catch {
          // Bỏ qua nếu AudioContext đã đóng
        }
      }, 450);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Rung ngắn một lần trên Android/iOS (truyền số ms đơn lẻ để tránh lỗi rung kép trên iOS)
 * hoặc phát một tiếng "ting" ngắn trên Web khi tài khoản người nhận có đơn giao hàng mới.
 */
export function triggerNewDeliverySignal(deps?: DeliverySignalDeps): DeliverySignalOutcome {
  const platformOS = deps?.platformOS ?? Platform.OS;

  if (platformOS === 'web') {
    let vibrated = false;
    try {
      const nav = (globalThis as any)?.navigator;
      const navVibrate =
        deps?.navigatorVibrate ??
        (typeof nav?.vibrate === 'function' ? (p: number) => nav.vibrate(p) : undefined);
      if (typeof navVibrate === 'function') {
        const res = navVibrate(DELIVERY_VIBRATION_DURATION_MS);
        if (res !== false) {
          vibrated = true;
        }
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn rung
    }

    let chimed = false;
    try {
      const playWebChime = deps?.playWebChime ?? playDeliveryWebTing;
      chimed = Boolean(playWebChime());
    } catch {
      chimed = false;
    }

    if (chimed) return 'web_chime';
    if (vibrated) return 'vibration';
    return 'none';
  }

  try {
    const vibrate = deps?.vibrate ?? ((pattern?: number | number[]) => Vibration.vibrate(pattern));
    vibrate(DELIVERY_VIBRATION_DURATION_MS);
    return 'vibration';
  } catch {
    return 'none';
  }
}
