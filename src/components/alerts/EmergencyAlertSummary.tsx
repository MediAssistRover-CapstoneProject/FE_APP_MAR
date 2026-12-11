import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowRight, BatteryLow, ChevronUp, ShieldAlert } from 'lucide-react-native';
import { Colors } from '../../constants/theme';

export function emergencySummaryStatus(alertStatus: string, incidentStatus?: string) {
  const states = [alertStatus, incidentStatus];
  if (states.includes('FALSE_ALARM')) return 'Báo nhầm';
  if (states.includes('CLOSED')) return 'Đã đóng';
  if (states.includes('RESOLVED')) return 'Đã giải quyết';
  if (states.includes('IN_PROGRESS')) return 'Đang xử lý';
  if (states.includes('ACKNOWLEDGED')) return 'Đã tiếp nhận';
  return states.includes('OPEN') ? 'Chờ tiếp nhận' : 'Đã cập nhật';
}

type Props = {
  status: string;
  urgent: boolean;
  battery: boolean;
  title: string;
  location: string;
  robot: string;
  time: string;
  expanded: boolean;
  onToggle: () => void;
};

export function EmergencyAlertSummary({ status, urgent, battery, title, location, robot, time, expanded, onToggle }: Props) {
  const pending = status === 'Chờ tiếp nhận';
  const accent = pending && urgent ? Colors.danger : pending && battery ? Colors.warningText : Colors.primaryDark;
  const tint = pending && urgent ? Colors.dangerSurface : pending && battery ? Colors.warningSurface : Colors.surfaceMuted;
  const Icon = battery ? BatteryLow : ShieldAlert;
  return <View style={s.contents}>
    <View style={s.statusRow}>
      <Icon size={21} color={accent} />
      <View style={[s.pill, { backgroundColor: tint }]}><Text style={[s.status, { color: accent }]}>{status}</Text></View>
    </View>
    <Text accessibilityRole="header" style={s.title}>{title}</Text>
    <Text style={s.meta}>{[location, robot].filter(Boolean).join(' · ')}</Text>
    {!!time && <Text style={s.time}>{time}</Text>}
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={expanded ? 'Thu gọn cảnh báo' : 'Xem cảnh báo'}
      accessibilityState={{ expanded }} style={[s.button, { backgroundColor: expanded ? Colors.surface : accent, borderColor: accent }]}
      onPress={onToggle}>
      <Text style={[s.action, { color: expanded ? accent : Colors.textInverse }]}>{expanded ? 'Thu gọn cảnh báo' : 'Xem cảnh báo'}</Text>
      {expanded ? <ChevronUp size={17} color={accent} /> : <ArrowRight size={17} color={Colors.textInverse} />}
    </TouchableOpacity>
  </View>;
}

const s = StyleSheet.create({
  contents: { gap: 6 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 3 },
  pill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  status: { fontSize: 13, fontWeight: '700' },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: Colors.textPrimary },
  meta: { fontSize: 15, lineHeight: 21, color: Colors.textSecondary },
  time: { fontSize: 13, lineHeight: 18, color: Colors.textMuted },
  button: { marginTop: 7, minHeight: 45, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, flexDirection: 'row',
    justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  action: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
});
