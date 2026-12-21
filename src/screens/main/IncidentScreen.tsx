import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import {
  Bot,
  MapPin,
  CheckCircle2,
  Clock,
  Navigation,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Colors } from '../../constants/theme';
import { StaffHeader } from '../../components/common/StaffHeader';
import { apiClient } from '../../api/client';
import { incidentApi } from '../../api/modules/incident.api';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { userMessage } from '../../api/userMessage';
import { AlertResponse, IncidentResponse } from '../../api/types';
import { MainTabParamList } from '../../types/navigation';
import { useAuthStore } from '../../store/useAuthStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useSosContextStore } from '../../store/useSosContextStore';
import { classifyEmergencyAlertKind } from './sosDecision';
import { evaluateStaffSosDutyAccess } from './staffSosDuty';
import {
  buildRestrictedMapMarker,
  parseRestrictedIntrusionAlert,
} from './restrictedIntrusionHelper';

export const IncidentScreen: React.FC = () => {
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList>>();
  const user = useAuthStore((s) => s.user);
  const staffMe = useStaffProfileStore((s) => s.staffMe);
  const shifts = useStaffProfileStore((s) => s.shifts);
  const rooms = useSosDutyStore((s) => s.rooms);
  const setActiveSosIncident = useSosContextStore((s) => s.setActiveSosIncident);
  const setActiveRestrictedZone = useSosContextStore((s) => s.setActiveRestrictedZone);

  const isSosDuty = useMemo(
    () =>
      evaluateStaffSosDutyAccess({
        user,
        staffMe: staffMe?.account.accountId === user?.accountId ? staffMe : null,
        shifts: staffMe && staffMe.account.accountId === user?.accountId ? shifts : [],
        rooms,
      }).isSosDuty,
    [user, staffMe, shifts, rooms]
  );

  const [filter, setFilter] = useState<'all' | 'pending' | 'resolved'>('all');
  const [incidents, setIncidents] = useState<IncidentResponse[]>([]);
  const [restrictedAlerts, setRestrictedAlerts] = useState<AlertResponse[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchIncidents = useCallback(async () => {
    if (!isSosDuty) {
      setIncidents([]);
      setRestrictedAlerts([]);
      setLoadError(null);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const [listResult, alertsResult, restrictedFeed] = await Promise.all([
        incidentApi.getAllIncidents().catch(() => [] as IncidentResponse[]),
        alertApi.getAllAlerts().catch(() => []),
        alertApi.getRestrictedIntrusionFeed(50).catch(() => [] as AlertResponse[]),
      ]);

      const byId = new Map<string, IncidentResponse>();
      for (const item of listResult) {
        if (item?.incidentId) byId.set(item.incidentId, item);
      }

      // Bổ sung các sự cố SUSPECTED_FALL có endpointId=null liên kết từ bảng Alert
      const missingIds = alertsResult
        .filter(alert => !isRestrictedIntrusion(alert))
        .map((a) => a.incidentId)
        .filter((id): id is string => Boolean(id && !byId.has(id)));

      if (missingIds.length > 0) {
        const fetchedDetails = await Promise.all(
          Array.from(new Set(missingIds)).map((id) =>
            incidentApi.getIncidentDetail(id).catch(() => null)
          )
        );
        for (const detail of fetchedDetails) {
          if (detail?.incidentId) {
            byId.set(detail.incidentId, detail);
          }
        }
      }

      const merged = Array.from(byId.values()).sort(
        (a, b) =>
          new Date(b.occurredAt || 0).getTime() - new Date(a.occurredAt || 0).getTime()
      );
      setIncidents(merged);
      setRestrictedAlerts(restrictedFeed.filter(isRestrictedIntrusion));
    } catch (err: any) {
      setLoadError(userMessage(err, 'Không thể tải sự cố. Vui lòng thử lại.'));
      setIncidents([]);
      setRestrictedAlerts([]);
    } finally {
      setIsLoading(false);
    }
  }, [isSosDuty]);

  useEffect(() => {
    if (!isSosDuty) {
      setIncidents([]);
      setRestrictedAlerts([]);
      setLoadError(null);
      return;
    }
    fetchIncidents();
  }, [isSosDuty, fetchIncidents]);

  const timelineEntries = useMemo(() => {
    const incidentEntries = incidents.map((incident) => ({
      kind: 'INCIDENT' as const,
      id: `inc:${incident.incidentId}`,
      timestampMs: Date.parse(incident.occurredAt || '') || 0,
      isResolved: ['RESOLVED', 'CLOSED', 'FALSE_ALARM'].includes(incident.status),
      incident,
    }));
    const restrictedEntries = restrictedAlerts
      .filter(isRestrictedIntrusion)
      .map((alert) => {
        const parsed = parseRestrictedIntrusionAlert(alert);
        return {
          kind: 'RESTRICTED' as const,
          id: `zone:${alert.alertId}`,
          timestampMs: parsed.timestampMs,
          isResolved: parsed.isTerminal,
          alert,
          parsed,
        };
      });
    return [...incidentEntries, ...restrictedEntries].sort(
      (a, b) => b.timestampMs - a.timestampMs
    );
  }, [incidents, restrictedAlerts]);

  const filteredEntries = useMemo(
    () =>
      timelineEntries.filter((entry) => {
        if (filter === 'pending') return !entry.isResolved;
        if (filter === 'resolved') return entry.isResolved;
        return true;
      }),
    [filter, timelineEntries]
  );

  const pendingCount = timelineEntries.filter((entry) => !entry.isResolved).length;
  const resolvedCount = timelineEntries.length - pendingCount;

  const getIncidentTitle = (type?: string) => {
    switch (type) {
      case 'FALL':
        return 'Phát hiện té ngã';
      case 'AI_SUSPECTED_FALL':
      case 'SUSPECTED_FALL':
        return 'Nghi ngờ té ngã';
      case 'AI_GESTURE_SOS':
      case 'GESTURE_SOS':
        return 'Cử chỉ cầu cứu';
      case 'SUSPECTED_SEIZURE':
        return 'Nghi ngờ co giật';
      case 'SOS':
      case 'SOS_BUTTON':
        return 'Tín hiệu SOS';
      default:
        return type || 'Sự cố robot';
    }
  };

  if (!isSosDuty) {
    return null;
  }

  return (
    <View style={styles.container}>
      <StaffHeader
        title="Sự cố"
        subtitle="Nhật ký vận hành robot"
        rightAction={(
          <TouchableOpacity
            style={styles.refreshButton}
            accessibilityRole="button"
            accessibilityLabel="Tải lại sự cố"
            disabled={isLoading}
            onPress={fetchIncidents}
          >
            {isLoading ? <ActivityIndicator size="small" color={Colors.primary} /> : <RefreshCw size={18} color={Colors.primary} />}
          </TouchableOpacity>
        )}
      />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={styles.filterRow}>
          {([
            { id: 'all', label: `Tất cả (${timelineEntries.length})` },
            { id: 'pending', label: `Đang xử lý (${pendingCount})` },
            { id: 'resolved', label: `Đã giải quyết (${resolvedCount})` },
          ] as const).map((tab) => (
            <TouchableOpacity
              key={tab.id}
              style={[styles.filterBtn, filter === tab.id && styles.filterBtnActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === tab.id }}
              onPress={() => setFilter(tab.id)}
              activeOpacity={0.8}
            >
              <Text style={[styles.filterBtnText, filter === tab.id && styles.filterBtnTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.listContainer}>
          {isLoading && <ActivityIndicator size="small" color={Colors.primary} />}
          {!isLoading && loadError && <Text style={styles.emptyText}>{loadError}</Text>}
          {!isLoading && !loadError && filteredEntries.length === 0 && (
            <Text style={styles.emptyText}>Chưa có sự cố trong mục này.</Text>
          )}
          {filteredEntries.map((entry) => {
            if (entry.kind === 'RESTRICTED') {
              const { alert, parsed } = entry;
              const isResolved = parsed.isTerminal;
              const time = parsed.timestampMs
                ? new Date(parsed.timestampMs).toLocaleString('vi-VN')
                : 'Chưa có thời gian';
              const location = parsed.personLocation
                ? `X ${parsed.personLocation.xM.toFixed(2)} · Y ${parsed.personLocation.yM.toFixed(2)}`
                : parsed.zoneName;
              const badgeColor = isResolved
                ? parsed.isFalseAlarm
                  ? '#92400E'
                  : Colors.successText
                : Colors.danger;
              const badgeBg = isResolved
                ? parsed.isFalseAlarm
                  ? '#FFFBEB'
                  : Colors.successSurface
                : Colors.dangerSurface;

              return (
                <View
                  key={entry.id}
                  style={[
                    styles.incidentCard,
                    !isResolved && styles.incidentCardHigh,
                  ]}
                >
                  <View style={styles.incidentCardHeader}>
                    <View style={styles.cardIdentity}>
                      <Text style={styles.incidentTitle}>
                        Xâm nhập vùng cấm: {parsed.zoneName}
                      </Text>
                      <Text style={styles.metaText}>{time}</Text>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
                      {isResolved ? (
                        <CheckCircle2 size={13} color={badgeColor} />
                      ) : (
                        <Clock size={13} color={badgeColor} />
                      )}
                      <Text style={[styles.statusBadgeText, { color: badgeColor }]}>
                        {parsed.statusLabel}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.metaRow}>
                    <MapPin size={14} color={Colors.textSecondary} />
                    <Text style={styles.metaText}>{location}</Text>
                    <ShieldAlert size={14} color={Colors.textSecondary} />
                    <Text style={styles.metaText}>
                      {parsed.robotId ? 'Đã gắn robot' : 'Vùng cấm tuần tra'}
                    </Text>
                  </View>
                  <Text style={styles.incidentDesc}>
                    {userMessage(alert.message, 'Phát hiện người đi vào khu vực vùng cấm.')}
                  </Text>
                  {parsed.reviewReason ? (
                    <Text style={styles.metaText}>Lý do ghi nhận: {parsed.reviewReason}</Text>
                  ) : null}
                  <TouchableOpacity
                    style={styles.mapBtn}
                    accessibilityRole="button"
                    onPress={() => {
                      const marker = buildRestrictedMapMarker(alert);
                      setActiveRestrictedZone(
                        marker,
                        apiClient.getBaseUrl(),
                        user?.accountId || user?.username
                      );
                      navigation.navigate('Home', {
                        focusRestrictedAlertId: alert.alertId,
                        restrictedRequestNonce: Date.now(),
                      });
                    }}
                    activeOpacity={0.85}
                  >
                    <Navigation size={14} color={Colors.primary} />
                    <Text style={styles.mapBtnText}>
                      {isResolved ? 'Xem lại vị trí trên bản đồ' : 'Xem vị trí trên bản đồ'}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            }

            const { incident } = entry;
            const isHigh =
              incident.severity === 'CRITICAL' ||
              incident.incidentType === 'SUSPECTED_FALL' ||
              incident.incidentType === 'AI_SUSPECTED_FALL';
            const isResolved = ['RESOLVED', 'CLOSED', 'FALSE_ALARM'].includes(incident.status);
            const statusLabel = isResolved
              ? 'Đã xử lý'
              : incident.status === 'IN_PROGRESS'
              ? 'Đang xử lý'
              : 'Cần xử lý';
            const time = incident.occurredAt
              ? new Date(incident.occurredAt).toLocaleString('vi-VN')
              : 'Chưa có thời gian';
            const location = incident.endpointId
              ? 'Điểm trong bệnh viện'
              : Number.isFinite(incident.xM) && Number.isFinite(incident.yM)
              ? `X ${incident.xM?.toFixed(2)} · Y ${incident.yM?.toFixed(2)}`
              : incident.mapId
              ? 'Bản đồ bệnh viện'
              : 'Chưa xác định vị trí';

            return (
              <View
                key={incident.incidentId}
                style={[
                  styles.incidentCard,
                  isHigh && !isResolved && styles.incidentCardHigh,
                ]}
              >
                <View style={styles.incidentCardHeader}>
                  <View style={styles.cardIdentity}>
                    <Text style={styles.incidentTitle}>{getIncidentTitle(incident.incidentType)}</Text>
                    <Text style={styles.metaText}>{time}</Text>
                  </View>
                  <View style={[styles.statusBadge, isResolved ? styles.statusBadgeResolved : styles.statusBadgeResolving]}>
                    {isResolved ? <CheckCircle2 size={13} color={Colors.successText} /> : <Clock size={13} color={Colors.danger} />}
                    <Text style={[styles.statusBadgeText, { color: isResolved ? Colors.successText : Colors.danger }]}>
                      {statusLabel}
                    </Text>
                  </View>
                </View>
                <View style={styles.metaRow}>
                  <MapPin size={14} color={Colors.textSecondary} />
                  <Text style={styles.metaText}>{location}</Text>
                  <Bot size={14} color={Colors.textSecondary} />
                  <Text style={styles.metaText}>{incident.robotId ? 'Đã gắn robot' : 'Chưa gắn robot'}</Text>
                </View>
                <Text style={styles.incidentDesc}>
                  {userMessage(incident.description, 'Không có mô tả.')}
                </Text>
                {!isResolved && (
                  <TouchableOpacity
                    style={styles.mapBtn}
                    accessibilityRole="button"
                    onPress={() => {
                      const alertKind = classifyEmergencyAlertKind(null, incident);
                      setActiveSosIncident(
                        {
                          incidentId: incident.incidentId,
                          incidentType: incident.incidentType,
                          alertKind,
                          status: incident.status,
                          mapId: incident.mapId,
                          confirmedAt: incident.confirmedAt
                            ? Date.parse(incident.confirmedAt) || undefined
                            : undefined,
                        },
                        apiClient.getBaseUrl(),
                        user?.accountId || user?.username
                      );
                      navigation.navigate('Home', {
                        focusSosIncidentId: incident.incidentId,
                        sosRequestNonce: Date.now(),
                      });
                    }}
                    activeOpacity={0.85}
                  >
                    <Navigation size={14} color={Colors.primary} />
                    <Text style={styles.mapBtnText}>
                      {incident.status === 'IN_PROGRESS'
                        ? 'Xem đường đến SOS'
                        : 'Xem vị trí trên bản đồ'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scrollContent: { padding: 16, gap: 12 },
  refreshButton: {
    width: 44, height: 44, borderColor: Colors.border, borderWidth: 1, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface,
  },
  filterRow: {
    flexDirection: 'row', padding: 3, gap: 3, borderRadius: 11,
    borderColor: Colors.border, borderWidth: 1, backgroundColor: '#EAF0F3',
  },
  filterBtn: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', padding: 3, borderRadius: 8 },
  filterBtnActive: { backgroundColor: Colors.surface },
  filterBtnText: { fontSize: 12, fontWeight: '600', textAlign: 'center', color: Colors.textSecondary },
  filterBtnTextActive: { color: Colors.primary },
  listContainer: { gap: 10 },
  emptyText: { padding: 24, textAlign: 'center', color: Colors.textSecondary, fontSize: 14 },
  incidentCard: {
    backgroundColor: Colors.surface, borderRadius: 15, borderWidth: 1,
    borderColor: Colors.border, padding: 13, gap: 9,
  },
  incidentCardHigh: { borderColor: '#EACBD3' },
  incidentCardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' },
  cardIdentity: { flexGrow: 1, flexBasis: 150, gap: 3 },
  incidentTitle: { color: Colors.textPrimary, fontWeight: '700', fontSize: 16 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 30, paddingVertical: 4, paddingHorizontal: 8 },
  statusBadgeResolving: { backgroundColor: Colors.dangerSurface },
  statusBadgeResolved: { backgroundColor: Colors.successSurface },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  metaRow: { flexDirection: 'row', gap: 5, flexWrap: 'wrap', alignItems: 'center' },
  metaText: { color: Colors.textSecondary, fontSize: 12, lineHeight: 17 },
  incidentDesc: { color: Colors.textPrimary, fontSize: 13, lineHeight: 19 },
  mapBtn: {
    marginTop: 2,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  mapBtnText: {
    color: Colors.primaryDark,
    fontSize: 12,
    fontWeight: '700',
  },
});
