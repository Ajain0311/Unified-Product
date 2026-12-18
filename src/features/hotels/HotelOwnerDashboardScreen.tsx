import React, { useState } from 'react';
import { Alert, Text, TextInput, View, Switch } from 'react-native';
import { Action, Bookings, Frame, useFeed, useStayUI } from './StayUI';
import { hotelService, OwnerRoom } from '../../services/hotelService';

export function HotelOwnerDashboardScreen() {
  const { t, text, card, field } = useStayUI();
  const { rows, busy, error, refresh } = useFeed(hotelService.ownerRooms);
  const [guests, setGuests] = useState(false);
  const [edit, setEdit] = useState<OwnerRoom | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ capacity: '', inventory: '', nightlyRate: '', active: true });
  const select = (r: OwnerRoom) => {
    setEdit(r);
    setForm({
      capacity: String(r.capacity),
      inventory: String(r.inventory),
      nightlyRate: String(r.nightlyRate),
      active: r.active,
    });
  };
  const submit = async () => {
    if (!edit || saving) return;
    const capacity = Number(form.capacity),
      inventory = Number(form.inventory),
      nightlyRate = Number(form.nightlyRate);
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 20 ||
      !Number.isInteger(inventory) ||
      inventory < 1 ||
      inventory > 500 ||
      !Number.isFinite(nightlyRate) ||
      nightlyRate < 1 ||
      nightlyRate > 1000000
    ) {
      Alert.alert(t('Check capacity, inventory and rate', 'क्षमता, उपलब्धता और दर जाँचें'));
      return;
    }
    setSaving(true);
    try {
      await hotelService.updateRoom(edit.id, {
        capacity,
        inventory,
        nightlyRate,
        active: form.active,
      });
      setEdit(null);
      refresh();
    } catch (e: any) {
      Alert.alert(t('Unable to update', 'अपडेट नहीं हुआ'), e.message);
    } finally {
      setSaving(false);
    }
  };
  if (guests) return <Bookings owner onBack={() => setGuests(false)} />;
  return (
    <Frame title={t('Manage your rooms', 'अपने कमरे प्रबंधित करें')} reload={refresh} busy={busy}>
      <Action label={t('Guest arrivals', 'अतिथि सूची')} onPress={() => setGuests(true)} />
      {error ? (
        <Text style={text}>{error}</Text>
      ) : !busy && !rows.length ? (
        <Text style={text}>
          {t('No assigned rooms. Contact support.', 'कोई कमरा नहीं है। सहायता से संपर्क करें।')}
        </Text>
      ) : null}
      {rows.map((r) => (
        <View key={r.id} style={card}>
          <Text style={{ ...text, fontWeight: '700' }}>
            {r.hotelName} · {r.roomName}
          </Text>
          <Text style={text}>
            {r.inventory} {t('rooms', 'कमरे')} · {r.capacity} {t('guests', 'अतिथि')} · ₹
            {r.nightlyRate}
          </Text>
          <Text style={text}>{r.active ? t('Listed', 'सूचीबद्ध') : t('Unlisted', 'असूचीबद्ध')}</Text>
          <Action
            label={t('Edit availability and rate', 'उपलब्धता और दर बदलें')}
            onPress={() => select(r)}
          />
        </View>
      ))}
      {edit ? (
        <View style={card}>
          <Text style={text}>{edit.roomName}</Text>
          {(['capacity', 'inventory', 'nightlyRate'] as const).map((key) => {
            const label =
              key === 'capacity'
                ? t('Guest capacity', 'अतिथि क्षमता')
                : key === 'inventory'
                  ? t('Room count', 'कमरों की संख्या')
                  : t('Nightly rate (₹)', 'प्रति रात दर (₹)');
            return (
              <View key={key}>
                <Text style={text}>{label}</Text>
                <TextInput
                  accessibilityLabel={label}
                  style={field}
                  keyboardType={key === 'nightlyRate' ? 'decimal-pad' : 'number-pad'}
                  value={form[key]}
                  onChangeText={(value) => setForm((previous) => ({ ...previous, [key]: value }))}
                />
              </View>
            );
          })}
          <Text style={text}>{t('Accept new bookings', 'नई बुकिंग स्वीकार करें')}</Text>
          <Switch
            accessibilityLabel={t('Accept new bookings', 'नई बुकिंग स्वीकार करें')}
            value={form.active}
            onValueChange={(active) => setForm((previous) => ({ ...previous, active }))}
          />
          <Action disabled={saving} label={t('Save room', 'कमरा सहेजें')} onPress={submit} />
          <Action
            disabled={saving}
            label={t('Cancel edit', 'बदलाव रद्द करें')}
            onPress={() => setEdit(null)}
          />
        </View>
      ) : null}
    </Frame>
  );
}
