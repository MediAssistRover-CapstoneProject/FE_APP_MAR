import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  TextInput,
} from 'react-native';
import { Colors, BorderRadius } from '../../constants/theme';
import { staffApi } from '../../api/modules/staff.api';
import { userMessage } from '../../api/userMessage';
import { OnDutyStaffResponse } from '../../api/types';
import {
  User,
  RefreshCw,
  X,
  Search,
  ChevronRight,
  Clock,
  MapPin,
  Check,
} from 'lucide-react-native';
import { MobileBottomSheet } from '../common/MobileBottomSheet';

interface StaffOnDutyPickerProps {
  mapId?: string;
  roomId?: string;
  roomName?: string;
  selectedStaff: OnDutyStaffResponse | null;
  onSelect: (staff: OnDutyStaffResponse) => void;
  onClear?: () => void;
  disabled?: boolean;
  /** Người gửi hàng hiện tại: không được xuất hiện trong danh sách người nhận */
  excludeAccountId?: string | null;
}

export const StaffOnDutyPicker: React.FC<StaffOnDutyPickerProps> = ({
  mapId,
  roomId,
  roomName,
  selectedStaff,
  onSelect,
  onClear,
  disabled = false,
  excludeAccountId,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [staffList, setStaffList] = useState<OnDutyStaffResponse[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchText, setSearchText] = useState('');
  const [filterByRoom, setFilterByRoom] = useState(true);

  useEffect(() => {
    setFilterByRoom(true);
  }, [roomId]);

  const loadStaff = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const activeRoomFilter = filterByRoom ? roomId : undefined;
      const res = await staffApi.getOnDutyStaff({
        mapId,
        roomId: activeRoomFilter,
        page: 0,
        size: 100,
      });
      const excludeId = (excludeAccountId || '').trim().toLowerCase();
      setStaffList(
        (res.content || []).filter(
          (s) => !excludeId || String(s.accountId || '').trim().toLowerCase() !== excludeId
        )
      );
    } catch (err: any) {
      setError(userMessage(err, 'Không tải được danh sách nhân viên trực.'));
      setStaffList([]);
    } finally {
      setIsLoading(false);
    }
  }, [mapId, roomId, filterByRoom, excludeAccountId]);

  useEffect(() => {
    if (showModal) {
      void loadStaff();
    }
  }, [showModal, loadStaff]);

  const formatTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const filtered = searchText.trim()
    ? staffList.filter(
        (s) =>
          s.fullName.toLowerCase().includes(searchText.toLowerCase()) ||
          (s.roomName || '').toLowerCase().includes(searchText.toLowerCase()) ||
          (s.roomCode || '').toLowerCase().includes(searchText.toLowerCase())
      )
    : staffList;

  return (
    <>
      <TouchableOpacity
        style={[styles.selectTrigger, disabled && styles.btnDisabled]}
        onPress={() => setShowModal(true)}
        disabled={disabled}
        accessibilityState={{ disabled }}
        accessibilityLabel={selectedStaff ? `Đổi người nhận, ${selectedStaff.fullName}` : 'Chọn nhân viên đang trực'}
        accessibilityRole="button"
        activeOpacity={0.8}
      >
        <User size={20} color={Colors.textSecondary} />
        <View style={styles.flex}>
          <Text style={styles.fieldLabel}>Người nhận</Text>
          <Text style={[styles.selectedName, !selectedStaff && styles.placeholder]}>
            {selectedStaff?.fullName || 'Chọn nhân viên đang trực'}
          </Text>
        </View>
        <ChevronRight size={18} color={Colors.textSecondary} />
      </TouchableOpacity>

      {/* Staff picker Bottom Sheet */}
      <MobileBottomSheet
        visible={showModal}
        onClose={() => setShowModal(false)}
        title={
          roomId && filterByRoom
            ? `Nhân viên trực · ${roomName || 'Phòng'}`
            : 'Nhân viên đang trực'
        }
        subtitle="Chọn nhân viên y tế đang nhận ca trực để giao hàng"
      >
        {({ onScroll }) => (
        <View style={styles.sheetContent}>
          {/* Lọc theo phòng */}
          {roomId && (
            <View style={styles.filterBar}>
              <Text style={styles.filterBarText} numberOfLines={1}>
                {filterByRoom
                  ? `Đang lọc: ${roomName || 'Phòng đã chọn'}`
                  : 'Đang xem tất cả phòng'}
              </Text>
              <TouchableOpacity
                onPress={() => setFilterByRoom(!filterByRoom)}
                style={styles.filterToggleBtn}
                activeOpacity={0.7}
              >
                <Text style={styles.filterBarToggle}>
                  {filterByRoom ? 'Xem tất cả' : `Chỉ xem ${roomName || 'phòng'}`}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Ô tìm kiếm & nút tải lại */}
          <View style={styles.searchRow}>
            <View style={styles.searchBox}>
              <Search size={16} color={Colors.textSecondary} />
              <TextInput
                style={styles.searchInput}
                placeholder="Tìm theo tên hoặc phòng trực..."
                placeholderTextColor={Colors.textMuted}
                value={searchText}
                onChangeText={setSearchText}
                autoCapitalize="none"
              />
            </View>
            <TouchableOpacity
              onPress={loadStaff}
              disabled={isLoading}
              style={styles.refreshBtn}
              accessibilityLabel="Tải lại danh sách"
              activeOpacity={0.7}
            >
              {isLoading ? (
                <ActivityIndicator size="small" color={Colors.primaryDark} />
              ) : (
                <RefreshCw size={18} color={Colors.primaryDark} />
              )}
            </TouchableOpacity>
          </View>

          {/* Danh sách nhân viên */}
          <ScrollView
            style={styles.listContainer}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            onScroll={onScroll}
            scrollEventThrottle={16}
          >
            {error ? (
              <Text style={styles.errorText}>{error}</Text>
            ) : filtered.length === 0 ? (
              <Text style={styles.emptyText}>
                {isLoading
                  ? 'Đang tải danh sách nhân viên trực...'
                  : searchText.trim()
                  ? 'Không tìm thấy nhân viên phù hợp.'
                  : roomId && filterByRoom
                  ? 'Phòng này chưa có nhân viên đang trực.'
                  : 'Không có nhân viên nào đang trực.'}
              </Text>
            ) : (
              filtered.map((staff) => {
                const isSelected = selectedStaff?.accountId === staff.accountId;
                return (
                  <TouchableOpacity
                    key={staff.staffProfileId + staff.shiftId}
                    style={[
                      styles.staffItem,
                      isSelected && styles.staffItemSelected,
                      disabled && { opacity: 0.6 },
                    ]}
                    onPress={() => {
                      if (!disabled) {
                        onSelect(staff);
                        setShowModal(false);
                      }
                    }}
                    disabled={disabled}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, disabled }}
                    activeOpacity={0.75}
                  >
                    <View
                      style={[
                        styles.itemAvatar,
                        isSelected && styles.itemAvatarSelected,
                      ]}
                    >
                      {isSelected ? (
                        <Check size={18} color="#FFFFFF" strokeWidth={2.5} />
                      ) : (
                        <User size={18} color={Colors.primaryDark} />
                      )}
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.staffName}>{staff.fullName}</Text>
                      <View style={styles.metaRow}>
                        <MapPin size={12} color={Colors.textSecondary} />
                        <Text style={styles.staffMeta}>
                          {staff.roomName || staff.roomCode || 'Chưa rõ phòng'}
                        </Text>
                        <Text style={styles.metaDot}>•</Text>
                        <Clock size={12} color={Colors.textSecondary} />
                        <Text style={styles.staffMeta}>
                          {formatTime(staff.startsAt)} – {formatTime(staff.endsAt)}
                        </Text>
                      </View>
                    </View>
                    {staff.deliverable && (
                      <View style={styles.deliverableBadge}>
                        <Text style={styles.deliverableText}>Nhận hàng</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>

          {selectedStaff && onClear && (
            <TouchableOpacity style={styles.clearBtn} disabled={disabled}
              accessibilityLabel="Bỏ chọn người nhận" accessibilityRole="button"
              onPress={() => { onClear(); setShowModal(false); }}>
              <X size={16} color={Colors.textSecondary} />
              <Text style={styles.clearText}>Bỏ chọn người nhận</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.footerText}>
            {filtered.length} nhân viên
            {roomId && filterByRoom
              ? ` tại ${roomName || 'phòng này'}`
              : mapId
              ? ' trên bản đồ hiện tại'
              : ''}
          </Text>
        </View>
        )}
      </MobileBottomSheet>
    </>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  selectTrigger: {
    flexDirection: 'row', alignItems: 'center', gap: 15, paddingHorizontal: 3, minHeight: 74,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border,
  },
  fieldLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary, marginBottom: 3 },
  placeholder: { color: Colors.primaryDark },
  selectedName: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: Colors.textPrimary },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 6,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceMuted,
    paddingTop: 8,
  },
  clearText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  btnDisabled: {
    opacity: 0.4,
  },
  sheetContent: {
    gap: 12,
    maxHeight: 520,
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterBarText: {
    fontSize: 12,
    color: Colors.textPrimary,
    fontWeight: '600',
    flex: 1,
  },
  filterToggleBtn: {
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  filterBarToggle: {
    fontSize: 12,
    color: Colors.primaryDark,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 44,
    backgroundColor: Colors.surfaceMuted,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    padding: 0,
  },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContainer: {
    maxHeight: 320,
  },
  listContent: {
    gap: 8,
    paddingVertical: 4,
  },
  staffItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    minHeight: 64,
  },
  staffItemSelected: {
    backgroundColor: Colors.primaryLight,
    borderColor: Colors.primaryDark,
    borderWidth: 1.5,
  },
  itemAvatar: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemAvatarSelected: {
    backgroundColor: Colors.actionSurface,
  },
  staffName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
    flexWrap: 'wrap',
  },
  staffMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  metaDot: {
    fontSize: 10,
    color: '#D4D4D8',
  },
  deliverableBadge: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  deliverableText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  footerText: {
    fontSize: 12,
    color: Colors.textMuted,
    textAlign: 'center',
    paddingTop: 4,
  },
  emptyText: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 32,
  },
  errorText: {
    color: '#DC2626',
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 16,
  },
});
