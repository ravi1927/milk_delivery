import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as store from '../services/store';
import Header from '../components/Header';
import { PrimaryButton, SectionTitle } from '../components/Field';
import { ResponsiveContainer } from '../components/ResponsiveScreen';
import CustomerMap from '../components/CustomerMap';
import { openDirections } from '../services/directions';
import { hasCoords } from '../services/geo';
import { colors } from '../constants/theme';
import { usePhotoStamp } from '../components/stampPhoto';

export default function Deliver() {
  const { id } = useLocalSearchParams();
  const r = useRouter();
  const [row, setRow] = useState();
  const [uri, setUri] = useState();
  const [proof, setProof] = useState();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const { stamp, view: stampView } = usePhotoStamp();

  const load = async () => {
    try {
      await store.ensureTodayRecords();
      const [d, c, a] = await Promise.all([store.getDeliveries(), store.getCustomers(), store.getAreas()]);
      const x = d.find((z) => String(z.id) === String(id));
      setRow(x ? { ...x, c: c.find((z) => String(z.id) === String(x.customerId)), a: a.find((z) => String(z.id) === String(x.areaId)) } : null);
    } catch (e) { Alert.alert('Could not load delivery', e.message); }
  };
  useEffect(() => { load(); }, [id]);

  const submit = async (proofUri) => {
    const photoUri = proofUri || uri;
    if (!photoUri) return Alert.alert('Proof required', 'Take or select a delivery image before submitting.');
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const takenAt = new Date();
      const litresLabel = row?.c?.milkQuantity || '';
      const when = takenAt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      let uploadUri = photoUri;
      let alreadyStamped = false;
      if (String(photoUri).startsWith('data:')) {
        try {
          uploadUri = await stamp(photoUri, litresLabel || 'Delivered', when);
          alreadyStamped = true;
        } catch { uploadUri = photoUri; }
      }
      await store.delivered(id, uploadUri, { litresLabel, deliveredAt: takenAt.toISOString(), alreadyStamped });
      Alert.alert('Delivery submitted', 'The customer is marked DELIVERED and the proof is saved for this daily record.', [{ text: 'OK', onPress: () => r.back() }]);
    } catch (e) { Alert.alert('Could not save delivery', e?.message || 'The photo was not uploaded. Check the connection and try again.'); }
    finally { saving.current = false; setBusy(false); }
  };

  const photo = async (camera) => {
    if (busy || saving.current) return;
    let picked;
    if (camera) {
      const p = await ImagePicker.requestCameraPermissionsAsync();
      if (!p.granted) return Alert.alert('Permission required', 'Camera permission is needed to take delivery proof.');
      picked = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, base64: true });
    } else {
      picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, base64: true });
    }
    if (picked.canceled || !picked.assets?.[0]?.uri) return;
    const asset = picked.assets[0];
    setUri(asset.uri);
    setProof(asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri);
  };

  const navigate = () => openDirections({
    latitude: row?.c?.latitude,
    longitude: row?.c?.longitude,
    address: row?.c?.address,
    areaName: row?.a?.name,
    name: row?.c?.name,
  });

  if (!row) return <ResponsiveContainer><Header title="Delivery" back /><Text>Loading...</Text></ResponsiveContainer>;
  const pinned = hasCoords(row.c);
  return (
    <ResponsiveContainer>
      <Header title="Complete Delivery" subtitle={row.c?.name} back />
      <View style={styles.customer}>
        <Text style={styles.name}>{row.c?.name}</Text>
        <Text style={styles.meta}>{row.c?.phone}</Text>
        <Text style={styles.meta}>{row.c?.address}</Text>
        <View style={styles.pills}>
          <Text style={styles.pill}>🥛 {row.c?.milkQuantity}</Text>
          <Text style={styles.pill}>{store.money(row.c?.ratePerLitre)}/L</Text>
          <Text style={styles.pill}>{row.a?.name}</Text>
        </View>
      </View>
      <SectionTitle title="Customer location" subtitle={pinned ? 'Saved delivery pin. Open directions to navigate there.' : 'No map pin yet. Directions will search the written address.'} />
      {pinned && <CustomerMap height={240} points={[{ latitude: Number(row.c.latitude), longitude: Number(row.c.longitude), title: [row.c.name, row.c.address].filter(Boolean).join(' · ') }]} />}
      <PrimaryButton title="Open directions" secondary onPress={navigate} />
      <SectionTitle title="Delivery proof" subtitle="Take the photo. The litres show on it. Tap the litres to submit with the date and time." />
      {uri ? (
        <View>
          <Image source={{ uri }} style={styles.photo} />
          <View style={styles.stamp}><Text style={styles.stampText}>{row.c?.milkQuantity || 'Milk'}</Text></View>
        </View>
      ) : <View style={styles.placeholder}><Text style={styles.camera}>📷</Text><Text style={styles.placeholderText}>No proof image selected</Text></View>}
      <View style={styles.actions}>
        <Pressable style={styles.secondaryBtn} disabled={busy} onPress={() => photo(true)}><Text style={styles.secondaryText}>📷 Take Photo</Text></Pressable>
        <Pressable style={styles.secondaryBtn} disabled={busy} onPress={() => photo(false)}><Text style={styles.secondaryText}>🖼 Gallery</Text></Pressable>
      </View>
      <PrimaryButton title={busy ? 'Saving...' : `Deliver ${row.c?.milkQuantity || 'milk'}`} onPress={() => submit(proof)} disabled={busy || !proof} />
      {stampView}
    </ResponsiveContainer>
  );
}

const styles = StyleSheet.create({
  customer: { backgroundColor: colors.card, borderRadius: 17, padding: 18, borderWidth: 1, borderColor: colors.border },
  name: { fontSize: 23, fontWeight: '900', color: colors.text, flexShrink: 1 },
  meta: { color: colors.muted, marginTop: 6, flexShrink: 1 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  pill: { backgroundColor: colors.infoBg, color: colors.primaryDark, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, fontSize: 11, fontWeight: '800' },
  placeholder: { height: 270, borderRadius: 17, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  camera: { fontSize: 48 },
  placeholderText: { color: colors.muted, marginTop: 8 },
  photo: { width: '100%', height: 300, borderRadius: 17, backgroundColor: '#ddd' },
  stamp: { position: 'absolute', left: 10, right: 10, bottom: 12, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  stampText: { color: '#fff', fontWeight: '900', fontSize: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 12 },
  secondaryBtn: { flexGrow: 1, flexBasis: '46%', minWidth: 120, backgroundColor: colors.infoBg, borderRadius: 13, padding: 15, alignItems: 'center' },
  secondaryText: { color: colors.primaryDark, fontWeight: '900' },
});
