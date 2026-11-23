import { create } from 'zustand';
import { apiClient } from '../api/client';
import { facilityApi } from '../api/modules/facility.api';
import { RoomDto } from '../api/types';
import { useAuthStore } from './useAuthStore';

const ROOMS_CACHE_TTL_MS = 60_000;

interface SosDutyRoomsState {
  scopeKey: string;
  rooms: RoomDto[];
  fetchedAt: number;
  isLoading: boolean;
  ensureRoomsLoaded: (force?: boolean) => Promise<RoomDto[]>;
  invalidate: () => void;
}

let inFlightKey = '';
let inFlightPromise: Promise<RoomDto[]> | null = null;

function currentScopeKey(): string {
  const { user, token } = useAuthStore.getState();
  return `${apiClient.getBaseUrl()}::${user?.accountId || user?.username || 'anon'}::${
    token ? token.slice(-10) : 'none'
  }`;
}

export const useSosDutyStore = create<SosDutyRoomsState>((set, get) => ({
  scopeKey: '',
  rooms: [],
  fetchedAt: 0,
  isLoading: false,

  invalidate: () => {
    inFlightKey = '';
    inFlightPromise = null;
    set({ fetchedAt: 0, rooms: [] });
  },

  ensureRoomsLoaded: async (force = false) => {
    if (!useAuthStore.getState().token) {
      return [];
    }
    const scope = currentScopeKey();
    const state = get();
    const sameScope = state.scopeKey === scope;
    const isFresh =
      sameScope && state.fetchedAt > 0 && Date.now() - state.fetchedAt < ROOMS_CACHE_TTL_MS;

    if (!force && isFresh && state.rooms.length > 0) {
      return state.rooms;
    }

    if (!force && inFlightPromise && inFlightKey === scope) {
      return inFlightPromise;
    }

    set({
      isLoading: true,
      ...(sameScope ? {} : { scopeKey: scope, rooms: [], fetchedAt: 0 }),
    });

    const reqPromise = (async () => {
      try {
        const rooms = await facilityApi.getAllRooms().catch(() => [] as RoomDto[]);
        if (currentScopeKey() !== scope) {
          return [];
        }
        set({
          scopeKey: scope,
          rooms,
          fetchedAt: Date.now(),
          isLoading: false,
        });
        return rooms;
      } finally {
        if (inFlightKey === scope) {
          inFlightKey = '';
          inFlightPromise = null;
        }
        set({ isLoading: false });
      }
    })();

    inFlightKey = scope;
    inFlightPromise = reqPromise;
    return reqPromise;
  },
}));

useAuthStore.subscribe((state, prevState) => {
  if (!state.token && prevState.token) {
    useSosDutyStore.getState().invalidate();
  }
});
