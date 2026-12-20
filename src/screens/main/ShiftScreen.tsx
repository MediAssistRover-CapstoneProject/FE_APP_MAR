import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { AlertTriangle, CalendarDays, RefreshCw } from 'lucide-react-native';
import { staffApi } from '../../api/modules/staff.api';
import type { ShiftResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { Alert } from '../../components/common/AppAlert';
import { StaffHeader } from '../../components/common/StaffHeader';
import { ShiftAgendaRow, ShiftDetailSheet } from '../../components/staff/ShiftAgenda';
import { ShiftMonthCalendar } from '../../components/staff/ShiftMonthCalendar';
import { Colors } from '../../constants/theme';
import { useAuthStore } from '../../store/useAuthStore';
import { useSosDutyStore } from '../../store/useSosDutyStore';
import { useStaffProfileStore } from '../../store/useStaffProfileStore';
import {
  findOverdueShifts,
  findUncheckedOutPriorShifts,
  formatDayMonth,
  formatShiftHours,
  formatUncheckedOutShiftPrompt,
  getShiftAction,
  getShiftState,
  shiftsForDay,
  type ShiftAction,
} from './shiftCalendar';

const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'long' });

export function ShiftScreen() {
  const displayName = useAuthStore((state) => state.user?.fullName);
  const isFocused = useIsFocused();
  const [shifts, setShifts] = useState<ShiftResponse[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [chosenDate, setChosenDate] = useState<Date | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const readVersion = useRef(0);
  const writing = useRef(false);
  const confirming = useRef(false);
  const openShift = shifts?.find((item) => item.shiftId === openId);
  const shiftsRef = useRef(shifts);
  shiftsRef.current = shifts;
  const openShiftRef = useRef(openShift);
  openShiftRef.current = openShift;

  const today = new Date(now);
  const selectedDay = chosenDate ?? today;
  const agenda = shifts ? shiftsForDay(shifts, selectedDay) : [];
  const overdueShifts = shifts ? findOverdueShifts(shifts, now) : [];
  const blockingPriorShifts = shifts && openShift ? findUncheckedOutPriorShifts(shifts, openShift, now) : [];
  const latestOverdue = overdueShifts[0];
  const latestOverdueStart = latestOverdue ? new Date(latestOverdue.startsAt) : null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      ++readVersion.current;
    };
  }, []);

  const refresh = useCallback(async () => {
    const request = ++readVersion.current;
    setRefreshing(true);
    setError('');
    try {
      const result = await staffApi.getAllStaffShifts();
      if (request !== readVersion.current) return;
      const byId = new Map(result.map((shift) => [shift.shiftId, shift]));
      setShifts(Array.from(byId.values()));
      setOpenId((id) => id && byId.has(id) ? id : null);
    } catch (err) {
      if (request === readVersion.current) setError(userMessage(err, 'Không thể tải lịch ca trực.'));
    } finally {
      if (request === readVersion.current) {
        setNow(Date.now());
        setRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(useCallback(() => {
    const sync = () => {
      setNow(Date.now());
      void refresh();
    };
    sync();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => sub.remove();
  }, [refresh]));

  // Update the available action at shift boundaries, and roll Today over at local midnight.
  useEffect(() => {
    if (!isFocused) return;
    const date = new Date(now);
    let next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    for (const shift of shifts ?? []) {
      for (const boundary of [Date.parse(shift.startsAt), Date.parse(shift.endsAt)]) {
        if (boundary > now && boundary < next) next = boundary;
      }
    }
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, next - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [isFocused, now, shifts]);

  const focusShift = (target: ShiftResponse) => {
    const nowMs = Date.now();
    const start = new Date(target.startsAt);
    if (Number.isFinite(start.getTime())) {
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 12);
      setChosenDate(day.toDateString() === new Date(nowMs).toDateString() ? null : day);
    }
    setNow(nowMs);
    setOpenId(target.shiftId);
  };

  const promptUncheckedOutPriorShifts = (priorShifts: readonly ShiftResponse[]) => {
    if (confirming.current) return;
    confirming.current = true;
    const done = () => { confirming.current = false; };
    Alert.alert(
      'Cần check-out ca trước',
      formatUncheckedOutShiftPrompt(priorShifts),
      [
        { text: 'Để sau', style: 'cancel', onPress: done },
        { text: 'Check-out ca trước', onPress: () => { done(); focusShift(priorShifts[0]); } },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const submit = async (id: string, action: ShiftAction) => {
    const current = openShiftRef.current;
    if (writing.current || !mounted.current || current?.shiftId !== id) return;
    const nowMs = Date.now();
    const available = getShiftAction(getShiftState(current, nowMs));
    if (!available?.enabled || available.type !== action) {
      setNow(nowMs);
      return;
    }
    if (action === 'checkIn') {
      const prior = findUncheckedOutPriorShifts(shiftsRef.current ?? [], current, nowMs);
      if (prior.length > 0) {
        setNow(nowMs);
        promptUncheckedOutPriorShifts(prior);
        return;
      }
    }
    writing.current = true;
    setBusy(true);
    const label = action === 'checkIn' ? 'Check-in' : 'Check-out';
    try {
      const updated = await staffApi[action](id);
      if (!mounted.current) return;
      ++readVersion.current;
      if (updated?.shiftId === id) {
        setShifts((list) => list?.map((shift) => shift.shiftId === id ? { ...shift, ...updated } : shift) ?? null);
      }
      useStaffProfileStore.getState().invalidate();
      useSosDutyStore.getState().invalidate();
      void useStaffProfileStore.getState().ensureLoaded(true);
      void useSosDutyStore.getState().ensureRoomsLoaded(true);
      Alert.alert(`${label} thành công`, action === 'checkIn' ? 'Đã ghi nhận giờ vào ca.' : 'Đã ghi nhận giờ kết thúc ca.', [{ text: 'OK' }]);
    } catch (err) {
      if (mounted.current) Alert.alert(`${label} thất bại`, userMessage(err, 'Không thể cập nhật ca trực.'), [{ text: 'Đóng' }]);
    } finally {
      if (mounted.current) await refresh();
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const handleAction = (action: ShiftAction) => {
    if (!openShift || confirming.current || writing.current) return;
    const id = openShift.shiftId;
    if (action === 'checkIn') {
      const nowMs = Date.now();
      const prior = findUncheckedOutPriorShifts(shiftsRef.current ?? [], openShift, nowMs);
      if (prior.length > 0) {
        setNow(nowMs);
        promptUncheckedOutPriorShifts(prior);
        return;
      }
      void submit(id, action);
      return;
    }
    confirming.current = true;
    const cancel = () => { confirming.current = false; };
    Alert.alert('Xác nhận Check-out', `Bạn muốn kết thúc ca ${openShift.shiftName || openShift.shiftCode}?`, [
      { text: 'Hủy', style: 'cancel', onPress: cancel },
      { text: 'Check-out', style: 'destructive', onPress: () => { cancel(); void submit(id, action); } },
    ], { cancelable: true, onDismiss: cancel });
  };

  return (
    <View style={styles.container}>
      <StaffHeader title="Ca trực" subtitle={displayName ? `Lịch của ${displayName}` : 'Lịch trực được phân công'}
        rightAction={(
          <TouchableOpacity style={styles.refreshButton} onPress={() => void refresh()} disabled={refreshing || busy}
            accessibilityLabel="Làm mới ca trực" accessibilityRole="button">
            {refreshing ? <ActivityIndicator size="small" color={Colors.primary} /> : <RefreshCw size={18} color={Colors.primary} />}
          </TouchableOpacity>
        )}
      />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing && shifts !== null} onRefresh={() => void refresh()}
          colors={[Colors.primary]} tintColor={Colors.primary} />}>
        {!!error && (
          <View style={styles.errorPanel} accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retry} accessibilityRole="button" onPress={() => void refresh()}>
              <Text style={styles.retryText}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        )}
        {shifts === null && !error && (
          <View style={styles.placeholder}>
            <ActivityIndicator color={Colors.primary} />
            <Text style={styles.secondary}>Đang tải lịch ca trực…</Text>
          </View>
        )}
        {shifts !== null && (
          <>
            {latestOverdue && (
              <TouchableOpacity
                style={styles.overdueBanner}
                accessibilityRole="button"
                activeOpacity={0.8}
                onPress={() => focusShift(latestOverdue)}
              >
                <AlertTriangle size={19} color={Colors.warningText} />
                <View style={styles.overdueBannerBody}>
                  <Text style={styles.overdueBannerTitle}>
                    {overdueShifts.length === 1
                      ? 'Có 1 ca trước chưa check-out'
                      : `Có ${overdueShifts.length} ca trước chưa check-out`}
                  </Text>
                  <Text style={styles.overdueBannerText}>
                    {(latestOverdue.shiftName || latestOverdue.shiftCode)}
                    {latestOverdueStart && Number.isFinite(latestOverdueStart.getTime())
                      ? ` · ${formatDayMonth(latestOverdueStart)}`
                      : ''}
                    {` (${formatShiftHours(latestOverdue)})`} — Chạm để check-out.
                  </Text>
                </View>
              </TouchableOpacity>
            )}
            <ShiftMonthCalendar shifts={shifts} today={today} selectedDay={selectedDay}
              onSelectDay={(day) => setChosenDate(day.toDateString() === today.toDateString() ? null : day)} />
            <View style={styles.agendaHeading}>
              <Text style={styles.agendaDate} accessibilityRole="header">{weekday.format(selectedDay)}, {formatDayMonth(selectedDay)}</Text>
              <View style={styles.count}><Text style={styles.countText}>{agenda.length} ca</Text></View>
            </View>
            {agenda.length === 0 && (
              <View style={styles.placeholder}>
                <CalendarDays size={23} color={Colors.textMuted} />
                <Text style={styles.secondary}>Không có ca trực trong ngày này.</Text>
              </View>
            )}
            {agenda.map((shift) => (
              <ShiftAgendaRow key={shift.shiftId} shift={shift} state={getShiftState(shift, now)}
                onPress={() => { setNow(Date.now()); setOpenId(shift.shiftId); }} />
            ))}
          </>
        )}
      </ScrollView>
      {openShift && (
        <ShiftDetailSheet
          shift={openShift}
          state={getShiftState(openShift, now)}
          busy={busy}
          uncheckedOutPriorShifts={blockingPriorShifts}
          onOpenPriorShift={focusShift}
          onClose={() => setOpenId(null)}
          onAction={handleAction}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 14, paddingVertical: 14, paddingBottom: 22, gap: 9 },
  refreshButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  overdueBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
    backgroundColor: Colors.warningSurface,
  },
  overdueBannerBody: { flex: 1, gap: 2 },
  overdueBannerTitle: { color: Colors.warningText, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  overdueBannerText: { color: Colors.warningText, fontSize: 13, lineHeight: 18 },
  agendaHeading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, marginBottom: 2, paddingHorizontal: 3 },
  agendaDate: { flex: 1, color: Colors.textPrimary, fontWeight: '700', fontSize: 19, lineHeight: 26 },
  count: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: '#EAF3FD' },
  countText: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: '#2867A0' },
  placeholder: { padding: 22, gap: 8, alignItems: 'center', backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: 14 },
  secondary: { color: Colors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  errorPanel: { paddingHorizontal: 14, borderRadius: 12, backgroundColor: Colors.dangerSurface, flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorText: { flex: 1, paddingVertical: 10, fontSize: 14, color: Colors.danger },
  retry: { justifyContent: 'center', paddingHorizontal: 8, minHeight: 44 },
  retryText: { color: Colors.danger, fontWeight: '700' },
});
