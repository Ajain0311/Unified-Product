import React, { useState } from 'react';
import { Alert, Text, TextInput, View, Switch } from 'react-native';
import { Action, Bookings, Frame, useFeed, useStayUI } from './StayUI';
import { hotelService, OwnerRoom, Property } from '../../services/hotelService';

export function HotelOwnerDashboardScreen() {
  const { nav, t, text, card, field } = useStayUI();
  const { rows, busy, error, refresh } = useFeed(hotelService.ownerRooms);
  const properties = useFeed(hotelService.properties);
  const [property, setProperty] = useState<Property | null>(null);
  const [name, setName] = useState('');
  const [guests, setGuests] = useState(false);
  const [edit, setEdit] = useState<OwnerRoom | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ capacity: '', inventory: '', nightlyRate: '', active: true });
  const select = (r: OwnerRoom) => {
    setProperty(null);
    setEdit(r);
    setForm({
      capacity: String(r.capacity),
      inventory: String(r.inventory),
      nightlyRate: String(r.nightlyRate),
      active: r.active,
    });
  };
  const submit = async () => {
    if ((!edit && !property) || saving) return;
    const capacity = Number(form.capacity),
      inventory = Number(form.inventory),
      nightlyRate = Number(form.nightlyRate);
    if (
      (property && !name.trim()) ||
      !/^\d+(\.\d{1,2})?$/.test(form.nightlyRate.trim()) ||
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
      if (property) {
        await hotelService.addRoom({
          applicationId: property.id,
          roomName: name.trim(),
          capacity,
          inventory,
          nightlyRate,
        });
        setProperty(null);
        Alert.alert(
          t('Room saved as unlisted', 'कमरा सहेजा गया'),
          t(
            'Review the rate and enable new bookings under Edit.',
            'दर जाँचें और बदलाव में बुकिंग चालू करें।',
          ),
        );
      } else if (edit)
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
    <Frame
      title={t('Manage your rooms', 'अपने कमरे प्रबंधित करें')}
      reload={() => {
        refresh();
        properties.refresh();
      }}
      busy={busy || properties.busy}
    >
      <Action label={t('Guest arrivals', 'अतिथि सूची')} onPress={() => setGuests(true)} />
      <Action
        label={t('Register a property', 'होटल पंजीकरण')}
        onPress={() => nav.navigate('RoleApplication', { role: 'HOTEL_OWNER' })}
      />
      {properties.error ? <Text style={text}>{properties.error}</Text> : null}
      {properties.rows.map((item) => (
        <View key={item.id} style={card}>
          <Text style={text}>
            {item.hotelName} · {item.hotelAddress}, {item.hotelCity}
          </Text>
          <Action
            disabled={saving}
            label={t('Add room type', 'कमरा जोड़ें')}
            onPress={() => {
              setEdit(null);
              setName('');
              setProperty(item);
              setForm({ capacity: '2', inventory: '1', nightlyRate: '', active: false });
            }}
          />
        </View>
      ))}
      {error ? (
        <Text style={text}>{error}</Text>
      ) : !busy && !rows.length ? (
        <Text style={text}>
          {t('Add rooms after your property is approved.', 'अनुमोदन के बाद कमरे जोड़ें।')}
        </Text>
      ) : null}
      {edit || property ? (
        <View style={card}>
          <Text style={text}>{property?.hotelName ?? edit?.roomName}</Text>
          {property ? (
            <>
              <Text style={text}>{t('Room type', 'कमरे का प्रकार')}</Text>
              <TextInput
                accessibilityLabel="Room type"
                maxLength={80}
                style={field}
                value={name}
                onChangeText={setName}
              />
            </>
          ) : null}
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
          {edit ? (
            <>
              <Text style={text}>{t('Accept new bookings', 'नई बुकिंग स्वीकार करें')}</Text>
              <Switch
                accessibilityLabel={t('Accept new bookings', 'नई बुकिंग स्वीकार करें')}
                value={form.active}
                onValueChange={(active) => setForm((previous) => ({ ...previous, active }))}
              />
            </>
          ) : null}
          <Action disabled={saving} label={t('Save room', 'कमरा सहेजें')} onPress={submit} />
          <Action
            disabled={saving}
            label={t('Cancel edit', 'बदलाव रद्द करें')}
            onPress={() => {
              setEdit(null);
              setProperty(null);
            }}
          />
        </View>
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
            disabled={saving}
            onPress={() => select(r)}
          />
        </View>
      ))}
    </Frame>
  );
}
