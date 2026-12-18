import React, { useCallback, useRef, useState } from 'react';
import { View, Text, Button, Alert } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';
import { useAuthStore } from '../../store/authStore';
import { useAppTheme } from '../../theme/themeStore';

import type { MarketplaceOffer as Offer } from '../../models/marketplace';
export function OfferHistory({
  sellerOnly = false,
  onSold,
}: {
  sellerOnly?: boolean;
  onSold?: () => void;
}) {
  const { theme } = useAppTheme();
  const nav = useNavigation<any>();
  const userId = useAuthStore((s) => s.user?.id);
  const token = useAuthStore((s) => s.token);
  const [previousToken, setPreviousToken] = useState(token);
  const [rows, setRows] = useState<Offer[]>([]);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (previousToken !== token) {
    setPreviousToken(token);
    setRows([]);
    setError(false);
  }
  const saving = useRef(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    if (!userId || !token || token !== useAuthStore.getState().token) return;
    const n = ++version.current;
    try {
      const result = await apiClient.get<{ success: boolean; data: Offer[] }>(
        ApiEndpoints.marketplace.myOffers,
        {
          headers: { 'Cache-Control': 'no-cache' },
        },
      );
      if (!result.success || !Array.isArray(result.data)) throw new Error('Unable to load offers');
      if (n === version.current && token === useAuthStore.getState().token) {
        setRows(result.data ?? []);
        setError(false);
      }
    } catch {
      if (n === version.current && token === useAuthStore.getState().token) setError(true);
    }
  }, [userId, token]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(refresh, 20000);
      return () => {
        version.current++;
        clearInterval(timer);
      };
    }, [refresh]),
  );
  async function update(o: Offer, status: string) {
    if (saving.current || token !== useAuthStore.getState().token) return;
    saving.current = true;
    setBusy(true);
    try {
      if (status === 'SOLD') {
        await apiClient.post(ApiEndpoints.marketplace.manageListings, {
          action: 'STATUS',
          id: o.listingId,
          offerId: o.id,
          status,
        });
        if (token === useAuthStore.getState().token) onSold?.();
      } else await apiClient.put(ApiEndpoints.marketplace.updateOfferStatus(o.id), { status });
    } catch (e: any) {
      Alert.alert('Could not update offer', e.message);
    } finally {
      await refresh();
      saving.current = false;
      setBusy(false);
    }
  }
  if (!userId) return null;
  return (
    <View style={{ gap: 10, marginBottom: 14 }}>
      {error && <Button title="Retry loading offers" onPress={refresh} />}
      {rows
        .filter((o) => !sellerOnly || o.sellerId === userId)
        .map((o) => {
          const seller = o.sellerId === userId;
          const pending = o.status === 'PENDING';
          const reserved = o.status === 'ACCEPTED';
          return (
            <View
              key={o.id}
              style={{ padding: 14, borderRadius: 14, backgroundColor: theme.surface, gap: 6 }}
            >
              <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
                {o.listingTitle} · ₹{o.offeredPrice}
              </Text>
              <Text style={{ color: theme.textSecondary }}>
                {seller ? 'Buyer: ' + o.buyerName : 'Seller: ' + o.sellerName} ·{' '}
                {reserved ? 'Reserved for local pickup' : o.status}
              </Text>
              {(pending || reserved) && (
                <Button
                  title="View listing"
                  onPress={() => nav.navigate('ListingDetail', { listingId: String(o.listingId) })}
                />
              )}
              {seller && pending && (
                <>
                  <Button
                    disabled={busy}
                    title="Accept offer"
                    onPress={() =>
                      Alert.alert('Reserve this item?', 'Other pending offers will be declined.', [
                        { text: 'Back' },
                        { text: 'Reserve', onPress: () => update(o, 'ACCEPTED') },
                      ])
                    }
                  />
                  <Button disabled={busy} title="Decline" onPress={() => update(o, 'REJECTED')} />
                </>
              )}
              {reserved && seller && (
                <Button
                  disabled={busy}
                  title="Confirm sale"
                  onPress={() =>
                    Alert.alert(
                      'Confirm handover',
                      'Only confirm after handing over the item and receiving ₹' +
                        o.offeredPrice +
                        ' from ' +
                        o.buyerName +
                        '.',
                      [{ text: 'Back' }, { text: 'Mark sold', onPress: () => update(o, 'SOLD') }],
                    )
                  }
                />
              )}
              {(reserved || (!seller && pending)) && (
                <Button
                  disabled={busy}
                  title={reserved ? 'Cancel reservation' : 'Withdraw offer'}
                  onPress={() => update(o, 'CANCELLED')}
                />
              )}
            </View>
          );
        })}
    </View>
  );
}
