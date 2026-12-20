import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AlertTriangle, CheckCircle, ChevronRight, Clock3, LogIn, LogOut, MapPin, X, type LucideIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ShiftResponse } from '../../api/types';
import { Colors } from '../../constants/theme';
import {
  formatDayMonth,
  formatShiftHours,
  formatUncheckedOutShiftPrompt,
  getShiftAction,
  type ShiftAction,
  type ShiftState,
} from '../../screens/main/shiftCalendar';
import { SwipeableOverlaySheet } from '../common/SwipeableOverlaySheet';

const badges = {
  upcoming: { label: 'Sắp diễn ra', color: '#2867A0', backgroundColor: '#EAF3FD' },
  ready: { label: 'Chờ check-in', color: Colors.primaryDark, backgroundColor: Colors.primaryLight },
  active: { label: 'Đang trực', color: Colors.successText, backgroundColor: Colors.successSurface },
  overdue: { label: 'Chờ check-out', color: Colors.warningText, backgroundColor: Colors.warningSurface },
  missed: { label: 'Đã quá giờ', color: Colors.textSecondary, backgroundColor: Colors.surfaceMuted },
  finished: { label: 'Đã kết thúc', color: Colors.textSecondary, backgroundColor: Colors.surfaceMuted },
  cancelled: { label: 'Đã hủy', color: Colors.danger, backgroundColor: Colors.dangerSurface },
  unavailable: { label: 'Chưa có giờ trực', color: Colors.textSecondary, backgroundColor: Colors.surfaceMuted },
} satisfies Record<ShiftState, { label: string; color: string; backgroundColor: string }>;

const timeFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const longDate = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function recordedTime(iso: string, start: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toDateString() === new Date(start).toDateString()
    ? timeFormat.format(date)
    : `${formatDayMonth(date)} · ${timeFormat.format(date)}`;
}

function ShiftBadge({ state }: { state: ShiftState }) {
  const { label, color, backgroundColor } = badges[state];
  return <View style={[styles.badge, { backgroundColor }]}><Text style={[styles.badgeText, { color }]}>{label}</Text></View>;
}

type ShiftProps = { shift: ShiftResponse; state: ShiftState };

export function ShiftAgendaRow({ shift, state, onPress }: ShiftProps & { onPress: () => void }) {
  const name = shift.shiftName || shift.shiftCode;
  const hours = formatShiftHours(shift);
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.75} style={styles.agendaRow} accessibilityRole="button"
      accessibilityLabel={[name, hours, shift.roomCode, badges[state].label].filter(Boolean).join(', ')}>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.name}>{name}</Text>
          <ShiftBadge state={state} />
        </View>
        <View style={styles.meta}>
          <View style={styles.metaItem}><Clock3 size={15} color={Colors.textMuted} /><Text style={styles.metaText}>{hours}</Text></View>
          {!!shift.roomCode && (
            <View style={styles.metaItem}><MapPin size={15} color={Colors.textMuted} /><Text style={styles.metaText}>{shift.roomCode}</Text></View>
          )}
        </View>
      </View>
      <ChevronRight size={17} color={Colors.textMuted} />
    </TouchableOpacity>
  );
}

