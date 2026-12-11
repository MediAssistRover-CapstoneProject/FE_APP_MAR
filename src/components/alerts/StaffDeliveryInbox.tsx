import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Bell, Check, ChevronDown, ChevronRight, SlidersHorizontal, X } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { StaffHeader } from '../common/StaffHeader';
import { MobileBottomSheet } from '../common/MobileBottomSheet';
import { NotificationHeaderMenu } from './NotificationHeaderMenu';
import {
  filterOrganizedDeliveryFeed,
  type DeliveryFeedFilterTab,
  type OrganizedDeliveryFeedResult,
  type OrganizedDeliveryNotificationItem,
} from '../../screens/main/deliveryNotificationOrganizer';

interface InboxFilters {
  status: DeliveryFeedFilterTab;
  month: string;
}

const defaultFilters: InboxFilters = { status: 'all', month: 'ALL' };
const statuses: { value: DeliveryFeedFilterTab; label: string }[] = [
  { value: 'all', label: 'Tất cả' },
  { value: 'actionable', label: 'Cần nhận' },
  { value: 'completed', label: 'Hoàn thành' },
  { value: 'locked', label: 'Đã khóa' },
];

interface Props {
  accessibilityLabel: string;
  feed: OrganizedDeliveryFeedResult;
  unreadItems: OrganizedDeliveryNotificationItem[];
  loading: boolean;
  loadFailed?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onMarkAllRead: () => void;
  renderRow: (
    item: OrganizedDeliveryNotificationItem,
    unread: boolean,
    options?: { pinned?: boolean }
  ) => React.ReactNode;
}

function FilterOption({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.option, selected && styles.optionSelected]}
    >
      <Text style={[styles.optionText, selected && styles.activeText]}>{label}</Text>
      {selected && <Check size={16} color={Colors.primary} />}
    </TouchableOpacity>
  );
}

