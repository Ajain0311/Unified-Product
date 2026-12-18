import React, { useState, useCallback } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { useAppTheme, contrastText } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { hotelService, Stay, StayAction } from '../../services/hotelService';
import { useAuthStore } from '../../store/authStore';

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
  const token = useAuthStore((s) => s.token);
  const [previousToken, setPreviousToken] = useState(token);
  if (previousToken !== token) {
    setPreviousToken(token);
    setRows([]);
    setError('');
    setBusy(true);
  }
  useFocusEffect(
    useCallback(() => {
      let current = true;
      setBusy(true);
      setError('');
      fetcher()
        .then((items) => {
          if (current && token === useAuthStore.getState().token) setRows(items);
        })
        .catch((e) => {
          if (current && token === useAuthStore.getState().token) {
            setError(e.message || 'Please retry');
            setRows([]);
          }
        })
        .finally(() => {
          if (current && token === useAuthStore.getState().token) setBusy(false);
        });
      return () => {
        current = false;
      };
      // The revision is an explicit pull-to-refresh trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fetcher, revision, token]),
  );
  return { rows, error, busy, refresh };
}
export function Bookings({ owner = false, onBack }: { owner?: boolean; onBack?: () => void }) {
  const { text, card, t, field, theme } = useStayUI();
  const { rows, error, busy, refresh } = useFeed(
    useCallback(() => hotelService.bookings(owner), [owner]),
  );
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'ALL' | Stay['status']>('ALL');
  const token = useAuthStore((s) => s.token);
  const pendingAction = React.useRef(false);
  const filtered = rows.filter(
    (b) =>
      (filter === 'ALL' || b.status === filter) &&
      [b.id, b.hotelName, b.guestName, b.city, b.roomName]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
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
    if (pendingAction.current) return;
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
            if (pendingAction.current || token !== useAuthStore.getState().token) return;
            pendingAction.current = true;
            setSaving(true);
            try {
              await hotelService.update(stay.id, action);
              if (token === useAuthStore.getState().token) refresh();
            } catch (e: any) {
              Alert.alert(t('Unable to update', 'अपडेट नहीं हुआ'), e.message);
            } finally {
              pendingAction.current = false;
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
      {owner && !error && !busy && (
        <View style={card}>
          <Text style={{ ...text, fontWeight: '700' }}>
            {t("Today's arrivals", 'आज का आगमन')}:{' '}
            {rows.filter((b) => b.status === 'CONFIRMED' && b.arrival === today).length}
          </Text>
          <Text style={text}>
            {t('Currently checked in', 'चेक इन')}:{' '}
            {rows.filter((b) => b.status === 'CHECKED_IN').length}
          </Text>
          <Text style={text}>
            {t('Completed stay value (pay at hotel)', 'पूर्ण बुकिंग मूल्य')}: ₹
            {rows
              .filter((b) => b.status === 'COMPLETED')
              .reduce((sum, b) => sum + Number(b.total), 0)
              .toFixed(2)}
          </Text>
        </View>
      )}
      <TextInput
        style={field}
        accessibilityLabel={t('Search bookings', 'बुकिंग खोजें')}
        placeholder={t('Search bookings', 'बुकिंग खोजें')}
        placeholderTextColor={theme.textSecondary}
        value={query}
        onChangeText={setQuery}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['ALL', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED'] as const).map((status) => (
          <TouchableOpacity
            key={status}
            accessibilityRole="button"
            accessibilityState={{ selected: status === filter }}
            onPress={() => setFilter(status)}
            style={{
              ...card,
              padding: 8,
              borderColor: status === filter ? theme.primary : theme.cardBorder,
            }}
          >
            <Text style={text}>{status.replace('_', ' ')}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {!busy && !error && rows.length > 0 && !filtered.length ? (
        <Text style={text}>{t('No matching bookings.', 'कोई बुकिंग नहीं मिली।')}</Text>
      ) : null}
      {filtered.map((b) => (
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
