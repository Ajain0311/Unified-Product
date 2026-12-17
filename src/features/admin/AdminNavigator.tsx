import React from 'react';
import { useAppTheme, useReducedMotion } from '../../theme/themeStore';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AdminStackParamList } from './types';
import { AdminDashboardHome } from './AdminDashboardHome';
import { AdminUsersScreen } from './AdminUsersScreen';
import { AdminRestaurantsScreen } from './AdminRestaurantsScreen';
import { AdminDriversScreen } from './AdminDriversScreen';
import { AdminOrdersScreen } from './AdminOrdersScreen';
import { AdminPaymentsScreen } from './AdminPaymentsScreen';
import { AdminSettingsScreen } from './AdminSettingsScreen';
import { AdminCouponsScreen } from './AdminCouponsScreen';
import { AdminHotelCommissionsScreen } from './AdminHotelCommissionsScreen';
import { AdminRideFaresScreen } from './AdminRideFaresScreen';
import { AdminRoleApplicationsScreen } from './AdminRoleApplicationsScreen';
import { AdminListingsScreen } from './AdminListingsScreen';
import { AdminFreeDevManagerScreen } from './AdminFreeDevManagerScreen';
import { AdminPushNotificationsScreen } from './AdminPushNotificationsScreen';

const Stack = createNativeStackNavigator<AdminStackParamList>();

export const AdminNavigator: React.FC = () => {
  const { theme } = useAppTheme();
  const reducedMotion = useReducedMotion();
  return (
    <Stack.Navigator
      initialRouteName="AdminDashboardHome"
      screenOptions={{
        headerShown: false,
        animation: reducedMotion ? 'none' : 'slide_from_right',
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen name="AdminDashboardHome" component={AdminDashboardHome} />
      <Stack.Screen name="AdminPushNotifications" component={AdminPushNotificationsScreen} />
      <Stack.Screen name="AdminUsers" component={AdminUsersScreen} />
      <Stack.Screen name="AdminRestaurants" component={AdminRestaurantsScreen} />
      <Stack.Screen name="AdminDrivers" component={AdminDriversScreen} />
      <Stack.Screen name="AdminOrders" component={AdminOrdersScreen} />
      <Stack.Screen name="AdminPayments" component={AdminPaymentsScreen} />
      <Stack.Screen name="AdminSettings" component={AdminSettingsScreen} />
      <Stack.Screen name="AdminCoupons" component={AdminCouponsScreen} />
      <Stack.Screen name="AdminHotelCommissions" component={AdminHotelCommissionsScreen} />
      <Stack.Screen name="AdminRideFares" component={AdminRideFaresScreen} />
      <Stack.Screen name="AdminRoleApplications" component={AdminRoleApplicationsScreen} />
      <Stack.Screen name="AdminListings" component={AdminListingsScreen} />
      <Stack.Screen name="AdminFreeDevManager" component={AdminFreeDevManagerScreen} />
    </Stack.Navigator>
  );
};
