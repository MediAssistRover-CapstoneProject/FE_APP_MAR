import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowRight, CheckCircle2, ChevronRight, Clock, Lock, Package, PackageCheck, Truck } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import type { OrganizedDeliveryNotificationItem } from '../../screens/main/deliveryNotificationOrganizer';

interface DeliveryNoticeProps {
  item: OrganizedDeliveryNotificationItem;
  time: string;
  unread: boolean;
  pinned?: boolean;
  destination?: string;
  robot?: string;
  busy: boolean;
  onOpen: () => void;
  onFinish: () => void;
  onLock: () => void;
}

function eventTitle(item: OrganizedDeliveryNotificationItem, destination?: string) {
  switch (item.lifecycleState) {
    case 'ARRIVED_ACTIONABLE': return destination ? `Robot đã đến ${destination}` : 'Robot đã đến điểm giao';
    case 'APPROACHING_ACTIONABLE': return 'Robot sắp đến';
    case 'CREATED_ACTIONABLE': return 'Có đơn giao hàng mới';
    case 'RECEIVED_PENDING_FINISH': return 'Cần hoàn tất giao nhận';
    case 'COMPLETED': return 'Đã hoàn thành giao nhận';
    default: return item.badgeLabel;
  }
}

export function DeliveryNoticeRow({ item, time, unread, pinned, destination, robot, busy, onOpen, onFinish, onLock }: DeliveryNoticeProps) {
  const arrived = item.lifecycleState === 'ARRIVED_ACTIONABLE';
  const needsFinish = item.lifecycleState === 'RECEIVED_PENDING_FINISH';
  const completed = item.lifecycleState === 'COMPLETED';
  const title = eventTitle(item, destination);
  const identity = item.itemName || item.jobCode || '';
  const subtitle = [identity, !arrived && destination, robot].filter(Boolean).join(' · ');
  const displayTime = /^\d+ (phút|giờ|ngày)$/.test(time) ? `${time} trước` : time;
  const showAction = needsFinish || (pinned && arrived);
  const Icon = item.isLocked ? Lock : completed ? CheckCircle2 : needsFinish ? PackageCheck :
    item.lifecycleState === 'APPROACHING_ACTIONABLE' ? Truck : Package;

  const content = (
    <View style={styles.summary}>
      <View style={[styles.icon, (arrived || needsFinish) && styles.arrivalIcon]}>
        <Icon size={22} color={item.isLocked ? Colors.textSecondary : Colors.primaryDark} />
      </View>
      <View style={styles.copy}>
        <Text style={[styles.title, pinned && styles.featureTitle]}>{title}</Text>
        {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
        <Text style={styles.time}>{[displayTime, item.itemQuantityLabel].filter(Boolean).join(' · ')}</Text>
      </View>
      {unread && !item.isLocked ? <View style={styles.unread} /> :
        !showAction && <ChevronRight size={15} color={Colors.textMuted} />}
    </View>
  );
  return (
    <View style={pinned ? styles.pinned : styles.feedRow}>
      {pinned && arrived ? content : (
        <TouchableOpacity style={styles.openRow} accessibilityRole="button"
          accessibilityLabel={[title, subtitle, unread && 'Chưa đọc'].filter(Boolean).join(', ')}
          accessibilityHint={item.isLocked ? 'Xem lý do đơn bị khóa' : 'Mở chi tiết giao nhận'}
          onPress={onOpen} activeOpacity={0.75}>{content}</TouchableOpacity>
      )}
      {showAction && (
        <TouchableOpacity style={[styles.action, busy && styles.busy]} onPress={needsFinish ? onFinish : onOpen}
          disabled={busy} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} activeOpacity={0.82}>
          <Text style={styles.actionText}>{needsFinish ? item.primaryActionLabel : 'Mở đơn nhận hàng'}</Text>
          {busy ? <ActivityIndicator size="small" color={Colors.textInverse} /> :
            needsFinish ? <CheckCircle2 size={17} color={Colors.textInverse} /> : <ArrowRight size={18} color={Colors.textInverse} />}
        </TouchableOpacity>
      )}
      {item.isStaleToday && !item.isLocked && (
        <View style={styles.stale}>
          <Clock size={14} color={Colors.warningText} />
          <Text style={styles.staleText}>Đơn đã chờ lâu</Text>
          <TouchableOpacity style={styles.lockAction} accessibilityRole="button" disabled={busy} onPress={onLock}>
            <Lock size={14} color={Colors.textSecondary} /><Text style={styles.lockText}>Khóa treo</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pinned: { padding: 14, gap: 12, borderWidth: 1, borderColor: '#A9D6D6', borderRadius: 14, backgroundColor: '#F2FAF9' },
  feedRow: { paddingVertical: 12, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  openRow: { minHeight: 44, justifyContent: 'center' },
  summary: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  arrivalIcon: { backgroundColor: Colors.primaryLight },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: Colors.textPrimary },
  featureTitle: { fontSize: 18, lineHeight: 24 },
  subtitle: { fontSize: 14, lineHeight: 20, color: Colors.textSecondary },
  time: { fontSize: 12, lineHeight: 18, color: Colors.textMuted },
  unread: { width: 8, height: 8, borderRadius: 4, marginTop: 7, backgroundColor: Colors.primary },
  action: { minHeight: 46, borderRadius: 10, backgroundColor: Colors.actionSurface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9 },
  actionText: { flexShrink: 1, fontSize: 15, lineHeight: 21, fontWeight: '700', color: Colors.textInverse },
  busy: { opacity: 0.6 },
  stale: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  staleText: { flex: 1, color: Colors.warningText, fontSize: 12 },
  lockAction: { flexDirection: 'row', gap: 5, alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 8 },
  lockText: { fontSize: 13, color: Colors.textSecondary, fontWeight: '600' },
});
