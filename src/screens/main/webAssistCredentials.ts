import type { MediaSessionJoinToken, MediaSessionResponse } from '../../api/modules/mediaSession.api';

interface AssistRequest {
  session: MediaSessionResponse;
  robotId: string;
  incidentId?: string;
  accountId: string;
  getJoinToken: (id: string) => Promise<MediaSessionJoinToken>;
  signal: AbortSignal;
  onWaiting: () => void;
}

function isStopPending(error: unknown): boolean {
  const e = error as { status?: number; code?: string; message?: string } | null;
  return (e?.status == null || e.status === 422)
    && (e?.code === 'MEDIA_ROBOT_STOP_PENDING' || /\bMEDIA_ROBOT_STOP_PENDING\b/.test(e?.message ?? ''));
}

function pause(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 800);
    signal.addEventListener('abort', finish, { once: true });
  });
}

// Only retry the short-lived ticket. Never repeat acknowledgement, acceptance or creation.
export async function waitForWebAssistCredentials({
  session, robotId, incidentId, accountId, getJoinToken, signal, onWaiting,
}: AssistRequest): Promise<MediaSessionJoinToken | undefined> {
  const matches = (value?: MediaSessionResponse) =>
    !!value?.sessionId && value.sessionId === session.sessionId && value.robotId === robotId
    && (value.incidentId || undefined) === incidentId && value.mode === 'ASSIST'
    && value.staffAccountId === accountId && ['ACTIVE', 'CONNECTING', 'RECONNECTING'].includes(value.state);
  if (!matches(session)) throw new Error('Phiên gọi không khớp với sự cố hoặc người đang trực. Hãy tải lại cảnh báo.');

  const deadline = Date.now() + 10_000;
  let waiting = false;
  while (!signal.aborted && Date.now() < deadline) {
    try {
      const credentials = await getJoinToken(session.sessionId);
      if (signal.aborted) return;
      if (waiting && Date.now() >= deadline) break;
      if (!matches(credentials?.session) || credentials.room !== `mar-${session.sessionId}`
        || credentials.identity !== `staff-${accountId}` || !credentials.token || !credentials.url) {
        throw new Error('Vé đàm thoại không khớp với phiên đang mở. Hãy tải lại cảnh báo.');
      }
      return credentials;
    } catch (error) {
      if (signal.aborted) return;
      if (!isStopPending(error)) throw error;
      if (!waiting) onWaiting();
      if (signal.aborted) return;
      waiting = true;
      await pause(signal);
    }
  }
  if (!signal.aborted) throw new Error('Robot chưa xác nhận đã dừng. Hãy chờ robot dừng rồi vào lại đàm thoại.');
}
