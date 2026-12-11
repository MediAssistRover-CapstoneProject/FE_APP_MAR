import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import type { ShiftResponse } from '../../api/types';
import { BorderRadius, Colors } from '../../constants/theme';
import { monthWeeks, moveMonth, shiftsForDay } from '../../screens/main/shiftCalendar';

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const dayFormatter = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

interface ShiftMonthCalendarProps {
  selectedDay: Date;
  today: Date;
  shifts: readonly ShiftResponse[];
  onSelectDay: (day: Date) => void;
}

export function ShiftMonthCalendar({ selectedDay, today, shifts, onSelectDay }: ShiftMonthCalendarProps) {
  const year = selectedDay.getFullYear();
  const month = selectedDay.getMonth();
  const weeks = useMemo(() => {
    const first = new Date(year, month, 1);
    const nextMonth = new Date(year, month + 1, 1).getTime();
    const inMonth = shifts.filter(shift => Date.parse(shift.startsAt) < nextMonth && Date.parse(shift.endsAt) > first.getTime());
    return monthWeeks(first).map(week => week.map(day => day && { day, count: shiftsForDay(inMonth, day).length }));
  }, [year, month, shifts]);
  const todayKey = today.toDateString();

  return (
    <View style={styles.panel}>
      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.arrow} accessibilityRole="button" accessibilityLabel="Tháng trước"
          onPress={() => onSelectDay(moveMonth(selectedDay, -1))}>
          <ChevronLeft size={22} color={Colors.textSecondary} />
        </TouchableOpacity>
        <Text style={styles.monthTitle} accessibilityRole="header" accessibilityLiveRegion="polite">
          Tháng {month + 1}, {year}
        </Text>
        <TouchableOpacity style={styles.arrow} accessibilityRole="button" accessibilityLabel="Tháng sau"
          onPress={() => onSelectDay(moveMonth(selectedDay, 1))}>
          <ChevronRight size={22} color={Colors.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.todayTarget} accessibilityRole="button" accessibilityLabel="Hôm nay"
          onPress={() => onSelectDay(today)}>
          <View style={styles.todayPill}>
            <Text style={styles.todayLabel}>Hôm nay</Text>
          </View>
        </TouchableOpacity>
      </View>

      <View style={styles.weekdays}>
        {weekdays.map(label => <Text key={label} style={styles.weekday}>{label}</Text>)}
      </View>
      {weeks.map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((cell, column) => {
            if (!cell) return <View key={column} style={styles.dayCell} />;
            const { day, count } = cell;
            const selected = day.getDate() === selectedDay.getDate();
            const isToday = day.toDateString() === todayKey;
            const label = [dayFormatter.format(day), isToday && 'hôm nay', `${count} ca trực`]
              .filter(Boolean).join(', ');
            return (
              <TouchableOpacity key={column} style={styles.dayCell} accessibilityRole="button"
                accessibilityLabel={label} accessibilityState={{ selected }}
                onPress={() => onSelectDay(day)} activeOpacity={0.7}>
                <View style={[styles.dayDisk, isToday && styles.todayDisk, selected && styles.selectedDisk]}>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.dayNumber, selected && styles.selectedNumber]}>
                    {day.getDate()}
                  </Text>
                </View>
                <View style={[styles.dotSpace, count > 0 && styles.shiftDot]} />
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
      <View style={styles.legend}>
        <View style={styles.legendDot} />
        <Text style={styles.legendText}>Có ca trực</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
    borderRadius: BorderRadius.card, paddingHorizontal: 9, paddingTop: 7, paddingBottom: 10,
  },
  toolbar: { flexDirection: 'row', alignItems: 'center', marginHorizontal: -4, marginBottom: 4 },
  arrow: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { flex: 1, textAlign: 'center', color: Colors.textPrimary, fontSize: 16, fontWeight: '700' },
  todayTarget: { minHeight: 44, justifyContent: 'center', marginRight: 3 },
  todayPill: {
    borderWidth: 1, borderColor: Colors.primary, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5,
  },
  todayLabel: { color: Colors.primaryDark, fontWeight: '600', fontSize: 13 },
  weekdays: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderColor: Colors.border, marginBottom: 3 },
  weekday: { flex: 1, textAlign: 'center', color: Colors.textSecondary, fontSize: 13, fontWeight: '600' },
  week: { flexDirection: 'row' },
  dayCell: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  dayDisk: {
    width: '92%', maxWidth: 34, aspectRatio: 1, borderRadius: BorderRadius.pill,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent',
  },
  todayDisk: { borderColor: Colors.primary },
  selectedDisk: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dayNumber: { color: Colors.textPrimary, fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'] },
  selectedNumber: { color: Colors.textInverse, fontWeight: '700' },
  dotSpace: { width: 4, height: 4, borderRadius: 2, marginTop: 1 },
  shiftDot: { backgroundColor: Colors.emerald },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 7, marginLeft: 6, marginTop: 8 },
  legendDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.emerald },
  legendText: { color: Colors.textSecondary, fontSize: 12 },
});
