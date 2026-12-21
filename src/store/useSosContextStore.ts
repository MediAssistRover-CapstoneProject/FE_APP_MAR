import { create } from 'zustand';
import {
  buildSosScopeKey,
  buildSosUserScopeKey,
  EmergencyAlertKind,
  isTerminalIncidentStatus,
  normalizeScopePart,
  SosCompletedCallRecord,
} from '../screens/main/sosDecision';
import type { RestrictedMapMarker } from '../screens/main/restrictedIntrusionHelper';

export interface ActiveSosIncidentContext {
  incidentId: string;
  incidentType?: string | null;
  alertKind?: EmergencyAlertKind | null;
  status?: string | null;
  mapId?: string | null;
  updatedAt: number;
  confirmedAt?: number | null;
}

interface SosContextState {
  completedCallsByScope: Record<string, SosCompletedCallRecord>;
  routeInvalidationCounterByScope: Record<string, number>;
  activeIncidentByUserScope: Record<string, ActiveSosIncidentContext>;
  activeRestrictedByUserScope: Record<string, RestrictedMapMarker>;
  recordCompletedCall: (
    record: SosCompletedCallRecord,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  clearCompletedCall: (
    incidentId: string,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  setActiveSosIncident: (
    context: Omit<ActiveSosIncidentContext, 'updatedAt'> & { updatedAt?: number },
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  getActiveSosIncident: (
    serverUrl?: string | null,
    accountId?: string | null
  ) => ActiveSosIncidentContext | null;
  clearActiveSosIncident: (
    incidentId?: string | null,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  invalidateRouteForIncident: (
    incidentId: string,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  setActiveRestrictedZone: (
    marker: RestrictedMapMarker,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  getActiveRestrictedZone: (
    serverUrl?: string | null,
    accountId?: string | null
  ) => RestrictedMapMarker | null;
  clearActiveRestrictedZone: (
    alertId?: string | null,
    serverUrl?: string | null,
    accountId?: string | null
  ) => void;
  resetAll: () => void;
}

export const useSosContextStore = create<SosContextState>((set, get) => ({
  completedCallsByScope: {},
  routeInvalidationCounterByScope: {},
  activeIncidentByUserScope: {},
  activeRestrictedByUserScope: {},

  recordCompletedCall: (record, serverUrl, accountId) =>
    set((state) => {
      const key = buildSosScopeKey({
        serverUrl: serverUrl ?? record.serverUrl,
        accountId: accountId ?? record.accountId,
        incidentId: record.incidentId,
      });
      return {
        completedCallsByScope: {
          ...state.completedCallsByScope,
          [key]: record,
        },
      };
    }),

  clearCompletedCall: (incidentId, serverUrl, accountId) =>
    set((state) => {
      const key = buildSosScopeKey({ serverUrl, accountId, incidentId });
      if (!(key in state.completedCallsByScope)) return state;
      const next = { ...state.completedCallsByScope };
      delete next[key];
      return { completedCallsByScope: next };
    }),

  setActiveSosIncident: (context, serverUrl, accountId) =>
    set((state) => {
      const normalizedId = normalizeScopePart(context.incidentId);
      if (!normalizedId) return state;
      const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
      if (isTerminalIncidentStatus(context.status)) {
        const existing = state.activeIncidentByUserScope[userScopeKey];
        if (!existing || existing.incidentId !== normalizedId) return state;
        const nextActive = { ...state.activeIncidentByUserScope };
        delete nextActive[userScopeKey];
        return { activeIncidentByUserScope: nextActive };
      }
      const prev = state.activeIncidentByUserScope[userScopeKey];
      const nextEntry: ActiveSosIncidentContext = {
        incidentId: normalizedId,
        incidentType: context.incidentType ?? prev?.incidentType ?? null,
        alertKind: context.alertKind ?? prev?.alertKind ?? null,
        status: context.status ?? (prev?.incidentId === normalizedId ? prev.status : null) ?? null,
        mapId: context.mapId ?? (prev?.incidentId === normalizedId ? prev.mapId : null) ?? null,
        updatedAt: context.updatedAt ?? Date.now(),
        confirmedAt:
          context.confirmedAt !== undefined
            ? context.confirmedAt
            : prev?.incidentId === normalizedId
            ? prev.confirmedAt ?? null
            : null,
      };
      return {
        activeIncidentByUserScope: {
          ...state.activeIncidentByUserScope,
          [userScopeKey]: nextEntry,
        },
      };
    }),

  getActiveSosIncident: (serverUrl, accountId) => {
    const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
    return get().activeIncidentByUserScope[userScopeKey] || null;
  },

  clearActiveSosIncident: (incidentId, serverUrl, accountId) =>
    set((state) => {
      const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
      const existing = state.activeIncidentByUserScope[userScopeKey];
      if (!existing) return state;
      const targetId = normalizeScopePart(incidentId);
      if (targetId && existing.incidentId !== targetId) return state;
      const next = { ...state.activeIncidentByUserScope };
      delete next[userScopeKey];
      return { activeIncidentByUserScope: next };
    }),

  invalidateRouteForIncident: (incidentId, serverUrl, accountId) =>
    set((state) => {
      const key = buildSosScopeKey({ serverUrl, accountId, incidentId });
      const normalizedId = normalizeScopePart(incidentId);
      const serverPrefix = `${normalizeScopePart(serverUrl) || 'default-server'}::`;
      let activeUpdated = false;
      const nextActive = { ...state.activeIncidentByUserScope };

      if (accountId) {
        const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
        const existing = nextActive[userScopeKey];
        if (existing && (!normalizedId || existing.incidentId === normalizedId)) {
          delete nextActive[userScopeKey];
          activeUpdated = true;
        }
      } else if (normalizedId) {
        for (const [scopeKey, entry] of Object.entries(nextActive)) {
          if (scopeKey.startsWith(serverPrefix) && entry.incidentId === normalizedId) {
            delete nextActive[scopeKey];
            activeUpdated = true;
          }
        }
      }

      return {
        routeInvalidationCounterByScope: {
          ...state.routeInvalidationCounterByScope,
          [key]: (state.routeInvalidationCounterByScope[key] || 0) + 1,
        },
        ...(activeUpdated ? { activeIncidentByUserScope: nextActive } : {}),
      };
    }),

  setActiveRestrictedZone: (marker, serverUrl, accountId) =>
    set((state) => {
      const normalizedId = normalizeScopePart(marker?.alertId);
      if (!normalizedId) return state;
      const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
      return {
        activeRestrictedByUserScope: {
          ...state.activeRestrictedByUserScope,
          [userScopeKey]: {
            ...marker,
            alertId: marker.alertId.trim(),
            updatedAt: marker.updatedAt || Date.now(),
          },
        },
      };
    }),

  getActiveRestrictedZone: (serverUrl, accountId) => {
    const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
    return get().activeRestrictedByUserScope[userScopeKey] || null;
  },

  clearActiveRestrictedZone: (alertId, serverUrl, accountId) =>
    set((state) => {
      const userScopeKey = buildSosUserScopeKey({ serverUrl, accountId });
      const existing = state.activeRestrictedByUserScope[userScopeKey];
      if (!existing) return state;
      const targetId = normalizeScopePart(alertId);
      if (targetId && normalizeScopePart(existing.alertId) !== targetId) return state;
      const next = { ...state.activeRestrictedByUserScope };
      delete next[userScopeKey];
      return { activeRestrictedByUserScope: next };
    }),

  resetAll: () =>
    set({
      completedCallsByScope: {},
      routeInvalidationCounterByScope: {},
      activeIncidentByUserScope: {},
      activeRestrictedByUserScope: {},
    }),
}));
