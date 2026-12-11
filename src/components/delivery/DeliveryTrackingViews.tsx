import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import { ArrowRight, Bot, Check, ChevronDown, ChevronRight, ChevronUp, Clock, FileText, QrCode, Truck } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import type { DeliveryResponse } from '../../api/modules/delivery.api';
import { MobileBottomSheet } from '../common/MobileBottomSheet';

interface DeliverySummary {
  title: string;
  fromText: string;
  toText: string;
  route: string;
  statusLabel: string;
  statusBg: string;
  statusColor: string;
  robotName?: string;
  priorityLabel: string;
  authMethodLabel: string;
  recipientName?: string;
}

const filterLabels = { all: 'Tất cả', active: 'Đang xử lý', history: 'Lịch sử' };
type Filter = keyof typeof filterLabels;

export function DeliveryListFilter({ value, onChange, active, history }: {
  value: Filter; onChange: (value: Filter) => void; active: number; history: number;
}) {
  const [visible, setVisible] = useState(false);
  const counts = { all: active + history, active, history };
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Lọc đơn giao nhận, ${filterLabels[value]}`}
      accessibilityState={{ expanded: visible }} style={s.filter} onPress={() => setVisible(true)}>
      <Text style={s.filterText}>{filterLabels[value]}</Text>
      <ChevronDown size={16} color={Colors.textSecondary} />
    </TouchableOpacity>
    <MobileBottomSheet visible={visible} onClose={() => setVisible(false)} title="Lọc đơn giao nhận">
      <View style={s.filterOptions}>
        {(Object.keys(filterLabels) as Filter[]).map(id => (
          <TouchableOpacity key={id} accessibilityRole="radio" accessibilityState={{ checked: value === id }}
            style={[s.option, id === value && s.selected]} onPress={() => { setVisible(false); onChange(id); }}>
            <Text style={[s.filterText, s.flex]}>{filterLabels[id]}</Text>
            <Text style={s.meta}>{counts[id]} đơn</Text>
            {id === value && <Check size={18} color={Colors.primaryDark} />}
          </TouchableOpacity>
        ))}
      </View>
    </MobileBottomSheet>
  </>;
}

function StatusBadge({ label, color, bg }: { label: string; color: string; bg: string }) {
  return <View style={[s.badge, { backgroundColor: bg }]}>
    <View style={[s.dot, { backgroundColor: color }]} />
    <Text style={[s.badgeText, { color }]}>{label}</Text>
  </View>;
}

export function DeliveryTrackingRow({ info, queued, divider, onPress }: {
  info: DeliverySummary; queued: boolean; divider: boolean; onPress: () => void;
}) {
  const Icon = queued ? Clock : Truck;
  return <TouchableOpacity accessibilityRole="button" style={[s.listRow, divider && s.divider]} onPress={onPress}>
    <View style={[s.iconBox, queued && s.queuedIcon]}>
      <Icon size={21} color={queued ? Colors.warningText : Colors.primaryDark} />
    </View>
    <View style={[s.flex, s.rowCopy]}>
      <View style={s.wrap}>
        <Text style={s.rowTitle}>{info.title}</Text>
        <StatusBadge label={info.statusLabel} bg={info.statusBg} color={info.statusColor} />
      </View>
      <Text style={s.meta} numberOfLines={2}>{info.route}</Text>
      {!!info.robotName && <View style={s.robot}>
        <Bot size={15} color={Colors.textSecondary} /><Text style={s.meta}>{info.robotName}</Text>
      </View>}
    </View>
    <ChevronRight size={16} color={Colors.textMuted} />
  </TouchableOpacity>;
}

export function DeliveryOverview({ info, code, qrActor }: {
  info: DeliverySummary; code: string; qrActor?: 'sender' | 'receiver';
}) {
  return <View style={s.overview}>
    <Text style={s.title} accessibilityRole="header">{info.title}</Text>
    <View style={s.wrap}>
      {!!code && <Text selectable style={s.meta}>{code}</Text>}
      <StatusBadge label={qrActor ? (qrActor === 'receiver' ? 'Đã đến điểm giao' : 'Đã đến điểm lấy') : info.statusLabel}
        color={qrActor ? Colors.primaryDark : info.statusColor} bg={qrActor ? Colors.primaryLight : info.statusBg} />
    </View>
    {qrActor ? (
      <View style={s.compactRoute}>
        <View style={s.markA}><Text style={s.markAText}>A</Text></View>
        <Text style={s.compactName}>{info.fromText}</Text>
        <ArrowRight size={16} color={Colors.textSecondary} />
        <View style={s.markB}><Text style={s.markBText}>B</Text></View>
        <Text style={s.compactName}>{info.toText}</Text>
      </View>
    ) : (
      <View style={s.itinerary}>
        {[{ label: 'Điểm lấy hàng', value: info.fromText }, { label: 'Điểm giao hàng', value: info.toText }].map(({ label, value }, i) => (
          <View style={s.stop} key={label}>
            <View style={s.track}>
              <View style={i ? s.markB : s.markA}><Text style={i ? s.markBText : s.markAText}>{i ? 'B' : 'A'}</Text></View>
              {!i && <View style={s.connector} />}
            </View>
            <View style={[s.flex, !i && s.firstStop]}>
              <Text style={s.meta}>{label}</Text><Text style={s.stopName}>{value}</Text>
            </View>
          </View>
        ))}
      </View>
    )}
  </View>;
}

export function QrArrivalNotice({ actor, location, robot }: { actor: 'sender' | 'receiver'; location: string; robot?: string }) {
  return <View style={s.arrived} accessibilityLiveRegion="polite">
    <View style={s.qrIcon}><QrCode size={26} color={Colors.primaryDark} /></View>
    <View style={[s.flex, s.rowCopy]}>
      <Text accessibilityRole="header" style={s.noticeTitle}>Xác thực {actor === 'sender' ? 'người gửi' : 'người nhận'}</Text>
      <Text style={s.meta}>{robot || 'Robot'} đã đến {location}.</Text>
      <Text style={s.meta}>Đưa mã QR trên điện thoại trước camera robot.</Text>
    </View>
  </View>;
}

export function DeliveryOrderInfo({ info, delivery, expanded, onToggle, onLayout, children }: {
  info: DeliverySummary; delivery?: DeliveryResponse; expanded: boolean; onToggle: () => void;
  onLayout: (event: LayoutChangeEvent) => void; children?: React.ReactNode;
}) {
  const items = [
    ['Người nhận', info.recipientName], ['Robot', info.robotName],
    ['Ưu tiên', info.priorityLabel], ['Xác thực', info.authMethodLabel],
  ];
  return <View style={s.info} onLayout={onLayout}>
    <TouchableOpacity style={s.disclosure} accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={onToggle}>
      <FileText size={19} color={Colors.textPrimary} /><Text style={[s.flex, s.rowTitle]}>Thông tin đơn</Text>
      {expanded ? <ChevronUp size={17} color={Colors.textSecondary} /> : <ChevronRight size={17} color={Colors.textSecondary} />}
    </TouchableOpacity>
    <View style={[s.details, !expanded && s.hidden]}>
      {items.map(([label, value]) => value ? <View key={label} style={s.detailRow}>
        <Text style={s.meta}>{label}</Text><Text style={s.detailValue}>{value}</Text>
      </View> : null)}
      {delivery?.items?.map((item, index) => (
        <View key={item.deliveryItemId || index} style={s.detailRow}>
          <Text style={s.meta}>{item.itemName || 'Hàng giao'}</Text>
          <Text style={s.detailValue}>{item.quantity} {item.unit}</Text>
        </View>
      ))}
      {!!delivery?.deliveryNote && <View style={s.rowCopy}>
        <Text style={s.meta}>Ghi chú</Text><Text style={s.note}>{delivery.deliveryNote}</Text>
      </View>}
      {children}
    </View>
  </View>;
}

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 8, rowGap: 4 },
  filter: { minHeight: 44, flexDirection: 'row', gap: 9, alignItems: 'center', paddingHorizontal: 12, borderWidth: 1, borderRadius: 10, borderColor: Colors.border, backgroundColor: Colors.surface },
  filterText: { color: Colors.textPrimary, fontSize: 14, fontWeight: '600' },
  filterOptions: { paddingHorizontal: 16, gap: 4 },
  option: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 14, minHeight: 48, borderRadius: 10 },
  selected: { backgroundColor: Colors.primaryLight },
  listRow: { flexDirection: 'row', gap: 9, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 15 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  rowCopy: { gap: 4 },
  iconBox: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start', backgroundColor: Colors.primaryLight },
  queuedIcon: { backgroundColor: Colors.warningSurface },
  rowTitle: { fontSize: 16, lineHeight: 21, fontWeight: '700', flexShrink: 1, color: Colors.textPrimary },
  meta: { fontSize: 14, lineHeight: 20, color: Colors.textSecondary, flexShrink: 1 },
  badge: { flexDirection: 'row', gap: 5, alignItems: 'center', alignSelf: 'flex-start', borderRadius: 15, paddingHorizontal: 8, paddingVertical: 3, maxWidth: '100%' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '700', flexShrink: 1 },
  robot: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  overview: { gap: 8 },
  title: { fontSize: 27, lineHeight: 34, color: Colors.textPrimary, fontWeight: '700' },
  itinerary: { marginTop: 8, paddingVertical: 16, borderTopWidth: 1, borderBottomWidth: 1, borderColor: Colors.border },
  stop: { flexDirection: 'row', gap: 12 },
  track: { alignItems: 'center', width: 30 },
  connector: { flex: 1, width: 1, backgroundColor: '#ADCFD3' },
  firstStop: { paddingBottom: 16 },
  markA: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: Colors.primary },
  markB: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: Colors.primaryLight },
  markAText: { fontWeight: '700', color: Colors.textInverse },
  markBText: { fontWeight: '700', color: Colors.primaryDark },
  stopName: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: Colors.textPrimary },
  compactRoute: { marginTop: 8, flexDirection: 'row', alignItems: 'center', paddingVertical: 17, gap: 7, borderTopWidth: 1, borderBottomWidth: 1, borderColor: Colors.border },
  compactName: { flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '600', color: Colors.textPrimary },
  arrived: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderRadius: 14, backgroundColor: '#E7F6F5' },
  qrIcon: { alignItems: 'center', justifyContent: 'center', width: 48, height: 52, borderRadius: 12, backgroundColor: '#D5EFEE' },
  noticeTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: Colors.textPrimary },
  info: { borderWidth: 1, borderColor: Colors.border, borderRadius: 12, backgroundColor: Colors.surface },
  disclosure: { minHeight: 48, paddingHorizontal: 13, gap: 9, flexDirection: 'row', alignItems: 'center' },
  details: { paddingHorizontal: 13, paddingBottom: 12, gap: 9 },
  hidden: { display: 'none' },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14 },
  detailValue: { fontSize: 14, lineHeight: 20, flexShrink: 1, textAlign: 'right', color: Colors.textPrimary, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20, color: Colors.textPrimary },
});
