import { create } from 'zustand';

export interface WebNotice {
  kind: 'emergency' | 'notice' | 'delivery';
  key?: string;
  open?: () => void;
}

interface WebAlertState {
  notice: WebNotice | null;
  alertsUnavailable: boolean;
  sessionsUnavailable: boolean;
}

const initialState: WebAlertState = {
  notice: null, alertsUnavailable: false, sessionsUnavailable: false,
};

// Ephemeral foreground feedback, without patient data in the page title or storage.
export const useWebAlertStore = create<WebAlertState>(() => initialState);

export function showWebNotice(notice: WebNotice) {
  const current = useWebAlertStore.getState().notice;
  if (current?.kind === 'emergency' && notice.kind !== 'emergency') return;
  useWebAlertStore.setState({ notice });
}

export function clearWebAlertState() {
  useWebAlertStore.setState(initialState);
}
