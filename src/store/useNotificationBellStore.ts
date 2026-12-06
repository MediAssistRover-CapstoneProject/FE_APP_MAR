import { create } from 'zustand';
import { useAuthStore } from './useAuthStore';
import {
  loadBellSeenNotificationKeys,
  loadReadNotificationKeys,
  saveBellSeenNotificationKeys,
  saveReadNotificationKeys,
} from '../screens/main/deliveryNotificationStorage';
import { computeBellUnseenCount } from '../screens/main/facebookNotificationFeed';

function normalizeKeys(keys: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of keys || []) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function mergeKeyLists(existing: string[], incoming: Iterable<string>): {
  merged: string[];
  changed: boolean;
} {
  const seen = new Set(existing);
  const next = [...existing];
  let changed = false;
  for (const key of normalizeKeys(incoming)) {
    if (!seen.has(key)) {
      seen.add(key);
      next.push(key);
      changed = true;
    }
  }
  return { merged: next, changed };
}

export interface NotificationBellStoreState {
  scopeKey: string;
  hydratedScopeKey: string;
  candidateIds: string[];
  bellSeenKeys: string[];
  readKeys: string[];
  isBellTabFocused: boolean;
  unseenBellCount: number;
  hydrateScope: (scopeKey: string) => Promise<void>;
  syncCandidates: (candidateIds: string[]) => void;
  setBellTabFocused: (focused: boolean) => void;
  markBellOpened: () => void;
  markKeysRead: (keys: string[]) => void;
  markAllRead: (allKeys: string[]) => void;
  reset: () => void;
}