export function StaffDeliveryInbox({
  accessibilityLabel, feed, unreadItems, loading, loadFailed = false, refreshing, onRefresh, onMarkAllRead, renderRow,
}: Props) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [filters, setFilters] = useState<InboxFilters>(defaultFilters);
  const [draft, setDraft] = useState<InboxFilters | null>(null);
  const [expandedDays, setExpandedDays] = useState<string[]>([]);
  const focused = useIsFocused();
  const unreadIds = useMemo(() => new Set(unreadItems.map(item => item.orderKey)), [unreadItems]);

  useEffect(() => {
    if (!focused) setDraft(null);
  }, [focused]);

  const selectedMonth = feed.availableMonths.find(month => month.monthKey === filters.month);
  useEffect(() => {
    if (filters.month !== 'ALL' && !selectedMonth) {
      setFilters(current => ({ ...current, month: 'ALL' }));
    }
  }, [filters.month, selectedMonth]);

  const { pinned, days } = useMemo(() => {
    const months = filterOrganizedDeliveryFeed(feed, {
      filterTab: filters.status, selectedMonthKey: selectedMonth?.monthKey,
    });
    const pinned: OrganizedDeliveryNotificationItem[] = [];
    const days = months.flatMap(month => month.days.flatMap(day => {
      const items: OrganizedDeliveryNotificationItem[] = [];
      for (const item of day.items) {
        if (unreadOnly && !unreadIds.has(item.orderKey)) continue;
        if (item.lifecycleState === 'ARRIVED_ACTIONABLE' || item.lifecycleState === 'RECEIVED_PENDING_FINISH') {
          pinned.push(item);
        } else {
          items.push(item);
        }
      }
      return items.length ? [{ ...day, items }] : [];
    }));
    return { pinned, days };
  }, [feed, filters.status, selectedMonth, unreadIds, unreadOnly]);

  const activeStatus = statuses.find(status => status.value === filters.status);
  const summary = [filters.status !== 'all' && activeStatus?.label, selectedMonth?.monthLabel].filter(Boolean).join(' · ');
  const empty = pinned.length === 0 && days.length === 0;
  const hasFilters = Boolean(summary);
  const showLoadError = loadFailed && !feed.items.length;
  const reset = () => {
    setFilters(defaultFilters);
    setUnreadOnly(false);
    setExpandedDays([]);
  };

  return (
    <View style={styles.screen}>
      <StaffHeader title="Thông báo" rightAction={
        <NotificationHeaderMenu unreadCount={unreadIds.size} refreshing={refreshing}
          onRefresh={onRefresh} onMarkAllRead={onMarkAllRead} />
      } />
      <View style={styles.toolbar}>
        <View style={styles.tabBar}>
          {[{ label: 'Tất cả', unread: false }, { label: 'Chưa đọc', unread: true }].map(tab => {
            const selected = unreadOnly === tab.unread;
            return (
              <TouchableOpacity key={tab.label} accessibilityRole="tab" accessibilityLabel={tab.label}
                accessibilityState={{ selected }} onPress={() => setUnreadOnly(tab.unread)}
                style={[styles.tab, selected && styles.selectedTab]}>
                <Text style={[styles.tabLabel, selected && styles.activeText]}>{tab.label}</Text>
                {tab.unread && unreadIds.size > 0 && <Text style={styles.unreadCount}>{unreadIds.size}</Text>}
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Lọc thông báo"
            accessibilityState={{ expanded: draft !== null }}
            style={[styles.filterTrigger, hasFilters && styles.optionSelected]} onPress={() => setDraft(filters)}>
            <SlidersHorizontal size={16} color={hasFilters ? Colors.primaryDark : Colors.textSecondary} />
            <Text style={[styles.optionText, hasFilters && styles.activeText]}>Lọc</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView accessibilityLabel={accessibilityLabel} contentContainerStyle={styles.timeline} style={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} colors={[Colors.primary]} />}>
        {hasFilters && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Xóa bộ lọc, ${summary}`}
            onPress={() => setFilters(defaultFilters)} style={styles.appliedFilters}>
            <Text style={styles.appliedText}>{summary}</Text><X size={14} color={Colors.primaryDark} />
          </TouchableOpacity>
        )}
        {pinned.length > 0 && (
          <View style={styles.group}>
            <Text accessibilityRole="header" style={styles.heading}>Cần xử lý</Text>
            {pinned.map(item => <React.Fragment key={item.orderKey}>{renderRow(item, unreadIds.has(item.orderKey), { pinned: true })}</React.Fragment>)}
          </View>
        )}
        {days.map(day => {
          const expanded = day.isToday || expandedDays.includes(day.dateKey);
          return (
            <View key={day.dateKey} style={day.isToday ? styles.group : styles.historyGroup}>
              {day.isToday ? <Text accessibilityRole="header" style={styles.heading}>{day.title}</Text> : (
                <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }}
                  onPress={() => setExpandedDays(previous => previous.includes(day.dateKey)
                    ? previous.filter(key => key !== day.dateKey) : [...previous, day.dateKey])}
                  style={styles.dayToggle}>
                  <Text style={styles.dayTitle}>{day.title}</Text>
                  <Text style={styles.dayCount}>{day.items.length} đơn</Text>
                  {expanded ? <ChevronDown color={Colors.textSecondary} size={17} /> : <ChevronRight color={Colors.textSecondary} size={17} />}
                </TouchableOpacity>
              )}
              {expanded && day.items.map(item => (
                <React.Fragment key={item.orderKey}>{renderRow(item, unreadIds.has(item.orderKey))}</React.Fragment>
              ))}
            </View>
          );
        })}
        {empty && (
          <View style={styles.empty}>
            {loading && !feed.items.length ? (
              <ActivityIndicator color={Colors.primary} accessibilityLabel="Đang tải thông báo" />
            ) : (
              <>
                <View style={styles.emptyIcon}><Bell size={25} color={Colors.primary} /></View>
                <Text accessibilityRole="header" style={styles.emptyTitle}>
                  {showLoadError ? 'Chưa tải được thông báo' : hasFilters ? 'Không có đơn phù hợp' : unreadOnly ? 'Đã đọc hết thông báo' : 'Chưa có thông báo nhận hàng'}
                </Text>
                <TouchableOpacity accessibilityRole="button" style={styles.emptyAction}
                  onPress={showLoadError || (!hasFilters && !unreadOnly) ? onRefresh : reset}>
                  <Text style={styles.activeText}>{showLoadError ? 'Thử lại' : hasFilters || unreadOnly ? 'Xem tất cả thông báo' : 'Cập nhật lại'}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </ScrollView>

      <MobileBottomSheet visible={draft !== null && focused} title="Lọc thông báo" onClose={() => setDraft(null)}>
        {({ onScroll }) => draft && (
          <View style={styles.sheet}>
            <ScrollView style={styles.sheetScroll} onScroll={onScroll} scrollEventThrottle={16}
              showsVerticalScrollIndicator={false} contentContainerStyle={styles.optionsBody}>
              <Text style={styles.filterHeading}>Trạng thái giao nhận</Text>
              <View style={styles.optionGroup}>
                {statuses.map(option => <FilterOption key={option.value} label={option.label} selected={draft.status === option.value}
                  onPress={() => setDraft({ ...draft, status: option.value })} />)}
              </View>
              {feed.availableMonths.length > 0 && <>
                <Text style={styles.filterHeading}>Tháng</Text>
                <View style={styles.optionGroup}>
                  <FilterOption label="Tất cả tháng" selected={draft.month === 'ALL'}
                    onPress={() => setDraft({ ...draft, month: 'ALL' })} />
                  {feed.availableMonths.map(month => <FilterOption key={month.monthKey} label={month.monthLabel}
                    selected={draft.month === month.monthKey} onPress={() => setDraft({ ...draft, month: month.monthKey })} />)}
                </View>
              </>}
            </ScrollView>
            <View style={styles.sheetFooter}>
              <TouchableOpacity accessibilityRole="button" onPress={() => setDraft(defaultFilters)} style={styles.reset}>
                <Text style={styles.resetText}>Đặt lại</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" style={styles.apply}
                onPress={() => { setFilters(draft); setExpandedDays([]); setDraft(null); }}>
                <Text style={styles.applyText}>Áp dụng</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </MobileBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.surface },
  scroll: { flex: 1 },
  toolbar: { backgroundColor: Colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  tabBar: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 16, minHeight: 54,
    flexDirection: 'row', alignItems: 'center', gap: 9 },
  tab: { minHeight: 54, flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 5,
    borderBottomWidth: 2, borderBottomColor: 'transparent' },
  selectedTab: { borderBottomColor: Colors.primary },
  tabLabel: { fontSize: 15, fontWeight: '600', color: Colors.textSecondary },
  activeText: { fontWeight: '700', color: Colors.primaryDark },
  unreadCount: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: Colors.primaryDark,
    minWidth: 20, textAlign: 'center', paddingHorizontal: 4, borderRadius: 7, backgroundColor: Colors.primaryLight },
  filterTrigger: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 12,
    marginLeft: 'auto', borderWidth: 1, borderColor: Colors.border, borderRadius: 10 },
  timeline: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 15, paddingBottom: 32 },
  group: { marginBottom: 12 },
  heading: { fontSize: 19, lineHeight: 26, letterSpacing: -0.3, fontWeight: '700', color: Colors.textPrimary, marginBottom: 8 },
  historyGroup: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  dayToggle: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 55, paddingVertical: 9 },
  dayTitle: { flex: 1, fontSize: 15, fontWeight: '700', color: Colors.textPrimary },
  dayCount: { fontSize: 13, color: Colors.textSecondary },
  appliedFilters: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 4 },
  appliedText: { fontSize: 13, color: Colors.primaryDark, fontWeight: '600', flexShrink: 1 },
  empty: { alignItems: 'center', paddingVertical: 45, gap: 8 },
  emptyIcon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryLight },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: Colors.textPrimary, textAlign: 'center' },
  emptyAction: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  sheet: { flexShrink: 1 }, sheetScroll: { flexShrink: 1 }, optionsBody: { paddingBottom: 12 },
  filterHeading: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: Colors.textPrimary, marginVertical: 8 },
  optionGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 6 },
  option: { minHeight: 44, flexDirection: 'row', gap: 6, paddingHorizontal: 12, alignItems: 'center',
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10 },
  optionSelected: { backgroundColor: Colors.primaryLight, borderColor: Colors.primary },
  optionText: { fontSize: 14, fontWeight: '600', color: Colors.textSecondary },
  sheetFooter: { flexDirection: 'row', gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.border },
  reset: { minHeight: 46, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  resetText: { fontSize: 14, fontWeight: '600', color: Colors.textSecondary },
  apply: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: Colors.actionSurface },
  applyText: { fontSize: 15, fontWeight: '700', color: Colors.textInverse },
});
