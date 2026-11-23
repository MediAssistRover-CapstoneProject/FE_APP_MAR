import { Platform } from 'react-native';
import type { AudioPlayer } from 'expo-audio';

const CHIME_ASSET = require('../../../assets/sounds/qr-success-chime.wav');

let audioModePromise: Promise<void> | null = null;
let sharedPlayer: AudioPlayer | null = null;

function loadExpoAudio(): typeof import('expo-audio') | null {
  try {
    return require('expo-audio') as typeof import('expo-audio');
  } catch {
    return null;
  }
}

async function ensureAudioModeConfigured(
  expoAudio: typeof import('expo-audio')
): Promise<void> {
  if (!audioModePromise) {
    audioModePromise = expoAudio
      .setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        interruptionMode: 'mixWithOthers',
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      })
      .catch(() => {
        audioModePromise = null;
      });
  }
  await audioModePromise;
}

function getOrCreatePlayer(expoAudio: typeof import('expo-audio')): AudioPlayer | null {
  if (sharedPlayer) return sharedPlayer;
  try {
    sharedPlayer = expoAudio.createAudioPlayer(CHIME_ASSET, {
      downloadFirst: true,
    });
    sharedPlayer.volume = 1;
    sharedPlayer.muted = false;
    return sharedPlayer;
  } catch {
    return null;
  }
}

/**
 * Nạp trước AudioPlayer native để phát tiếng "ting" tức thì khi robot xác thực QR/Face thành công.
 */
export function preloadNativeSuccessChime(): void {
  if (Platform.OS === 'web') return;
  const expoAudio = loadExpoAudio();
  if (!expoAudio) return;
  void ensureAudioModeConfigured(expoAudio);
  getOrCreatePlayer(expoAudio);
}

/**
 * Phát tiếng "ting" bằng native expo-audio (hoạt động cả khi iPhone gạt nút im lặng / WebView bị chặn).
 * Trả về false nếu native module chưa khả dụng để caller fallback sang WebView.
 */
export async function playNativeSuccessChime(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const expoAudio = loadExpoAudio();
  if (!expoAudio) return false;

  try {
    await ensureAudioModeConfigured(expoAudio);
    const player = getOrCreatePlayer(expoAudio);
    if (!player) return false;

    player.volume = 1;
    player.muted = false;
    await player.seekTo(0).catch(() => {});
    player.play();
    return true;
  } catch {
    return false;
  }
}
