import type { ShiftResponse } from '../../api/types';

export function monthWeeks(date: Date): (Date | null)[][] {
  const year = date.getFullYear();
  const month = date.getMonth();
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((offset + lastDay) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - offset + 1;
      return day >= 1 && day <= lastDay ? new Date(year, month, day, 12) : null;
    })
  );
}

export function moveMonth(date: Date, delta: number): Date {
  const month = date.getMonth() + delta;
  const lastDay = new Date(date.getFullYear(), month + 1, 0).getDate();
  return new Date(date.getFullYear(), month, Math.min(date.getDate(), lastDay), 12);
}

export function shiftsForDay(shifts: readonly ShiftResponse[], day: Date): ShiftResponse[] {
  const year = day.getFullYear();
  const month = day.getMonth();
  const date = day.getDate();
  const midnight = new Date(year, month, date).getTime();
  const nextMidnight = new Date(year, month, date + 1).getTime();
  return shifts.filter((shift) => {
    const start = Date.parse(shift.startsAt);
    const end = Date.parse(shift.endsAt);
    return end > start && start < nextMidnight && end > midnight;
  }).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export type ShiftState = 'upcoming' | 'ready' | 'active' | 'overdue' | 'missed' | 'finished' | 'cancelled' | 'unavailable';

export type ShiftAction = 'checkIn' | 'checkOut';

export function getShiftAction(state: ShiftState): { type: ShiftAction; enabled: boolean } | null {
  switch (state) {
    case 'upcoming':
    case 'ready':
      return { type: 'checkIn', enabled: state === 'ready' };
    case 'active':
    case 'overdue':
      return { type: 'checkOut', enabled: state === 'overdue' };
    default:
      return null;
  }
}

export function formatDayMonth(day: Date): string {
  return `${String(day.getDate()).padStart(2, '0')}/${String(day.getMonth() + 1).padStart(2, '0')}`;
}

export function getShiftState(shift: ShiftResponse, nowMs: number): ShiftState {
  if (shift.status === 'CANCELLED') return 'cancelled';
  if (shift.status === 'COMPLETED' || shift.checkedOutAt) return 'finished';
  const start = Date.parse(shift.startsAt);
  const end = Date.parse(shift.endsAt);
  if (!(end > start) || !Number.isFinite(nowMs)) return 'unavailable';
  if (shift.checkedInAt) return nowMs >= end ? 'overdue' : 'active';
  if (nowMs < start) return 'upcoming';
  return nowMs < end ? 'ready' : 'missed';
}
