import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuthStore } from '../../store/useAuthStore';

const entryPath = /^\/_expo\/static\/js\/web\/AppEntry-([a-f0-9]{32})\.js$/i;

// Switching Staff accounts does not reload the document. Only offer an update,
// so an in-progress camera review, SOS call or form is never forcibly closed.
export function WebUpdateNotice() {
  const account = useAuthStore(state => state.user?.accountId);
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined' || window.location.protocol !== 'https:') return;
    const current = Array.from(document.scripts, script => script.getAttribute('src') || '')
      .find(src => entryPath.test(src));
    if (!current) return;
    let checking = false;
    const controller = new AbortController();
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const res = await fetch('/', {
          cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
        });
        if (!res.ok) return;
        const html = await res.text();
        const latest = html.match(/<script\b[^>]*\bsrc=["'](\/_expo\/static\/js\/web\/AppEntry-[a-f0-9]{32}\.js)["']/i)?.[1];
        if (latest && !controller.signal.aborted) setAvailable(latest !== current);
      } catch {
        // Keep working on the current build when offline or during a deployment.
      } finally {
        checking = false;
      }
    };
    void check();
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 5 * 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [account]);

  if (!available) return null;
  return (
    <View style={styles.bar}>
      <Text style={styles.message} accessibilityLiveRegion="polite">Đã có phiên bản mới</Text>
      <Pressable accessibilityRole="button" onPress={() => window.location.reload()} style={styles.button}>
        <Text style={styles.label}>Tải lại</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E4F3F6', paddingHorizontal: 16 },
  message: { flex: 1, fontSize: 14, color: '#123D4B' },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  label: { fontSize: 14, fontWeight: '700', color: '#075F75' },
});
