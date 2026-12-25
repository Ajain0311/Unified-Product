import React, { useCallback, useRef, useState } from 'react';
import { View, Text, Button, Alert, Linking } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { driverService } from '../../services/driverService';
import { signalRService } from '../../services/signalr';
import { useAppTheme } from '../../theme/themeStore';
type Delivery = {
  id: number;
  status: string;
  restaurantName: string;
  restaurantAddress?: string;
  orderNumber: string;
  deliveryAddress?: string;
  paymentMethod: string;
  paymentStatus: string;
  grandTotal: number;
  customerPhone?: string;
  restaurantPhone?: string;
};
export function DeliveryQueue({
  online,
  onAssignment,
}: {
  online: boolean;
  onAssignment: (assigned: boolean) => void;
}) {
  const { theme } = useAppTheme();
  const [jobs, setJobs] = useState<Delivery[]>([]);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++version.current;
    try {
      const current = await driverService.getActiveFoodOrder();
      const orders = current
        ? [current]
        : online
          ? await driverService.getAvailableFoodOrders()
          : [];
      if (n !== version.current) return;
      setJobs(orders);
      setActive(!!current);
      onAssignment(!!current);
      setError(false);
    } catch {
      if (n === version.current) setError(true);
    }
  }, [online, onAssignment]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(refresh, 12000);
      const stopAvailable = signalRService.onFoodDeliveryAvailable(() => void refresh());
      const stopAccepted = signalRService.onFoodDeliveryAccepted(() => void refresh());
      return () => {
        version.current++;
        clearInterval(timer);
        stopAvailable();
        stopAccepted();
      };
    }, [refresh]),
  );
  async function perform(action: () => Promise<unknown>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await action();
    } catch (e: any) {
      Alert.alert('Delivery update failed', e.message);
    } finally {
      await refresh();
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {error && <Button title="Retry loading deliveries" onPress={refresh} />}
      {jobs.map((o) => {
        const picked = o.status === 'PICKED_UP';
        const phone = picked ? o.customerPhone : o.restaurantPhone;
        const cod = o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID';
        return (
          <View
            key={o.id}
            style={{ padding: 16, borderRadius: 14, backgroundColor: theme.surface, gap: 8 }}
          >
            <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
              Food #{o.orderNumber} · {o.restaurantName}
            </Text>
            <Text style={{ color: theme.textPrimary }}>
              {picked
                ? 'Deliver to ' + o.deliveryAddress
                : 'Pickup: ' + (o.restaurantAddress || o.restaurantName)}
            </Text>
            {active && phone && (
              <Button
                title={picked ? 'Call customer' : 'Call restaurant'}
                onPress={() =>
                  Linking.openURL('tel:' + phone).catch(() =>
                    Alert.alert('Call unavailable', phone),
                  )
                }
              />
            )}
            {!active && online && (
              <Button
                disabled={busy || error}
                title="Accept delivery"
                onPress={() => perform(() => driverService.acceptFoodOrder(o.id))}
              />
            )}
            {active && !picked && (
              <Button
                disabled={busy || error}
                title="Confirm pickup"
                onPress={() => perform(() => driverService.pickupFoodOrder(o.id))}
              />
            )}
            {active && picked && (
              <Button
                disabled={busy || error}
                title={cod ? 'Collect ₹' + o.grandTotal + ' and deliver' : 'Confirm delivery'}
                onPress={() =>
                  Alert.alert(
                    'Complete delivery?',
                    cod
                      ? 'Confirm you received ₹' + o.grandTotal + ' and handed over the order.'
                      : 'Confirm the customer received the order.',
                    [
                      { text: 'Back' },
                      {
                        text: 'Delivered',
                        onPress: () => perform(() => driverService.deliverFoodOrder(o.id)),
                      },
                    ],
                  )
                }
              />
            )}
          </View>
        );
      })}
    </View>
  );
}