function DetailRow({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Icon size={18} color={Colors.textSecondary} />
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

export function ShiftDetailSheet({
  shift,
  state,
  busy,
  onClose,
  onAction,
  uncheckedOutPriorShifts,
  onOpenPriorShift,
}: ShiftProps & {
  busy: boolean;
  onClose: () => void;
  onAction: (action: ShiftAction) => void;
  uncheckedOutPriorShifts?: readonly ShiftResponse[];
  onOpenPriorShift?: (shift: ShiftResponse) => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const action = getShiftAction(state);
  const checkOut = action?.type === 'checkOut';
  const ActionIcon = checkOut ? LogOut : LogIn;
  const start = new Date(shift.startsAt);
  const hasPriorShiftBlock = state === 'ready' && !!uncheckedOutPriorShifts && uncheckedOutPriorShifts.length > 0;
  return (
    <SwipeableOverlaySheet visible onClose={onClose} dismissEnabled={!busy} variant="bottom" showHandle
      backdropColor="rgba(16, 39, 53, 0.36)" handleColor="#B7CBD5"
      sheetStyle={[styles.sheet, { paddingBottom: Math.max(16, bottom) }]}>
      {({ onScroll, headerPanHandlers, requestDismiss }) => (
        <>
          <View style={styles.sheetHeader} {...headerPanHandlers}>
            <View style={styles.rowBody}>
              <ShiftBadge state={state} />
              <Text style={styles.sheetTitle} accessibilityRole="header">{shift.shiftName || shift.shiftCode}</Text>
              {Number.isFinite(start.getTime()) && <Text style={styles.sheetDate}>{longDate.format(start)}</Text>}
            </View>
            <TouchableOpacity onPress={requestDismiss} disabled={busy} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Đóng">
              <X size={21} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.detailBody} onScroll={onScroll} scrollEventThrottle={16} bounces={false}>
            <DetailRow label="Khung giờ" icon={Clock3} value={formatShiftHours(shift)} />
            {!!shift.roomCode && <DetailRow label="Phòng trực" icon={MapPin} value={shift.roomCode} />}
            {!!shift.checkedInAt && <DetailRow label="Đã check-in" icon={CheckCircle} value={recordedTime(shift.checkedInAt, shift.startsAt)} />}
            {!!shift.checkedOutAt && <DetailRow label="Đã check-out" icon={CheckCircle} value={recordedTime(shift.checkedOutAt, shift.startsAt)} />}
            {state === 'upcoming' && <Text style={styles.hint}>Bạn có thể check-in khi ca bắt đầu.</Text>}
            {state === 'active' && <Text style={styles.hint}>Có thể check-out từ {recordedTime(shift.endsAt, shift.startsAt)}.</Text>}
            {state === 'overdue' && <Text style={styles.hint}>Ca đã hết giờ. Check-out để hoàn tất ca.</Text>}
            {state === 'missed' && <Text style={styles.hint}>Ca đã kết thúc mà chưa check-in.</Text>}
            {hasPriorShiftBlock && (
              <View style={styles.priorWarningBox} accessibilityRole="alert">
                <View style={styles.priorWarningRow}>
                  <AlertTriangle size={18} color={Colors.warningText} />
                  <Text style={styles.priorWarningText}>
                    {formatUncheckedOutShiftPrompt(uncheckedOutPriorShifts)}
                  </Text>
                </View>
                {onOpenPriorShift && (
                  <TouchableOpacity
                    style={[styles.priorWarningButton, busy && styles.priorWarningButtonDisabled]}
                    accessibilityRole="button"
                    accessibilityLabel="Mở ca chưa check-out"
                    activeOpacity={0.78}
                    disabled={busy}
                    onPress={() => onOpenPriorShift(uncheckedOutPriorShifts[0])}
                  >
                    <Text style={styles.priorWarningButtonText}>Mở ca chưa check-out</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </ScrollView>
          {action && (
            <TouchableOpacity style={[styles.actionButton, !action.enabled && styles.disabledAction]}
              accessibilityRole="button" accessibilityLabel={checkOut ? 'Check-out' : 'Check-in'}
              accessibilityState={{ disabled: busy || !action.enabled, busy }}
              activeOpacity={0.8} disabled={busy || !action.enabled}
              onPress={() => onAction(action.type)}>
              {busy ? <ActivityIndicator color={Colors.surface} /> : (
                <>
                  <ActionIcon size={18} color={action.enabled ? Colors.surface : Colors.textMuted} />
                  <Text style={[styles.actionText, !action.enabled && styles.disabledText]}>{checkOut ? 'Check-out' : 'Check-in'}</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </>
      )}
    </SwipeableOverlaySheet>
  );
}

const styles = StyleSheet.create({
  agendaRow: {
    flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: Colors.surface,
    borderWidth: 1, borderColor: Colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13,
  },
  rowBody: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  name: { flex: 1, color: Colors.textPrimary, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', borderRadius: 14, paddingVertical: 3, paddingHorizontal: 9 },
  badgeText: { fontSize: 12, lineHeight: 17, fontWeight: '700' },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 15, rowGap: 4, marginTop: 7 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%' },
  metaText: { flexShrink: 1, color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
  sheet: {
    backgroundColor: Colors.surface, width: '100%', maxWidth: 520, alignSelf: 'center',
    maxHeight: '90%', paddingHorizontal: 20, borderTopLeftRadius: 23, borderTopRightRadius: 23,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 4, paddingBottom: 16 },
  sheetTitle: { marginTop: 7, fontSize: 23, lineHeight: 30, fontWeight: '700', color: Colors.textPrimary },
  sheetDate: { marginTop: 2, fontSize: 14, lineHeight: 20, color: Colors.textMuted },
  closeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  detailBody: { flexShrink: 1, flexGrow: 0, borderTopWidth: 1, borderColor: Colors.border },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 14, borderBottomWidth: 1, borderColor: Colors.border },
  detailLabel: { flex: 1, color: Colors.textSecondary, fontSize: 14, lineHeight: 20 },
  detailValue: { flexShrink: 1, maxWidth: '58%', color: Colors.textPrimary, textAlign: 'right', fontSize: 15, lineHeight: 21, fontWeight: '700' },
  hint: { marginTop: 10, color: Colors.textMuted, fontSize: 13, lineHeight: 19 },
  priorWarningBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
    backgroundColor: Colors.warningSurface,
    gap: 10,
  },
  priorWarningRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  priorWarningText: { flex: 1, color: Colors.warningText, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  priorWarningButton: {
    alignSelf: 'flex-start',
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  priorWarningButtonDisabled: { opacity: 0.5 },
  priorWarningButtonText: { color: Colors.warningText, fontSize: 13, fontWeight: '700' },
  actionButton: { minHeight: 48, marginTop: 16, padding: 12, borderRadius: 12, backgroundColor: Colors.actionSurface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionText: { fontSize: 16, fontWeight: '700', color: Colors.surface },
  disabledAction: { backgroundColor: Colors.surfaceMuted },
  disabledText: { color: Colors.textMuted },
});