export const useNotificationBellStore = create<NotificationBellStoreState>((set, get) => ({
  scopeKey: '',
  hydratedScopeKey: '',
  candidateIds: [],
  bellSeenKeys: [],
  readKeys: [],
  isBellTabFocused: false,
  unseenBellCount: 0,

  hydrateScope: async (scopeKey: string) => {
    const normalizedScope = scopeKey.trim();
    if (!normalizedScope) {
      set({
        scopeKey: '',
        hydratedScopeKey: '',
        candidateIds: [],
        bellSeenKeys: [],
        readKeys: [],
        unseenBellCount: 0,
      });
      return;
    }

    if (get().hydratedScopeKey === normalizedScope) {
      return;
    }

    if (get().scopeKey !== normalizedScope) {
      set({ scopeKey: normalizedScope, hydratedScopeKey: '', candidateIds: [],
        bellSeenKeys: [], readKeys: [], unseenBellCount: 0 });
    }
    const [persistedSeen, persistedRead] = await Promise.all([
      loadBellSeenNotificationKeys(normalizedScope),
      loadReadNotificationKeys(normalizedScope),
    ]);

    if (get().scopeKey !== normalizedScope) {
      return;
    }

    const state = get();
    const seenMerge = mergeKeyLists(persistedSeen, state.bellSeenKeys);
    const readMerge = mergeKeyLists(persistedRead, state.readKeys);

    let nextBellSeen = seenMerge.merged;
    if (state.isBellTabFocused && state.candidateIds.length > 0) {
      const focusedMerge = mergeKeyLists(nextBellSeen, state.candidateIds);
      nextBellSeen = focusedMerge.merged;
      if (focusedMerge.changed) {
        void saveBellSeenNotificationKeys(normalizedScope, nextBellSeen);
      }
    }

    const { unseenCount } = computeBellUnseenCount({
      candidateIds: state.candidateIds,
      bellSeenKeys: nextBellSeen,
      isBellTabFocused: state.isBellTabFocused,
    });

    set({
      hydratedScopeKey: normalizedScope,
      bellSeenKeys: nextBellSeen,
      readKeys: readMerge.merged,
      unseenBellCount: unseenCount,
    });
  },

  syncCandidates: (candidateIds: string[]) => {
    const normalizedCandidates = normalizeKeys(candidateIds);
    const state = get();
    const scope = state.scopeKey;

    if (state.isBellTabFocused) {
      const { merged, changed } = mergeKeyLists(state.bellSeenKeys, normalizedCandidates);
      if (changed && scope) {
        void saveBellSeenNotificationKeys(scope, merged);
      }
      set({
        candidateIds: normalizedCandidates,
        bellSeenKeys: merged,
        unseenBellCount: 0,
      });
      return;
    }

    const { unseenCount } = computeBellUnseenCount({
      candidateIds: normalizedCandidates,
      bellSeenKeys: state.bellSeenKeys,
      isBellTabFocused: false,
    });
    set({
      candidateIds: normalizedCandidates,
      unseenBellCount: unseenCount,
    });
  },

  setBellTabFocused: (focused: boolean) => {
    const state = get();
    if (focused) {
      const { merged, changed } = mergeKeyLists(state.bellSeenKeys, state.candidateIds);
      if (changed && state.scopeKey) {
        void saveBellSeenNotificationKeys(state.scopeKey, merged);
      }
      set({
        isBellTabFocused: true,
        bellSeenKeys: merged,
        unseenBellCount: 0,
      });
      return;
    }

    const { unseenCount } = computeBellUnseenCount({
      candidateIds: state.candidateIds,
      bellSeenKeys: state.bellSeenKeys,
      isBellTabFocused: false,
    });
    set({
      isBellTabFocused: false,
      unseenBellCount: unseenCount,
    });
  },

  markBellOpened: () => {
    const state = get();
    const { merged, changed } = mergeKeyLists(state.bellSeenKeys, state.candidateIds);
    if (changed && state.scopeKey) {
      void saveBellSeenNotificationKeys(state.scopeKey, merged);
    }
    set({
      bellSeenKeys: merged,
      unseenBellCount: 0,
    });
  },

  markKeysRead: (keys: string[]) => {
    const state = get();
    const readRes = mergeKeyLists(state.readKeys, keys);
    const seenRes = mergeKeyLists(state.bellSeenKeys, keys);

    if (readRes.changed && state.scopeKey) {
      void saveReadNotificationKeys(state.scopeKey, readRes.merged);
    }
    if (seenRes.changed && state.scopeKey) {
      void saveBellSeenNotificationKeys(state.scopeKey, seenRes.merged);
    }

    const { unseenCount } = computeBellUnseenCount({
      candidateIds: state.candidateIds,
      bellSeenKeys: seenRes.merged,
      isBellTabFocused: state.isBellTabFocused,
    });

    if (readRes.changed || seenRes.changed || unseenCount !== state.unseenBellCount) {
      set({
        readKeys: readRes.merged,
        bellSeenKeys: seenRes.merged,
        unseenBellCount: unseenCount,
      });
    }
  },

  markAllRead: (allKeys: string[]) => {
    const state = get();
    const combined = [...state.candidateIds, ...allKeys];
    const readRes = mergeKeyLists(state.readKeys, combined);
    const seenRes = mergeKeyLists(state.bellSeenKeys, combined);

    if (readRes.changed && state.scopeKey) {
      void saveReadNotificationKeys(state.scopeKey, readRes.merged);
    }
    if (seenRes.changed && state.scopeKey) {
      void saveBellSeenNotificationKeys(state.scopeKey, seenRes.merged);
    }

    set({
      readKeys: readRes.merged,
      bellSeenKeys: seenRes.merged,
      unseenBellCount: 0,
    });
  },

  reset: () =>
    set({
      scopeKey: '',
      hydratedScopeKey: '',
      candidateIds: [],
      bellSeenKeys: [],
      readKeys: [],
      isBellTabFocused: false,
      unseenBellCount: 0,
    }),
}));

useAuthStore.subscribe((state, prevState) => {
  if ((!state.token && prevState.token) || state.user?.accountId !== prevState.user?.accountId) {
    useNotificationBellStore.getState().reset();
  }
});
