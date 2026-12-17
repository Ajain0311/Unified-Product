import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { hotelService } from '../../services/hotelService';
import { Action, Frame, useFeed, useStayUI } from './StayUI';
export function HotelHomeScreen() {
  const { nav, field, text, card, t, theme } = useStayUI();
  const [query, setQuery] = useState('');
  const { rows, busy, error, refresh } = useFeed(hotelService.rooms);
  const filtered = rows.filter((r) =>
    [r.hotelName, r.city, r.address, r.roomName]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  return (
    <Frame title={t('Find a stay', 'होटल खोजें')} busy={busy} reload={refresh}>
      <Action
        label={t('My stays', 'मेरी बुकिंग')}
        onPress={() => nav.navigate('HotelMyBookings')}
      />
      <TextInput
        style={field}
        placeholderTextColor={theme.textSecondary}
        placeholder={t('Search city or hotel', 'शहर या होटल')}
        value={query}
        onChangeText={setQuery}
      />
      {error || (!filtered.length && !busy) ? (
        <Text style={text}>
          {error || t('No matching rooms.', 'कोई कमरा नहीं मिला।')}
        </Text>
      ) : null}
      {filtered.map((r) => (
        <View style={card} key={r.id}>
          <Text style={{ ...text, fontWeight: 'bold' }}>
            {r.hotelName} · {r.city}
          </Text>
          <Text style={text}>
            {r.roomName} · {r.capacity} {t('guests', 'अतिथि')}
          </Text>
          <Action
            label={'₹' + r.nightlyRate + t(' / night · View', ' / रात · देखें')}
            onPress={() =>
              nav.navigate('HotelDetail', { hotelId: String(r.id) })
            }
          />
        </View>
      ))}
      <Action
        label={t('Manage guest arrivals', 'अतिथि सूची')}
        onPress={() => nav.navigate('HotelOwnerDashboard')}
      />
    </Frame>
  );
}
