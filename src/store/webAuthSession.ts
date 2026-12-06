import { Platform } from 'react-native';

type WebAuthSession = {
  token: string;
  refreshToken: string;
};

const storageKey = (baseUrl: string) => `mediassist.staff.session:${baseUrl}`;

export function readWebAuthSession(baseUrl: string): WebAuthSession | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(baseUrl));
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (typeof session?.token === 'string' && session.token &&
        typeof session?.refreshToken === 'string' && session.refreshToken) {
      return session;
    }
  } catch {
    // The app can still sign in when browser storage is unavailable.
  }
  writeWebAuthSession(baseUrl, null);
  return null;
}

export function writeWebAuthSession(baseUrl: string, session: WebAuthSession | null): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    if (session) {
      window.sessionStorage.setItem(storageKey(baseUrl), JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(storageKey(baseUrl));
    }
  } catch {
    // Browser storage is optional for an active session.
  }
}
