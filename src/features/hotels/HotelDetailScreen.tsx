import React, { useCallback } from 'react';
import { Text, View } from 'react-native';
import { useRoute, RouteProp } from '@react-navigation/native';
import { RootStackParamList } from '../../navigation/types';
import { hotelService } from '../../services/hotelService';
import { Frame, Action, useFeed, useStayUI } from './StayUI';
export function HotelDetailScreen() {
  const { hotelId } = useRoute<RouteProp<RootStackParamList, 'HotelDetail'>>().params;
  const { nav, t, card, text } = useStayUI();
  const { rows, error, busy, refresh } = useFeed(hotelService.rooms);
  const room = rows.find((x) => String(x.id) === hotelId);
  const calendar = useFeed(
    useCallback(() => {
      const now = Date.now() + 19800000;
      const from = new Date(now).toISOString().slice(0, 10);
      const to = new Date(now + 14 * 86400000).toISOString().slice(0, 10);
      return hotelService.availability(Number(hotelId), from, to);
    }, [hotelId]),
  );
  return (
    <Frame
      title={room?.hotelName || t('Room details', 'कमरा')}
      reload={() => {
        refresh();
        calendar.refresh();
      }}
      busy={busy || calendar.busy}
    >
      {room ? (
        <View style={card}>
          <Text style={text}>
            {room.roomName} · {room.city}
          </Text>
          <Text style={text}>{room.address}</Text>
          <Text style={text}>
            ₹{room.nightlyRate} {t('per night, pay at hotel', 'प्रति रात, होटल पर भुगतान')}
          </Text>
          <Text style={text}>
            {t(
              'Cancel before check-in, up to the arrival date.',
              'आगमन के दिन तक चेक इन से पहले बुकिंग रद्द कर सकते हैं।',
            )}
          </Text>
          <Text style={{ ...text, fontWeight: '700' }}>{t('Next 14 nights', 'अगली 14 रातें')}</Text>
          {calendar.busy ? (
            <Text style={text}>{t('Checking availability…', 'उपलब्धता जाँची जा रही है…')}</Text>
          ) : calendar.error ? (
            <Text style={text}>{calendar.error}</Text>
          ) : (
            calendar.rows.map((day) => (
              <Text key={day.date} style={text}>
                {day.date} · {day.available > 0 ? t('Available', 'उपलब्ध') : t('Sold out', 'पूर्ण')}
              </Text>
            ))
          )}
          <Action
            label={t('Select dates', 'तारीख चुनें')}
            onPress={() => nav.navigate('HotelCheckout', { hotelId, roomId: hotelId })}
          />
        </View>
      ) : !busy ? (
        <Text style={text}>{error || t('Room unavailable', 'कमरा उपलब्ध नहीं है')}</Text>
      ) : null}
    </Frame>
  );
}
