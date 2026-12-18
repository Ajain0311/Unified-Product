import React, { useCallback, useRef, useState } from 'react';
import { Text, TextInput, View, Alert } from 'react-native';
import { useRoute, RouteProp } from '@react-navigation/native';
import { RootStackParamList } from '../../navigation/types';
import { hotelService } from '../../services/hotelService';
import { createIdempotencyKey } from '../../services/apiClient';
import { useAuthStore } from '../../store/authStore';
import { useAuthModalStore } from '../../store/authModalStore';
import { Frame, Action, useFeed, useStayUI } from './StayUI';

const day = 86400000;
const indiaDate = (offset: number) =>
  new Date(Date.now() + 19800000 + day * offset).toISOString().slice(0, 10);
const validDate = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export function HotelCheckoutScreen() {
  const { roomId } = useRoute<RouteProp<RootStackParamList, 'HotelCheckout'>>().params;
  const { nav, t, field, card, text } = useStayUI();
  const { rows, error, busy, refresh } = useFeed(hotelService.rooms);
  const room = rows.find((r) => String(r.id) === roomId);
  const [form, set] = useState({
    arrival: indiaDate(0),
    departure: indiaDate(1),
    guestName: '',
    guests: '1',
  });
  const [saving, save] = useState(false);
  const request = useRef({ fingerprint: '', key: '' });
  const nights = (Date.parse(form.departure) - Date.parse(form.arrival)) / day;
  const valid =
    room &&
    validDate(form.arrival) &&
    validDate(form.departure) &&
    form.arrival >= indiaDate(0) &&
    nights > 0 &&
    nights <= 30 &&
    /^[1-9]\d?$/.test(form.guests) &&
    Number(form.guests) <= room.capacity;
  const availability = useFeed(
    useCallback(() => {
      if (!valid || !room) return Promise.resolve([]);
      return hotelService.availability(room.id, form.arrival, form.departure);
    }, [valid, room, form.arrival, form.departure]),
  );
  const available =
    valid &&
    !availability.error &&
    !availability.busy &&
    availability.rows.length === nights &&
    availability.rows[0]?.date === form.arrival &&
    availability.rows.every((d) => d.available > 0);
  const submitting = useRef(false);
  async function submit() {
    if (!available || submitting.current || !room || saving || !form.guestName.trim()) return;
    if (!useAuthStore.getState().isAuthenticated) {
      useAuthModalStore.getState().openAuthModal({
        title: t('Sign in to reserve', 'लॉग इन करें'),
        subtitle: room.hotelName,
        onSuccess: () => {},
      });
      return;
    }
    const payload = {
      ...form,
      guestName: form.guestName.trim(),
      roomId: room.id,
      expectedTotal: Number((room.nightlyRate * nights).toFixed(2)),
      guests: Number(form.guests),
    };
    const fingerprint = JSON.stringify(payload);
    if (request.current.fingerprint !== fingerprint)
      request.current = { fingerprint, key: createIdempotencyKey() };
    submitting.current = true;
    save(true);
    try {
      await hotelService.reserve({
        ...payload,
        requestId: request.current.key,
      });
      nav.replace('HotelMyBookings');
    } catch (e: any) {
      Alert.alert(
        t('Check your bookings before retrying', 'दोबारा प्रयास से पहले बुकिंग देखें'),
        e.message,
      );
    } finally {
      submitting.current = false;
      save(false);
    }
  }
  const labels = {
    arrival: t('Arrival · YYYY-MM-DD', 'आगमन · YYYY-MM-DD'),
    departure: t('Departure · YYYY-MM-DD', 'प्रस्थान · YYYY-MM-DD'),
    guests: t('Guests', 'अतिथि') + ' (1–' + room?.capacity + ')',
    guestName: t('Guest name', 'अतिथि का नाम'),
  };
  return (
    <Frame
      title={room?.hotelName || t('Reserve', 'बुकिंग')}
      reload={() => {
        refresh();
        availability.refresh();
      }}
      busy={busy}
    >
      {room ? (
        <View style={card}>
          <Text style={text}>{room.roomName}</Text>
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
            <View key={k}>
              <Text style={text}>{labels[k]}</Text>
              <TextInput
                accessibilityLabel={labels[k]}
                style={field}
                value={form[k]}
                editable={!saving}
                maxLength={k === 'guestName' ? 100 : 10}
                keyboardType={k === 'guests' ? 'number-pad' : 'default'}
                onChangeText={(v) => set((old) => ({ ...old, [k]: v }))}
              />
            </View>
          ))}
          <Text style={text}>
            {valid
              ? nights +
                t(' nights · Pay at hotel ', ' रात · होटल पर भुगतान ') +
                '₹' +
                (room.nightlyRate * nights).toFixed(2)
              : t(
                  'Check dates (1–30 nights) and guest count.',
                  'तारीख (1–30 रात) और अतिथि संख्या जाँचें।',
                )}
          </Text>
          {valid ? (
            <Text style={text}>
              {availability.busy
                ? t('Checking dates…', 'उपलब्धता जाँच रहे हैं…')
                : availability.error ||
                  (available
                    ? t('Available for all nights', 'सभी रातों के लिए उपलब्ध')
                    : t('Sold out for these dates', 'इन तारीखों पर उपलब्ध नहीं'))}
            </Text>
          ) : null}
          {availability.error ? (
            <Action label={t('Retry', 'पुनः प्रयास')} onPress={availability.refresh} />
          ) : null}
          <Action
            label={saving ? '…' : t('Confirm one room', 'एक कमरा बुक करें')}
            disabled={saving || !available || !form.guestName.trim()}
            onPress={submit}
          />
        </View>
      ) : !busy ? (
        <Text style={text}>{error || t('Room unavailable', 'कमरा उपलब्ध नहीं है')}</Text>
      ) : null}
    </Frame>
  );
}
