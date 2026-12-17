import { Platform, Vibration } from 'react-native';
import { playStaffTone } from '../../utils/staffAudio';

export const DELIVERY_VIBRATION_DURATION_MS = 180;

export type DeliverySignalOutcome = 'vibration' | 'web_chime' | 'none';

export interface DeliverySignalDeps {
  platformOS?: string;
  vibrate?: (pattern?: number | number[]) => void;
  playWebChime?: () => boolean;
  navigatorVibrate?: (pattern: number) => unknown;
}

export function playDeliveryWebTing(): boolean {
  return playStaffTone('delivery');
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
