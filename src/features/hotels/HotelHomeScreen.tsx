import React, { useState } from 'react';
import { Text, TextInput, View, TouchableOpacity } from 'react-native';
import { useAuthStore } from '../../store/authStore';
import { useAuthModalStore } from '../../store/authModalStore';
import { hotelService } from '../../services/hotelService';
import { Action, Frame, useFeed, useStayUI } from './StayUI';
export function HotelHomeScreen() {
  const { nav, field, text, card, t, theme } = useStayUI();
  function open(screen: 'HotelMyBookings' | 'HotelOwnerDashboard') {
    if (useAuthStore.getState().isAuthenticated) nav.navigate(screen);
    else
      useAuthModalStore.getState().openAuthModal({
        title: t('Sign in for stays', 'लॉग इन करें'),
        onSuccess: () => nav.navigate(screen),
      });
  }
  const [query, setQuery] = useState('');
  const [partySize, setPartySize] = useState('');
  const [budget, setBudget] = useState('');
  const [sort, setSort] = useState<'NAME' | 'LOW' | 'HIGH'>('NAME');
  const { rows, busy, error, refresh } = useFeed(hotelService.rooms);
  const filtered = rows
    .filter(
      (r) =>
        [r.hotelName, r.city, r.address, r.roomName]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase().trim()) &&
        (!partySize || r.capacity >= Number(partySize)) &&
        (!budget || r.nightlyRate <= Number(budget)),
    )
    .sort((a, b) =>
      sort === 'LOW'
        ? a.nightlyRate - b.nightlyRate
        : sort === 'HIGH'
          ? b.nightlyRate - a.nightlyRate
          : a.city.localeCompare(b.city) || a.hotelName.localeCompare(b.hotelName),
    );
  return (
    <Frame title={t('Find a stay', 'होटल खोजें')} busy={busy} reload={refresh}>
      <Action label={t('My stays', 'मेरी बुकिंग')} onPress={() => open('HotelMyBookings')} />
      <Action
        label={t('Manage property', 'होटल प्रबंधन')}
        onPress={() => open('HotelOwnerDashboard')}
      />
      <TextInput
        style={field}
        placeholderTextColor={theme.textSecondary}
        placeholder={t('Search city or hotel', 'शहर या होटल')}
        value={query}
        onChangeText={setQuery}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={text}>{t('Guests', 'अतिथि')}</Text>
          <TextInput
            style={field}
            accessibilityLabel={t('Guests', 'अतिथि')}
            keyboardType="number-pad"
            value={partySize}
            placeholder="Any"
            placeholderTextColor={theme.textSecondary}
            maxLength={2}
            onChangeText={(v) => setPartySize(v.replace(/[^0-9]/g, ''))}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={text}>{t('Max ₹ / night', 'अधिकतम ₹ / रात')}</Text>
          <TextInput
            style={field}
            accessibilityLabel={t('Maximum nightly price', 'अधिकतम दर')}
            keyboardType="number-pad"
            value={budget}
            placeholder="Any"
            placeholderTextColor={theme.textSecondary}
            maxLength={7}
            onChangeText={(v) => setBudget(v.replace(/[^0-9]/g, ''))}
          />
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['NAME', 'LOW', 'HIGH'] as const).map((option) => (
          <TouchableOpacity
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: sort === option }}
            onPress={() => setSort(option)}
            style={{
              ...card,
              padding: 9,
              borderColor: sort === option ? theme.primary : theme.cardBorder,
            }}
          >
            <Text style={text}>
              {option === 'NAME'
                ? t('City / name', 'शहर / नाम')
                : option === 'LOW'
                  ? t('Lowest price', 'कम दर')
                  : t('Highest price', 'ज़्यादा दर')}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {error || (!filtered.length && !busy) ? (
        <Text style={text}>{error || t('No matching rooms.', 'कोई कमरा नहीं मिला।')}</Text>
      ) : null}
      {filtered.map((r) => (
        <View style={card} key={r.id}>
          <Text style={{ ...text, fontWeight: 'bold' }}>
            {r.hotelName} · {r.city}
          </Text>
          <Text style={text}>
            {r.roomName} · {r.capacity} {t('guests', 'अतिथि')}
          </Text>
          <Text style={text}>{r.address}</Text>
          <Action
            label={'₹' + r.nightlyRate + t(' / night · View', ' / रात · देखें')}
            onPress={() => nav.navigate('HotelDetail', { hotelId: String(r.id) })}
          />
        </View>
      ))}
    </Frame>
  );
}
