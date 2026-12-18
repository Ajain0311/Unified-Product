import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/themeStore';
import { ScreenBackButton } from '../../components/common/ScreenBackButton';
import { StatusBadge } from '../../components/common/StatusBadge';
import { AppButton } from '../../components/common/AppButton';
import { apiClient } from '../../services/apiClient';

type Ping = { status: string; database: string; timestamp: string; memoryUsageMb: number };
type Runtime = { upTime: string; threads: number; workingSetMb: number; environment: string };

export const AdminFreeDevManagerScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const [ping, setPing] = useState<Ping | null>(null);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const fetchMetrics = useCallback(async () => {
    setBusy(true);
    setError('');
    const [health, metrics] = await Promise.allSettled([
      apiClient.get<Ping>('/monitoring/ping', {
        timeout: 10000,
        headers: { 'Cache-Control': 'no-cache' },
      }),
      apiClient.get<Runtime>('/monitoring/metrics', {
        timeout: 10000,
        headers: { 'Cache-Control': 'no-cache' },
      }),
    ]);
    setPing(health.status === 'fulfilled' ? health.value : null);
    setRuntime(metrics.status === 'fulfilled' ? metrics.value : null);
    if (health.status === 'rejected' || metrics.status === 'rejected')
      setError('Some diagnostics are unavailable. Check connection and retry.');
    setBusy(false);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchMetrics();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchMetrics]);
  const metric = (label: string, value: unknown) => (
    <View
      style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: theme.cardBorder }}
      key={label}
    >
      <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: theme.textPrimary, fontWeight: '700', fontSize: 17, marginTop: 4 }}>
        {value == null ? 'Unavailable' : String(value)}
      </Text>
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8 }}>
        <ScreenBackButton />
        <Text
          accessibilityRole="header"
          style={{ color: theme.textPrimary, fontSize: 24, fontWeight: '800' }}
        >
          Server health
        </Text>
      </View>
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16 }}
        refreshControl={
          <RefreshControl refreshing={busy} onRefresh={fetchMetrics} tintColor={theme.primary} />
        }
      >
        {busy && !ping && <ActivityIndicator color={theme.primary} />}
        <View
          style={{
            backgroundColor: theme.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: theme.cardBorder,
            padding: 14,
            gap: 10,
          }}
        >
          <Text style={{ color: theme.textPrimary, fontSize: 19, fontWeight: '700' }}>
            API & database
          </Text>
          <StatusBadge
            status={ping?.status === 'online' ? 'ACTIVE' : ping ? 'DEGRADED' : 'UNAVAILABLE'}
          />
          {metric('Database', ping?.database)}
          {metric('Last server response', ping ? new Date(ping.timestamp).toLocaleString() : null)}
          {metric('Managed memory', ping ? ping.memoryUsageMb + ' MB' : null)}
        </View>
        <View
          style={{
            backgroundColor: theme.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: theme.cardBorder,
          }}
        >
          {metric('Environment', runtime?.environment)}
          {metric('Process uptime', runtime?.upTime)}
          {metric('Memory working set', runtime ? runtime.workingSetMb + ' MB' : null)}
          {metric('Process threads', runtime?.threads)}
        </View>
        {!!error && (
          <Text accessibilityLiveRegion="polite" style={{ color: theme.error }}>
            {error}
          </Text>
        )}
        <AppButton
          text="Refresh diagnostics"
          variant="outline"
          onPressed={fetchMetrics}
          isLoading={busy}
        />
        <Text style={{ color: theme.textSecondary }}>
          These metrics report the connected API process, not the status of unrelated cloud services
          or VPS backups.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
};
