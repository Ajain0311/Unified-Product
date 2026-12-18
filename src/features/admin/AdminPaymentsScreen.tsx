import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/themeStore';
import { ScreenBackButton } from '../../components/common/ScreenBackButton';
import { AppButton } from '../../components/common/AppButton';
import { EmptyState } from '../../components/common/EmptyState';
import { StatusBadge } from '../../components/common/StatusBadge';
import { apiClient } from '../../services/apiClient';

type Payment = {
  id: number;
  module: string;
  orderId: number;
  amount: number;
  status: string;
  paymentMethod: string;
  transactionId?: string;
  createdAt: string;
};
const rupees = (amount: number) =>
  Number(amount).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export const AdminPaymentsScreen: React.FC<{ navigation: any }> = () => {
  const { theme } = useAppTheme();
  const [rows, setRows] = useState<Payment[]>([]);
  const [module, setModule] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [provider, setProvider] = useState('');
  const sequence = useRef(0);

  const fetchPayments = useCallback(
    async (beforeId?: number) => {
      const id = ++sequence.current;
      setLoading(true);
      setError('');
      try {
        const response = await apiClient.get<any>('/admin/payments', {
          params: {
            module: module === 'ALL' ? undefined : module,
            status: status === 'ALL' ? undefined : status,
            beforeId,
          },
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (id !== sequence.current) return;
        if (!response.success || !Array.isArray(response.data))
          throw new Error(response.message || 'Could not load payment records.');
        const page: Payment[] = response.data;
        setRows((old) => (beforeId ? [...old, ...page.filter((row) => row.id < beforeId)] : page));
        setMore(page.length === 50);
      } catch (err: any) {
        if (id === sequence.current) setError(err?.message || 'Could not load payments.');
      } finally {
        if (id === sequence.current) setLoading(false);
      }
    },
    [module, status],
  );

  const filterKey = JSON.stringify([module, status]);
  const [previousFilters, setPreviousFilters] = useState(filterKey);
  if (previousFilters !== filterKey) {
    setPreviousFilters(filterKey);
    setRows([]);
    setMore(false);
    setLoading(true);
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPayments();
    }, 0);
    return () => {
      clearTimeout(timer);
      sequence.current++;
    };
  }, [fetchPayments]);
  useEffect(() => {
    let active = true;
    apiClient
      .get<any>('/payments/kit')
      .then((r) => {
        if (active) setProvider(r.data?.activeProvider || '');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function filters(
    values: string[],
    selected: string,
    select: (value: string) => void,
    label: string,
  ) {
    return (
      <ScrollView
        horizontal
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 6 }}
        showsHorizontalScrollIndicator={false}
      >
        {values.map((value) => (
          <TouchableOpacity
            key={value}
            accessibilityRole="button"
            accessibilityLabel={label + ': ' + value}
            accessibilityState={{ selected: value === selected }}
            onPress={() => select(value)}
            style={{
              minHeight: 44,
              paddingHorizontal: 14,
              justifyContent: 'center',
              borderRadius: 24,
              borderWidth: 1,
              borderColor: value === selected ? theme.primary : theme.cardBorder,
              backgroundColor: value === selected ? theme.primaryMuted : theme.card,
            }}
          >
            <Text
              style={{
                fontWeight: '600',
                color: value === selected ? theme.primary : theme.textSecondary,
              }}
            >
              {value.replace(/_/g, ' ')}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    );
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8 }}>
        <ScreenBackButton />
        <View style={{ flex: 1 }}>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 24, fontWeight: '800', color: theme.textPrimary }}
          >
            Payments
          </Text>
          <Text style={{ color: theme.textSecondary }}>
            {provider ? 'Gateway: ' + provider : 'Gateway records'} · not settlement confirmations
          </Text>
        </View>
      </View>
      {filters(['ALL', 'FOOD', 'RIDE', 'MARKETPLACE'], module, setModule, 'Module')}
      {filters(
        ['ALL', 'PAID', 'PENDING', 'FAILED', 'REFUNDED'],
        status,
        setStatus,
        'Payment status',
      )}
      {!!error && (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: theme.error }}>
            {error}
          </Text>
          <AppButton text="Retry" variant="outline" onPressed={() => fetchPayments()} />
        </View>
      )}
      <FlatList
        data={rows}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={loading && rows.length > 0}
            onRefresh={() => fetchPayments()}
            tintColor={theme.primary}
          />
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={theme.primary} size="large" />
          ) : !error ? (
            <EmptyState
              icon="card-outline"
              title="No matching payments"
              message="Change the filters or pull down to refresh."
            />
          ) : null
        }
        ListFooterComponent={
          more && rows.length > 0 ? (
            <AppButton
              text="Load more"
              variant="outline"
              isLoading={loading}
              onPressed={() => fetchPayments(rows[rows.length - 1].id)}
            />
          ) : null
        }
        renderItem={({ item }) => (
          <View
            style={{
              borderRadius: 16,
              backgroundColor: theme.card,
              borderWidth: 1,
              borderColor: theme.cardBorder,
              padding: 16,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ color: theme.textPrimary, fontSize: 19, fontWeight: '800', flex: 1 }}>
                {rupees(item.amount)}
              </Text>
              <StatusBadge status={item.status} />
            </View>
            <Text style={{ color: theme.textPrimary, fontWeight: '600' }}>
              {item.module} · Order #{item.orderId || '—'} · {item.paymentMethod}
            </Text>
            <Text style={{ color: theme.textSecondary }}>
              {new Date(item.createdAt).toLocaleString('en-IN')}
            </Text>
            {!!item.transactionId && (
              <Text selectable style={{ color: theme.textSecondary, fontSize: 12 }}>
                Reference: {item.transactionId}
              </Text>
            )}
          </View>
        )}
      />
    </SafeAreaView>
  );
};
