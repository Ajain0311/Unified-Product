import React, { useState, useCallback } from 'react';
import { Alert, RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { useAppTheme, contrastText } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { hotelService, Stay, StayAction } from '../../services/hotelService';

export function useStayUI() {
  const { theme } = useAppTheme();
  const hi = useLanguageStore((s) => s.language) === 'hi';
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const text = { color: theme.textPrimary, fontSize: 16, lineHeight: 23 };
  const card = {
    borderColor: theme.cardBorder,
    borderWidth: 1,
    backgroundColor: theme.card,
    padding: 18,
    borderRadius: 18,
    gap: 10,
  };
  const field = { ...text, ...card, padding: 12, borderRadius: 12 };
  return {
    theme,
    nav,
    text,
    card,
    field,
    t: (en: string, hindi: string) => (hi ? hindi : en),
  };
}
export function Action({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useStayUI();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        backgroundColor: theme.primary,
        minHeight: 48,
        justifyContent: 'center',
        padding: 14,
        borderRadius: 12,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: contrastText(theme.primary), textAlign: 'center', fontWeight: '700' }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}
export function Frame({
  title,
  children,
  reload,
  busy = false,
  onBack,
}: {
  title: string;
  children: React.ReactNode;
  reload?: () => void;
  busy?: boolean;
  onBack?: () => void;
}) {
  const { theme, nav, t } = useStayUI();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={
          reload ? <RefreshControl refreshing={busy} onRefresh={reload} /> : undefined
        }
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t('Back', 'वापस')}
          onPress={onBack ?? (() => nav.goBack())}
        >
          <Text style={{ color: theme.primary, fontSize: 17, paddingVertical: 8 }}>
            ‹ {t('Back', 'वापस')}
          </Text>
        </TouchableOpacity>
        <Text style={{ color: theme.textPrimary, fontWeight: '800', fontSize: 26 }}>{title}</Text>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
export function useFeed<T>(fetcher: () => Promise<T[]>) {
  const [rows, setRows] = useState<T[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true);
  const [revision, refresh] = React.useReducer((x) => x + 1, 0);
  useFocusEffect(
    useCallback(() => {
      let current = true;
      setBusy(true);
      setError('');
      fetcher()
        .then((items) => {
          if (current) setRows(items);
        })
        .catch((e) => {
          if (current) {
            setError(e.message || 'Please retry');
            setRows([]);
          }
        })
        .finally(() => {
          if (current) setBusy(false);
        });
      return () => {
        current = false;
      };
    }, [fetcher, revision]),
  );
  return { rows, error, busy, refresh };
}
export function Bookings({ owner = false, onBack }: { owner?: boolean; onBack?: () => void }) {
  const { text, card, t } = useStayUI();
  const { rows, error, busy, refresh } = useFeed(
    useCallback(() => hotelService.bookings(owner), [owner]),
  );
  const [saving, setSaving] = useState(false);
  const [today, setToday] = useState(() =>
    new Date(Date.now() + 19800000).toISOString().slice(0, 10),
  );
  useFocusEffect(
    useCallback(() => {
      const sync = () => setToday(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
      sync();
      const timer = setInterval(sync, 60000);
      return () => clearInterval(timer);
    }, []),
  );
  function update(stay: Stay, action: StayAction) {
    Alert.alert(
      t('Confirm change', 'पुष्टि करें'),
      stay.hotelName +
        ' · #' +
        stay.id +
        ' · ' +
        (action === 'complete'
          ? t('Check out after collecting ₹', 'भुगतान लेकर चेक आउट करें ₹') + stay.total
          : action.includes('cancel')
            ? t(
                'Cancel this reservation? No payment was taken in the app.',
                'बुकिंग रद्द करें? ऐप ने भुगतान नहीं लिया है।',
              )
            : t('Check in guest', 'चेक इन')),
      [
        { text: t('Back', 'वापस'), style: 'cancel' },
        {
          text: t('Confirm', 'पुष्टि करें'),
          onPress: async () => {
            setSaving(true);
            try {
              await hotelService.update(stay.id, action);
              refresh();
            } catch (e: any) {
              Alert.alert(t('Unable to update', 'अपडेट नहीं हुआ'), e.message);
            } finally {
              setSaving(false);
            }
          },
        },
      ],
    );
  }
  return (
    <Frame
      title={owner ? t('Guest arrivals', 'अतिथि सूची') : t('My stays', 'मेरी बुकिंग')}
      reload={refresh}
      busy={busy}
      onBack={onBack}
    >
      {error ? <Text style={text}>{error}</Text> : null}
      {!busy && !error && !rows.length ? (
        <Text style={text}>{t('No reservations yet.', 'अभी कोई बुकिंग नहीं है।')}</Text>
      ) : null}
      {rows.map((b) => (
        <View key={b.id} style={card}>
          <Text style={{ ...text, fontWeight: 'bold' }}>
            #{b.id} · {b.hotelName}
          </Text>
          <Text style={text}>
            {b.roomName} · {b.city} · {b.address}
          </Text>
          <Text style={text}>
            {b.guestName} · {b.guests} {t('guests', 'अतिथि')}
          </Text>
          <Text style={text}>
            {b.arrival} → {b.departure}
          </Text>
          <Text style={text}>
            ₹{b.total} · {b.status.replace('_', ' ')} · {t('Pay at hotel', 'होटल पर भुगतान')}
          </Text>
          {b.status === 'CONFIRMED' &&
          (owner ? b.arrival <= today && today < b.departure : today <= b.arrival) ? (
            <Action
              disabled={saving}
              label={owner ? t('Check in', 'चेक इन') : t('Cancel reservation', 'बुकिंग रद्द करें')}
              onPress={() => update(b, owner ? 'check-in' : 'cancel')}
            />
          ) : null}
          {owner && b.status === 'CONFIRMED' ? (
            <Action
              disabled={saving}
              label={t('Cancel guest booking', 'बुकिंग रद्द करें')}
              onPress={() => update(b, 'owner-cancel')}
            />
          ) : null}
          {owner && b.status === 'CHECKED_IN' ? (
            <Action
              disabled={saving}
              label={t('Complete stay', 'चेक आउट')}
              onPress={() => update(b, 'complete')}
            />
          ) : null}
        </View>
      ))}
    </Frame>
  );
}
