// LiveKit takes a signaling origin, never an API path or a URL carrying credentials.
export function secureMediaOrigin(value: string): string | null {
  if (typeof value !== 'string' || !/^(?:https|wss):\/\/[^/@\\?#\s]+\/?$/i.test(value)) return null;
  try {
    // React Native's URL implementation only parses hostnames for HTTP(S).
    const url = new URL(value.replace(/^(?:wss|https):/i, 'https:'));
    if (!url.hostname || url.username || url.password || url.pathname !== '/') return null;
    return 'wss://' + url.host;
  } catch {
    return null;
  }
}
