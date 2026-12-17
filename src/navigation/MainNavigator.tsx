import React, { useEffect, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import {
  createBottomTabNavigator,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MainTabParamList } from '../types/navigation';
import { MapScreen } from '../screens/main/MapScreen';
import { MissionScreen } from '../screens/main/MissionScreen';
import { AlertScreen } from '../screens/main/AlertScreen';
import { IncidentScreen } from '../screens/main/IncidentScreen';
import { ShiftScreen } from '../screens/main/ShiftScreen';
import { DeliveryNotificationMonitor } from '../components/delivery/DeliveryNotificationMonitor';
import { StaffWebSignals } from '../components/common/StaffWebSignals';
import { useAuthStore } from '../store/useAuthStore';
import { useStaffProfileStore } from '../store/useStaffProfileStore';
import { useSosDutyStore } from '../store/useSosDutyStore';
import { useNotificationBellStore } from '../store/useNotificationBellStore';
import { evaluateStaffSosDutyAccess } from '../screens/main/staffSosDuty';
import { Colors, BorderRadius } from '../constants/theme';
import {
  Map as MapIcon,
  ClipboardList,
  Bell,
  CalendarClock,
  AlertOctagon,
} from 'lucide-react-native';

const Tab = createBottomTabNavigator<MainTabParamList>();

const tabIcons = {
  Home: MapIcon,
  Explore: ClipboardList,
  Favorites: Bell,
  Shifts: CalendarClock,
  Errors: AlertOctagon,
};

function StaffTabBar({ state, descriptors, navigation, duty }: BottomTabBarProps & { duty: boolean }) {
  const insets = useSafeAreaInsets();
  const unseenBellCount = useNotificationBellStore((s) => s.unseenBellCount);

  return (
    <>
    <StaffWebSignals duty={duty} inbox={state.routes[state.index].name === 'Favorites'}
      openInbox={() => navigation.navigate('Favorites')} />
    <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 7) }]}>
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const selected = state.index === index;
        const label = typeof options.tabBarLabel === 'string'
          ? options.tabBarLabel
          : options.title ?? route.name;
        const Icon = tabIcons[route.name as keyof MainTabParamList];
        const showBadge = route.name === 'Favorites' && !selected && unseenBellCount > 0;

        const onPress = () => {
          if (route.name === 'Favorites') {
            useNotificationBellStore.getState().markBellOpened();
          }
          const event = navigation.emit({
            type: 'tabPress', target: route.key, canPreventDefault: true,
          });
          if (!selected && !event.defaultPrevented) {
            navigation.navigate(route.name, route.params);
          }
        };

        return (
          <TouchableOpacity
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            accessibilityHint={showBadge ? `${unseenBellCount} thông báo mới` : undefined}
            testID={options.tabBarButtonTestID}
            onPress={onPress}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            activeOpacity={0.75}
            style={[styles.tab, selected && styles.selectedTab]}
          >
            <View>
              <Icon
                size={19}
                strokeWidth={selected ? 2.3 : 1.8}
                color={selected ? Colors.primary : Colors.textSecondary}
              />
              {showBadge && (
                <View style={styles.bellRedBadge}>
                  <Text style={styles.badgeText}>{unseenBellCount > 99 ? '99+' : unseenBellCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, selected && styles.selectedLabel]}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
    </>
  );
}

export function MainNavigator() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const staffMe = useStaffProfileStore((s) => s.staffMe);
  const shifts = useStaffProfileStore((s) => s.shifts);
  const rooms = useSosDutyStore((s) => s.rooms);

  useEffect(() => {
    if (!token) return;
    void useStaffProfileStore.getState().ensureLoaded(false);
    void useSosDutyStore.getState().ensureRoomsLoaded(false);
  }, [token, user?.accountId]);

  const sosDuty = useMemo(
    () => evaluateStaffSosDutyAccess({
      user,
      staffMe: staffMe?.account.accountId === user?.accountId ? staffMe : null,
      shifts: staffMe && staffMe.account.accountId === user?.accountId ? shifts : [],
      rooms,
    }),
    [user, staffMe, shifts, rooms]
  );

  return (
    <>
      <DeliveryNotificationMonitor />
      <Tab.Navigator
        key={user?.accountId}
        detachInactiveScreens={false}
        tabBar={(props) => <StaffTabBar {...props} duty={sosDuty.isSosDuty} />}
        screenOptions={{
          headerShown: false,
        }}
      >
        <Tab.Screen
          name="Home"
          component={MapScreen}
          options={{
            tabBarLabel: 'Bản đồ',
          }}
        />
        <Tab.Screen
          name="Explore"
          component={MissionScreen}
          options={{
            tabBarLabel: 'Nhiệm vụ',
          }}
        />
        <Tab.Screen
          name="Favorites"
          component={AlertScreen}
          options={{
            tabBarLabel: sosDuty.isSosDuty ? 'Cảnh báo' : 'Thông báo',
            // Luôn mount AlertScreen ngay khi vào MainTabs (tab Bản đồ) để watchdog SOS chạy tức thì khi là Staff SOS
            lazy: false,
          }}
        />
        <Tab.Screen
          name="Shifts"
          component={ShiftScreen}
          options={{
            tabBarLabel: 'Ca trực',
          }}
        />
        {sosDuty.isSosDuty && (
          <Tab.Screen
            name="Errors"
            component={IncidentScreen}
            options={{
              tabBarLabel: 'Sự cố',
            }}
          />
        )}
      </Tab.Navigator>
    </>
  );
}

const styles = StyleSheet.create({
  dock: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderColor: Colors.border,
    paddingTop: 5,
    paddingHorizontal: 8,
    gap: 2,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 51,
    paddingHorizontal: 1,
    paddingVertical: 5,
    gap: 4,
    borderRadius: BorderRadius.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedTab: { backgroundColor: Colors.primaryLight },
  label: { textAlign: 'center', fontSize: 11, lineHeight: 15, color: Colors.textSecondary },
  selectedLabel: { color: Colors.primaryDark, fontWeight: '700' },
  bellRedBadge: {
    position: 'absolute',
    top: -5,
    left: 13,
    borderRadius: 9,
    minWidth: 15,
    minHeight: 15,
    paddingHorizontal: 3,
    borderWidth: 1,
    borderColor: Colors.surface,
    backgroundColor: Colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badgeText: { color: Colors.textInverse, fontSize: 9, fontWeight: '700', lineHeight: 12 },
});
