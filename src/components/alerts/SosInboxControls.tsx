import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Check, SlidersHorizontal } from 'lucide-react-native';
import type { SosFeedFilterTab } from '../../screens/main/facebookNotificationFeed';
import { Colors } from '../../constants/theme';
import { MobileBottomSheet } from '../common/MobileBottomSheet';

type SubView = 'fb_feed' | 'emergency';

export function SosInboxTabs({ value, onChange, unread, waiting }: {
  value: SubView; onChange: (value: SubView) => void; unread: number; waiting: number;
}) {
  return <View style={s.tabs}>
    {([
      { id: 'fb_feed', label: 'Thông báo', accessible: 'Thông báo trực SOS', count: unread },
      { id: 'emergency', label: 'Khẩn cấp', accessible: 'Cảnh báo khẩn cấp', count: waiting },
    ] as const).map(({ id, label, accessible, count }) => {
      const selected = value === id;
      return <TouchableOpacity key={id} style={[s.tab, selected && s.activeTab]}
        accessibilityRole="tab" accessibilityLabel={accessible} accessibilityState={{ selected }}
        accessibilityHint={id === 'fb_feed' ? `${count} thông báo chưa đọc` : `${count} cảnh báo chờ tiếp nhận`}
        onPress={() => onChange(id)}>
        <Text style={[s.tabLabel, selected && s.activeLabel]}>{label}</Text>
        {count > 0 && <Text style={[s.count, selected && s.activeCount]}>{count}</Text>}
      </TouchableOpacity>;
    })}
  </View>;
}

const labels: Record<SosFeedFilterTab, string> = {
  all: 'Tất cả', unread: 'Chưa đọc', sos: 'Khẩn cấp SOS', delivery: 'Giao nhận hàng',
};

export function SosFeedFilter({ value, onChange, counts }: {
  value: SosFeedFilterTab; onChange: (value: SosFeedFilterTab) => void; counts: Record<SosFeedFilterTab, number>;
}) {
  const [open, setOpen] = useState(false);
  return <View style={s.filterRow}>
    <Text style={s.resultCount}>{counts[value]} thông báo</Text>
    <TouchableOpacity style={s.filterBtn} accessibilityRole="button" accessibilityLabel={`Lọc thông báo, ${labels[value]}`}
      accessibilityState={{ expanded: open }} onPress={() => setOpen(true)}>
      <SlidersHorizontal color={Colors.textSecondary} size={16} /><Text style={s.filterLabel}>{labels[value]}</Text>
    </TouchableOpacity>
    <MobileBottomSheet title="Lọc thông báo" visible={open} onClose={() => setOpen(false)}>
      {(Object.keys(labels) as SosFeedFilterTab[]).map(id => <TouchableOpacity key={id}
        accessibilityRole="radio" accessibilityState={{ checked: value === id }} style={s.option}
        onPress={() => { onChange(id); setOpen(false); }}>
        <Text style={s.optionLabel}>{labels[id]}</Text><Text style={s.resultCount}>{counts[id]}</Text>
        <View style={s.checkSpace}>{id === value && <Check color={Colors.primary} size={18} />}</View>
      </TouchableOpacity>)}
    </MobileBottomSheet>
  </View>;
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderColor: Colors.border, paddingHorizontal: 16, gap: 8, backgroundColor: Colors.surface },
  tab: { flex: 1, minHeight: 50, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7,
    borderBottomWidth: 2, borderBottomColor: 'transparent' },
  activeTab: { borderBottomColor: Colors.primary },
  tabLabel: { fontSize: 15, fontWeight: '600', color: Colors.textSecondary },
  activeLabel: { color: Colors.primaryDark, fontWeight: '700' },
  count: { fontSize: 12, lineHeight: 18, paddingHorizontal: 6, borderRadius: 8, backgroundColor: Colors.surfaceMuted, color: Colors.textSecondary },
  activeCount: { color: Colors.primaryDark, backgroundColor: Colors.primaryLight },
  filterRow: { flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  filterBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderWidth: 1,
    borderRadius: 10, borderColor: Colors.border },
  filterLabel: { color: Colors.textPrimary, fontWeight: '600', fontSize: 14 },
  resultCount: { fontSize: 14, color: Colors.textSecondary },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 6 },
  optionLabel: { flex: 1, fontSize: 16, color: Colors.textPrimary },
  checkSpace: { width: 18 },
});
